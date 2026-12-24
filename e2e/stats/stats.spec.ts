import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, test, type Page } from '@playwright/test';
import { E2E_DATABASE_URL } from '../../playwright.config';
import { ADMIN } from '../global-setup';

const PASSWORD = 'a long e2e passphrase';

async function postJson<T>(page: Page, path: string, body: unknown): Promise<T> {
  return page.evaluate(
    async ([p, b]) => {
      const res = await fetch(p as string, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(b),
      });
      if (!res.ok) throw new Error(`${p} failed: ${res.status} ${await res.text()}`);
      return res.json();
    },
    [path, body],
  );
}

async function login(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /Ready for today/ })).toBeVisible();
}

/** A new member per run, so statistics start at zero whatever other tests did. */
async function newMember(page: Page): Promise<void> {
  await login(page, ADMIN.email, ADMIN.password);
  const invite = await postJson<{ code: string }>(page, '/api/admin/invites', {
    role: 'member',
    expiresInDays: 1,
  });
  await page.context().clearCookies();
  await page.goto('/login');
  const email = `stats-${randomUUID()}@example.com`;
  await postJson(page, '/api/invites/redeem', {
    code: invite.code,
    name: 'Learner',
    email,
    password: PASSWORD,
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Ready for today/ })).toBeVisible();
}

/** Two dictionary words with a frequency rank, as the importers would store them. */
async function seedDictionary() {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    for (const [lemma, article, plural, english, rank] of [
      ['Zug', 'der', 'Züge', 'train', 500],
      ['Hilfe', 'die', 'Hilfen', 'help', 250],
    ] as const) {
      await client.query(
        `insert into dictionary_entry (lemma, lemma_normalised, pos, article, plurals, senses, source)
         select $1::text, lower($1::text), 'noun', $2::article, array[$3::text], $4::jsonb, 'en-wiktionary'
         where not exists (select 1 from dictionary_entry where lemma = $1::text)`,
        [lemma, article, plural, JSON.stringify([{ glosses: [english], tags: [] }])],
      );
      await client.query(
        `insert into word_frequency (lemma, lemma_normalised, rank, band, source)
         values ($1::text, lower($1::text), $2, 1, 'e2e') on conflict do nothing`,
        [lemma, rank],
      );
    }
  } finally {
    await client.end();
  }
}

/** Nothing may be cut off or need sideways scrolling, and controls must be big enough to tap. */
async function checkLayout(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const small = await page
    .locator('#main')
    .locator('button:visible, summary:visible, select:visible, label:has(input[type=radio])')
    .evaluateAll((els) =>
      els
        .map((e) => ({ text: e.textContent, box: e.getBoundingClientRect() }))
        .filter(({ box }) => box.height < 43.5 || box.width < 43.5)
        .map(({ text }) => text),
    );
  expect(small).toEqual([]);
}

test('statistics follow the review log, and a word idea is added only on request', async ({
  page,
}) => {
  await seedDictionary();
  // No live calls: the picture search is answered here.
  await page.route('**/api/media/images/search*', (route) => route.fulfill({ json: [] }));
  await newMember(page);

  // Empty state.
  await page.goto('/stats');
  await expect(page.getByRole('link', { name: 'Add vocabulary' })).toBeVisible();
  await expect(page.getByText('Not enough data')).toBeVisible();

  // Three days of answers, one of them undone.
  const deck = await postJson<{ id: string }>(page, '/api/decks', { name: 'Food' });
  const note = await postJson<{ cards: { id: string }[] }>(page, '/api/notes', {
    deckId: deck.id,
    german: 'Brot',
    english: 'bread; a loaf of bread; and other baked goods made from flour, water and yeast',
    wordType: 'noun',
    article: 'das',
  });
  const cardId = note.cards[0]!.id;
  const DAY = 86_400_000;
  const answer = async (ageDays: number, rating: string) => {
    const clientReviewId = randomUUID();
    await postJson(page, '/api/study/reviews', {
      clientReviewId,
      cardId,
      rating,
      reviewedAt: new Date(Date.now() - ageDays * DAY).toISOString(),
      durationMs: 5000,
    });
    return clientReviewId;
  };
  await answer(2, 'easy');
  for (let i = 0; i < 4; i++) await answer(1, 'again');
  const mistake = await answer(0, 'again');
  await postJson(page, '/api/study/reviews/undo', {
    clientReviewId: randomUUID(),
    undoesClientReviewId: mistake,
    at: new Date().toISOString(),
  });
  await answer(0, 'good');

  await page.reload();
  const tile = (name: string) => page.locator('dl > div').filter({ hasText: name });
  await expect(tile('Streak')).toContainText('3 days');
  await expect(tile('Reviewed today')).toContainText('1');
  await expect(tile('Retention, 30 days')).toContainText('of 20 answers needed');
  await expect(page.getByRole('group', { name: 'Hardest words' })).toContainText('Again 4 of 6');

  // Charts: keyboard, period switch, table.
  const reviews = page.getByRole('slider', { name: /^Reviews per day/ });
  await reviews.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(reviews).toHaveAttribute('aria-valuetext', /4 reviews, 0 not Again/);
  await page.getByText('3 months', { exact: true }).click();
  await expect(page.getByRole('group', { name: 'Reviews per week' })).toBeVisible();
  const table = page.getByRole('group', { name: 'Review calendar' });
  await table.getByText('Show as table').click();
  await expect(table.getByRole('row')).toHaveCount(4);

  // Phone, iPad portrait and iPad landscape.
  for (const size of [
    { width: 390, height: 844 },
    { width: 834, height: 1194 },
    { width: 1194, height: 834 },
  ]) {
    await page.setViewportSize(size);
    await expect(page.getByRole('heading', { name: 'Over time' })).toBeVisible();
    await checkLayout(page);
  }

  // Word ideas: facts from the dictionary, nothing added until asked.
  await page.getByRole('link', { name: 'Word ideas' }).click();
  await expect(page.getByRole('heading', { name: 'der Zug' })).toBeVisible();
  await expect(page.getByText('Züge')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'das Brot' })).toHaveCount(0);
  await checkLayout(page);
  await page.getByRole('button', { name: 'Dismiss die Hilfe' }).click();
  await expect(page.getByText(/will not be suggested again/)).toBeFocused();
  await page.getByRole('button', { name: 'Add der Zug to Food' }).click();
  await expect(page.getByText(/In your decks/)).toBeVisible();

  // Other tests add dictionary words too, so only these two must be gone, not every idea.
  const ideas = page.waitForResponse((r) => r.url().includes('/api/stats/recommendations?'));
  await page.reload();
  const { items } = (await (await ideas).json()) as { items: { german: string }[] };
  expect(items.filter((i) => /(Zug|Hilfe)$/.test(i.german))).toEqual([]);
  await expect(page.getByText('Looking for words…')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /der Zug|die Hilfe/ })).toHaveCount(0);
  await page.goto(`/decks/${deck.id}`);
  await expect(page.getByText('der Zug')).toBeVisible();
  await expect(page.getByText('die Hilfe')).toHaveCount(0);
});
