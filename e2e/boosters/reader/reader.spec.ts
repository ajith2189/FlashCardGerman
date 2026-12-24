import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, test, type Page } from '@playwright/test';
import { E2E_DATABASE_URL } from '../../../playwright.config';
import { ADMIN } from '../../global-setup';

async function sendJson<T>(page: Page, method: string, path: string, body: unknown): Promise<T> {
  return page.evaluate(
    async ([m, p, b]) => {
      const res = await fetch(p as string, {
        method: m as string,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(b),
      });
      if (!res.ok) throw new Error(`${p} failed: ${res.status} ${await res.text()}`);
      return res.json();
    },
    [method, path, body],
  );
}

/** A new member per run, so nobody else's cards or settings matter. */
async function newMember(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /Ready for today/ })).toBeVisible();
  const invite = await sendJson<{ code: string }>(page, 'POST', '/api/admin/invites', {
    role: 'member',
    expiresInDays: 1,
  });
  await page.context().clearCookies();
  await page.goto('/login');
  await sendJson(page, 'POST', '/api/invites/redeem', {
    code: invite.code,
    name: 'Reader',
    email: `reader-${randomUUID()}@example.com`,
    password: 'a long e2e passphrase',
  });
}

/** Dictionary entries as the importer would store them. */
async function seedDictionary() {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    for (const [lemma, pos, article, plural, english, forms] of [
      ['Krankenhaus', 'noun', 'das', 'Krankenhäuser', 'hospital', ['Krankenhäuser']],
      ['Haus', 'noun', 'das', 'Häuser', 'house', ['Häuser']],
      ['krank', 'adj', null, null, 'ill', ['kranke']],
      ['anrufen', 'verb', null, null, 'to phone', ['ruft an']],
      ['rufen', 'verb', null, null, 'to shout', ['ruft', 'rufe']],
    ] as const) {
      const { rows } = await client.query(
        `insert into dictionary_entry (lemma, lemma_normalised, pos, article, plurals, senses, source)
         select $1::text, lower($1::text), $2::text, $3::article, $4::text[], $5::jsonb, 'en-wiktionary'
         where not exists (select 1 from dictionary_entry where lemma = $1::text)
         returning id`,
        [
          lemma,
          pos,
          article,
          plural ? [plural] : [],
          JSON.stringify([{ glosses: [english], tags: [] }]),
        ],
      );
      for (const form of rows.length > 0 ? forms : [])
        await client.query(
          `insert into dictionary_form (entry_id, form, form_normalised, tags)
           values ($1, $2::text, lower($2::text), $3)`,
          [rows[0].id, form, pos === 'noun' ? ['plural'] : ['present']],
        );
    }
  } finally {
    await client.end();
  }
}

/** No sideways scrolling, and every control outside the running text is big enough to tap. */
async function checkLayout(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  const small = await page
    .locator('#main')
    .locator(
      'button:not([data-word]):visible, summary:visible, select:visible, label:has(input):visible',
    )
    .evaluateAll((els) =>
      els
        .map((e) => ({ text: e.textContent, box: e.getBoundingClientRect() }))
        .filter(({ box }) => box.height < 43.5 || box.width < 43.5)
        .map(({ text }) => text),
    );
  expect(small).toEqual([]);
}

test('read a text, turn a word into a card and keep the place', async ({ page }, info) => {
  await seedDictionary();
  await page.route('**/api/media/images/search*', (route) => route.fulfill({ json: [] }));
  await newMember(page);
  await sendJson(page, 'POST', '/api/decks', { name: 'Reading' });

  const filler = Array.from({ length: 40 }, (_, i) => `Absatz ${i} hat keine Karte.`).join('\n\n');
  const text = `Das Krankenhaus ist alt, z. B. am 3. Mai.\n\n${filler}\n\nEr ruft dich morgen an. Zwei Krankenhäuser sind neu.\n\n${filler}`;
  await page.goto('/reader');
  await page.getByLabel('German text').fill(text);
  await checkLayout(page);
  await page.getByRole('button', { name: 'Find new words' }).click();
  const reading = page.getByRole('group', { name: /Your text/ });
  await expect(reading).toBeVisible();
  await checkLayout(page);

  // A separated verb is a suggestion, and the other reading stays available.
  const ruft = reading.getByRole('button', { name: 'ruft', exact: true });
  await ruft.click();
  const panel = page.getByRole('complementary', { name: 'Word' });
  await expect(panel.getByRole('radio', { name: /anrufen.*suggestion/ })).toBeChecked();
  await expect(panel.getByRole('radio', { name: /^rufen/ })).toBeVisible();
  await checkLayout(page);
  // The word is not hidden behind the panel.
  const [a, b] = [(await ruft.boundingBox())!, (await panel.boundingBox())!];
  expect(a.y + a.height <= b.y || a.x + a.width <= b.x).toBe(true);
  await panel.getByRole('button', { name: 'Close' }).click();

  const later = reading.getByRole('button', { name: 'Krankenhäuser' });
  await expect(later).toHaveAttribute('data-mark', 'unknown');
  await later.click();
  await expect(panel.getByText('hospital')).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Wiktionary' })).toBeVisible();
  await panel.getByRole('button', { name: 'Show word family' }).click();
  await expect(panel.getByTestId('split')).toHaveText('krank + -en- + das Haus');
  await panel.getByRole('button', { name: 'Create card', exact: true }).click();
  await checkLayout(page);
  await panel.getByLabel('English translation of the sentence').fill('Two hospitals are new.');
  const before = await later.evaluate((e) => e.getBoundingClientRect().top);
  await panel.getByRole('button', { name: 'Save card' }).click();
  await expect(
    panel.getByRole('status').filter({ hasText: 'Saved “das Krankenhaus”' }),
  ).toBeVisible();
  await expect(later).toHaveAttribute('data-mark', 'known');
  await expect(reading.getByRole('button', { name: 'Krankenhaus', exact: true })).toHaveAttribute(
    'data-mark',
    'known',
  );
  expect(
    Math.abs((await later.evaluate((e) => e.getBoundingClientRect().top)) - before),
  ).toBeLessThan(5);
  await page.screenshot({ path: info.outputPath('reader.png') });

  // A reload keeps the text and the place.
  await page.waitForTimeout(400); // the position is saved shortly after scrolling
  await page.reload();
  await expect(later).toBeInViewport();
  await expect(later).toHaveAttribute('data-mark', 'known');

  // The card carries exactly that sentence.
  await later.click();
  await panel.getByRole('link', { name: 'Reading' }).click();
  const examples = page.getByRole('region', { name: 'Examples', exact: true });
  await expect(examples.getByText('Zwei Krankenhäuser sind neu.')).toBeVisible();
  await expect(examples.getByText('Two hospitals are new.')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Word family' }).getByTestId('split'),
  ).toBeVisible();
  await checkLayout(page);
});

test('portrait and phone: the panel sits above the tab bar', async ({ page }, info) => {
  await seedDictionary();
  await newMember(page);
  for (const [name, width, height] of [
    ['portrait', 834, 1194],
    ['phone', 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/reader');
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await page.getByLabel('German text').fill('Das Krankenhaus ist alt. '.repeat(60));
    await page.getByRole('button', { name: 'Find new words' }).click();
    const words = page.getByRole('group', { name: /Your text/ }).getByRole('button');
    await words.nth(40).click();
    const panel = page.getByRole('complementary', { name: 'Word' });
    await expect(panel).toBeVisible();
    const [w, p] = [(await words.nth(40).boundingBox())!, (await panel.boundingBox())!];
    expect(w.y + w.height).toBeLessThanOrEqual(p.y + 1);
    await checkLayout(page);
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
  }
});

test('a text of 20,000 characters stays usable', async ({ page }) => {
  await seedDictionary();
  await newMember(page);
  let text = '';
  for (let i = 0; text.length < 19_800; i++)
    text += `Er ruft mich an und geht am ${i % 28}. Mai in das Haus${i % 7 ? '' : '\n\n'} hinein. `;
  await page.goto('/reader');
  await page.getByLabel('German text').fill(text);
  await page.getByRole('button', { name: 'Find new words' }).click();
  const reading = page.getByRole('group', { name: /Your text/ });
  await expect(reading).toBeVisible();
  const count = await reading.getByRole('button').count();
  expect(count).toBeGreaterThan(2500);
  // Script and layout of one step. The time to paint a frame depends on what else this machine is doing.
  await page.waitForTimeout(1000);
  const ms = await page.evaluate(async () => {
    const next = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Next new word',
    )!;
    const steps: number[] = [];
    for (let i = 0; i < 5; i++) {
      const started = performance.now();
      next.click();
      await Promise.resolve();
      void document.body.offsetHeight;
      steps.push(performance.now() - started);
      await new Promise((r) => setTimeout(r, 300));
    }
    return steps.sort((a, b) => a - b)[2]!;
  });
  expect(ms).toBeLessThan(300);
});

test('switched off: the address says so and links to the settings', async ({ page }) => {
  await newMember(page);
  await sendJson(page, 'PATCH', '/api/me/settings', { textReader: false });
  await page.goto('/reader');
  await expect(page.getByText(/switched off/)).toBeVisible();
  await page.getByRole('link', { name: 'Learning tools settings' }).click();
  await expect(page.getByRole('checkbox', { name: /^Text reader/ })).not.toBeChecked();
});
