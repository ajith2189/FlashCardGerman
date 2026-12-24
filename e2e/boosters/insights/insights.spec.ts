import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, test, type Page } from '@playwright/test';
import { E2E_DATABASE_URL } from '../../../playwright.config';
import { ADMIN } from '../../global-setup';

const PASSWORD = 'a long e2e passphrase';
const DAY = 86_400_000;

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

const home = (page: Page) => page.getByRole('heading', { name: /Ready for today/ });

/** A new member per run, so that the figures start at zero. Returns the email address. */
async function newMember(page: Page): Promise<string> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(home(page)).toBeVisible();
  const invite = await send<{ code: string }>(page, 'POST', '/api/admin/invites', {
    role: 'member',
    expiresInDays: 1,
  });
  await page.context().clearCookies();
  await page.goto('/login');
  const email = `insights-${randomUUID()}@example.com`;
  await send(page, 'POST', '/api/invites/redeem', {
    code: invite.code,
    name: 'Learner',
    email,
    password: PASSWORD,
  });
  await page.goto('/');
  await expect(home(page)).toBeVisible();
  return email;
}

async function makeCard(page: Page, deckId: string, german: string, category: string) {
  const note = await send<{ cards: { id: string }[] }>(page, 'POST', '/api/notes', {
    deckId,
    german,
    english: `meaning of ${german}, with a rather long explanation that must not break the layout`,
    wordType: 'noun',
    article: 'der',
    category,
  });
  return note.cards[0]!.id;
}

/** Study day keys as the server sees them (Europe/Berlin, new day at 04:00). */
const studyDay = (at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(
    new Date(at.getTime() - 4 * 3600_000),
  );
const mondayBased = (key: string) => (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7;
const addDays = (key: string, n: number) =>
  new Date(Date.parse(key) + n * DAY).toISOString().slice(0, 10);

/** Stores answers the way an import does: `days` maps a study day to the number of answers, all on learned cards. */
async function seedHistory(
  email: string,
  answers: { cardId: string; day: string; rating: string }[],
) {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    for (const [i, a] of answers.entries())
      await client.query(
        `insert into review_log (user_id, card_id, client_review_id, kind, rating, reviewed_at, received_at, state_before, state_after)
         select id, $2, $3, 'import', $4, $5::timestamptz, $5::timestamptz, '{"state":"review"}', '{"state":"review"}'
         from "user" where email = $1`,
        [email, a.cardId, randomUUID(), a.rating, new Date(Date.parse(`${a.day}T10:00:00Z`) + i)],
      );
  } finally {
    await client.end();
  }
}

/** Nothing cut off sideways, and everything that can be tapped is at least 44 px high. */
async function checkLayout(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const small = await page
    .locator('#main')
    .locator('button:visible, summary:visible, a:visible')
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

test('the dashboard leads from the first word to "done for today"', async ({ page }) => {
  await newMember(page);
  const today = page.getByRole('region', { name: 'Today' });
  await expect(today.getByText(/No cards yet/)).toBeVisible();
  await expect(today.getByRole('link', { name: 'Add vocabulary' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your last week' })).toHaveCount(0);

  const deck = await send<{ id: string }>(page, 'POST', '/api/decks', { name: 'Start' });
  await makeCard(page, deck.id, 'Testwort', 'Work');
  await page.reload();
  await expect(today.getByText('new', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Recently added or changed' })).toContainText(
    'der Testwort',
  );
  await today.getByRole('link', { name: 'Start studying' }).click();
  await expect(page).toHaveURL(/\/study\/all$/);

  // "Easy" on the only card: nothing is left, without a reload.
  await page.getByRole('button', { name: /Show answer/i }).click();
  await page.getByRole('button', { name: /^Easy/ }).click();
  await expect(page.getByRole('button', { name: /^Easy/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(today).toContainText('Done for today. You gave 1 answer.');
  await expect(today).toContainText(/Next: 1 review /);
  await expect(page.getByRole('region', { name: 'Streak' })).toContainText('1 day');

  // Without a connection the page says so instead of loading for ever.
  await page.route('**/api/stats/details', (route) => route.abort());
  await page.reload();
  await expect(page.getByText(/They appear again with a connection/)).toBeVisible();
  await page.unroute('**/api/stats/details');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'Streak' })).toContainText('1 day');
});

test('weekly report and rest day follow the review log', async ({ page }) => {
  const email = await newMember(page);
  const deck = await send<{ id: string }>(page, 'POST', '/api/decks', { name: 'Week' });
  const work = await makeCard(page, deck.id, 'Testwort', 'Work');
  const uni = await makeCard(page, deck.id, 'Probewort', 'University');

  const today = studyDay(new Date());
  const monday = addDays(today, -mondayBased(today));
  const lastWeek = (i: number) => addDays(monday, i - 7);
  await seedHistory(email, [
    // Last week, every day but Wednesday: Work 6 of 12 right, University 12 of 12.
    ...[0, 1, 3, 4, 5, 6].flatMap((d) => [
      { cardId: work, day: lastWeek(d), rating: 'good' },
      { cardId: work, day: lastWeek(d), rating: 'again' },
      { cardId: uni, day: lastWeek(d), rating: 'good' },
      { cardId: uni, day: lastWeek(d), rating: 'good' },
    ]),
  ]);

  await page.goto('/');
  const report = page.getByRole('region', { name: 'Your last week' });
  await expect(report.getByText('6 of 7')).toBeVisible();
  await expect(report.getByText('Work, 50% remembered (6 of 12)')).toBeVisible();
  await expect(report.getByText('75%')).toBeVisible();
  const suggestion = report.getByRole('region', { name: 'Suggestion' });
  await expect(suggestion).toContainText('Look at your words from “Work”');
  await expect(suggestion.getByRole('link')).toHaveCount(1);
  await report.getByText('How this is counted').click();
  await expect(
    report.getByText(/leaves the short learning steps for the first time/),
  ).toBeVisible();

  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect(report).toBeVisible();
    await checkLayout(page);
  }

  // The statistics page has the same figures for that week.
  await page.goto('/stats/week');
  await expect(page.getByText('Work, 50% remembered (6 of 12)')).toBeVisible();
  await page.getByRole('link', { name: 'Week after' }).click();
  await expect(page.getByText('This week is still running.')).toBeVisible();
  await checkLayout(page);

  // Rest days: Wednesday of last week no longer breaks the longest streak.
  const streak = page.locator('dl > div').filter({ hasText: 'Streak' });
  await page.goto('/stats');
  await expect(streak).toContainText('longest: 4 days');
  await page.goto('/settings/boosters');
  const setting = page.getByLabel(/One rest day per week/);
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/me/settings') && r.request().method() === 'PATCH',
  );
  await setting.click();
  await saved;
  await expect(setting).toBeChecked();
  await page.goto('/stats');
  await expect(streak).toContainText('longest: 6 days');
  await expect(streak).toContainText(/rest day/i);

  // Hidden on the dashboard for this week, still readable in the statistics.
  await page.goto('/');
  await report.getByRole('button', { name: 'Hide for this week' }).click();
  await expect(page.getByRole('button', { name: 'Show it again' })).toBeFocused();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Streak' })).toContainText(/rest day/i);
  await expect(report).toHaveCount(0);
  await page.goto('/stats');
  await page.getByRole('link', { name: 'Weekly report' }).click();
  await expect(page.getByText('6 of 7')).toBeVisible();
});
