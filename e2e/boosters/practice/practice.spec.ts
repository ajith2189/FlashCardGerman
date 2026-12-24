import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { expect, test, type Page } from '@playwright/test';
import { E2E_DATABASE_URL } from '../../../playwright.config';
import { ADMIN } from '../../global-setup';

const PASSWORD = 'a long e2e passphrase';

async function send<T>(page: Page, method: string, url: string, body: unknown): Promise<T> {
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
    [method, url, body],
  );
}

async function newMember(page: Page): Promise<void> {
  const home = page.getByRole('heading', { name: /Ready for today/ });
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(home).toBeVisible();
  const invite = await send<{ code: string }>(page, 'POST', '/api/admin/invites', {
    role: 'member',
    expiresInDays: 1,
  });
  await page.context().clearCookies();
  await page.goto('/login');
  await send(page, 'POST', '/api/invites/redeem', {
    code: invite.code,
    name: 'Learner',
    email: `practice-${randomUUID()}@example.com`,
    password: PASSWORD,
  });
  await page.goto('/');
  await expect(home).toBeVisible();
}

async function query<T extends pg.QueryResultRow>(sql: string, values: unknown[]): Promise<T[]> {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query<T>(sql, values)).rows;
  } finally {
    await client.end();
  }
}

/** Nothing cut off sideways, and everything that can be tapped is at least 44 px. */
async function checkLayout(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const small = await page
    .locator('#main')
    .locator('button:visible, summary:visible, select:visible, input:visible')
    .evaluateAll((els) =>
      els
        .map((e) => ({ text: e.textContent, box: e.getBoundingClientRect() }))
        .filter(({ box }) => box.height < 43.5 || box.width < 43.5)
        .map(({ text }) => text),
    );
  expect(small).toEqual([]);
}
const SIZES = [
  { width: 390, height: 844 },
  { width: 834, height: 1194 },
  { width: 1194, height: 834 },
];

const ARTICLES: Record<string, string> = { Tisch: 'der', Lampe: 'die', Buch: 'das' };

test('article trainer: a round, the missed nouns again, and article mastery', async ({
  page,
}, info) => {
  await newMember(page);
  const deck = await send<{ id: string }>(page, 'POST', '/api/decks', { name: 'Home' });
  for (const [german, article] of Object.entries(ARTICLES))
    await send(page, 'POST', '/api/notes', {
      deckId: deck.id,
      german,
      english: `English for ${german}`,
      wordType: 'noun',
      article,
    });

  await page.getByRole('link', { name: 'Practice' }).first().click();
  await page.getByRole('link', { name: /^Article trainer/ }).click();
  await page.getByLabel('Words from').selectOption({ label: 'Home' });
  await page.getByRole('button', { name: 'Start' }).click();

  const buttons = page.getByRole('group', { name: 'Choose the article' });
  const status = page.locator('#main').getByRole('status').last();
  /** Answers by touch on the iPad and with the keyboard on the desktop. */
  const choose = async (article: string) => {
    if (info.project.name === 'chromium')
      await page.keyboard.press(String(['der', 'die', 'das'].indexOf(article) + 1));
    else await buttons.getByRole('button', { name: article, exact: true }).tap();
  };
  // The first answer cannot be sent: the round goes on, and the answer arrives later.
  await page.route('**/api/boosters/results', (route) => route.abort());
  let missed = '';
  for (let i = 0; i < 3; i++) {
    await expect(page.getByText(`${i + 1} of 3`)).toBeVisible();
    const word = (await page.locator('h2[lang=de]').textContent())!;
    const right = ARTICLES[word]!;
    await expect(page.getByText(`English for ${word}`)).toBeVisible();
    if (i === 0) {
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await checkLayout(page);
      }
      missed = word;
      await choose(right === 'der' ? 'die' : 'der');
      await expect(status).toContainText(`It is ${right} ${word}`);
      await page.waitForTimeout(1000); // long enough for the failed attempt
      await page.unroute('**/api/boosters/results');
      await page.getByRole('button', { name: 'Next' }).click();
    } else {
      await choose(right);
      await expect(status).toContainText(`Right: ${right} ${word}`);
    }
  }
  await expect(page.getByRole('heading', { name: '2 of 3 right' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: new RegExp(`${ARTICLES[missed]} ${missed}`) }),
  ).toBeVisible();
  await checkLayout(page);

  await page.getByRole('button', { name: 'Practise the missed ones again' }).click();
  await expect(page.locator('h2[lang=de]')).toHaveText(missed);
  await choose(ARTICLES[missed]!);
  await expect(page.getByText('You have now got all of them.')).toBeVisible();
  await expect(page.getByText(/not saved on the server/)).toHaveCount(0);

  await page.getByRole('link', { name: '← Practice' }).click();
  // Three answers: the second try is not one of them, and the first one was not lost.
  await expect(page.getByText('Not enough data: 3 of 20 answers')).toBeVisible();
  await expect(
    page.getByRole('link', { name: new RegExp(`${missed}.*wrong 1 of 1`) }),
  ).toBeVisible();
  await checkLayout(page);

  await send(page, 'PATCH', '/api/me/settings', { articleTrainer: false });
  await page.goto('/practice/articles');
  await expect(page.getByText(/This exercise is switched off/)).toBeVisible();
  await page.goto('/practice');
  await expect(page.getByRole('link', { name: /^Listening drill/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Article trainer/ })).toHaveCount(0);
});

test('listening drill: says what is missing, then plays a recording and checks the answer', async ({
  page,
}) => {
  const german = 'Das Brötchen ist noch warm.';
  await newMember(page);
  const deck = await send<{ id: string }>(page, 'POST', '/api/decks', { name: 'Bakery' });
  const note = await send<{ id: string; examples: { id: string }[] }>(page, 'POST', '/api/notes', {
    deckId: deck.id,
    german: 'Brötchen',
    english: 'bread roll',
    wordType: 'noun',
    article: 'das',
    examples: [{ german, english: 'The roll is still warm.', author: 'Bea', licence: 'CC BY 2.0' }],
  });

  await page.goto('/practice/listening');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByText(/no human recording attached yet/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'das Brötchen' })).toHaveAttribute(
    'href',
    `/notes/${note.id}`,
  );
  await checkLayout(page);

  // A stand-in for a recording that was attached on the word page: a silent file served by the real media route.
  const file = `audio/${randomUUID()}.mp3`;
  const dir = path.resolve('apps/api', 'data/media');
  const [asset] = await query<{ id: string }>(
    `insert into media_asset (type, provider, licence, author, attribution, exact_text, stored_path, mime, caching_allowed)
     values ('audio', 'tatoeba', 'CC BY 4.0', 'Speaker', 'Audio by Speaker', $1, $2, 'audio/mpeg', true) returning id`,
    [german, file],
  );
  await query('update note_example set audio_asset_id = $1 where id = $2', [
    asset!.id,
    note.examples[0]!.id,
  ]);
  try {
    await mkdir(path.join(dir, 'audio'), { recursive: true });
    await writeFile(path.join(dir, file), silentMp3());

    await page.getByRole('button', { name: 'Choose another deck' }).click();
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(
      page.getByRole('button', { name: 'Play the sentence', exact: true }),
    ).toBeFocused();
    await expect(page.locator('#main')).not.toContainText('Brötchen');
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await checkLayout(page);
    }
    const audio = page.waitForResponse((r) => r.url().endsWith(`/api/media/${asset!.id}/file`));
    await page.getByRole('button', { name: 'Play the sentence', exact: true }).click();
    expect((await audio).ok()).toBe(true);
    await page.getByLabel('What do you hear?').fill('das broetchen ist doch warm');
    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.getByText('✗ Not quite')).toBeFocused();
    await expect(page.locator('mark')).toHaveText(['doch', 'noch']);
    await expect(page.getByText('The roll is still warm.')).toBeVisible();
    await expect(page.getByText(/Audio by Speaker, CC BY 4.0/)).toBeVisible();
    await page.getByRole('button', { name: 'Next' }).click();

    await page.getByRole('button', { name: 'Practise the missed ones again' }).click();
    await page.getByLabel('What do you hear?').fill('Das Brötchen ist noch warm');
    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.getByText('✓ Right')).toBeVisible();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByRole('heading', { name: '0 of 1 right' })).toBeVisible();

    await expect
      .poll(() =>
        query('select kind, correct, payload from booster_result where note_id = $1', [note.id]),
      )
      .toEqual([
        {
          kind: 'listening',
          correct: false,
          payload: { answer: 'das broetchen ist doch warm' },
        },
      ]);
  } finally {
    await rm(path.join(dir, file), { force: true });
  }
});

/** One second of silence: MPEG-1 Layer III frames (128 kbit/s, 44.1 kHz, mono) with empty side information. */
function silentMp3(): Buffer {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0xc4]);
  return Buffer.concat(Array.from({ length: 40 }, () => frame));
}

test('confusable words: compare, note, hide, and choose the one that fits', async ({ page }) => {
  await newMember(page);
  const deck = await send<{ id: string }>(page, 'POST', '/api/decks', { name: 'Verbs' });
  for (const [german, english] of [
    ['lernen', 'to learn'],
    ['lehren', 'to teach'],
  ])
    await send(page, 'POST', '/api/notes', {
      deckId: deck.id,
      german,
      english,
      wordType: 'verb',
      infinitive: german,
      examples: [{ german: `Wir ${german} heute.`, english: `We ${english!.slice(3)} today.` }],
    });
  await page.goto('/practice/confusables');
  await expect(page.getByText('Similar spelling: 2 letters are different.')).toBeVisible();
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await checkLayout(page);
  }
  await page.getByLabel(/how do you tell them apart/).fill('A Lehrer teaches.');
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByRole('button', { name: 'Save note' })).toBeDisabled();
  await page.reload();
  await expect(page.getByLabel(/how do you tell them apart/)).toHaveValue('A Lehrer teaches.');

  await page.getByRole('link', { name: /which one fits/ }).click();
  await expect(page.getByText('Wir _____ heute.')).toBeVisible();
  const teach = await page.getByText('We teach today.').isVisible();
  await page.getByRole('button', { name: teach ? 'lehren' : 'lernen' }).click();
  await expect(page.getByText('✓ Right')).toBeVisible();
  await expect(page.getByText('A Lehrer teaches.')).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: '1 of 1 right' })).toBeVisible();

  await page.getByRole('link', { name: '← Confusable words' }).click();
  await page.getByRole('button', { name: /^Hide / }).click();
  await expect(page.getByText(/is hidden/)).toBeFocused();
  await page.getByText('Hidden pairs (1)').click();
  await page.getByRole('button', { name: /again$/ }).click();
  await expect(page.getByText('Similar spelling: 2 letters are different.')).toBeVisible();
});
