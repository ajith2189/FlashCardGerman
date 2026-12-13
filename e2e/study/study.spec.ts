import { expect, test, type Page } from '@playwright/test';
import { ADMIN } from '../global-setup';

async function postJson<T>(page: Page, path: string, body: unknown): Promise<T> {
  return page.evaluate(
    async ([p, b]) => {
      const res = await fetch(p as string, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(b),
      });
      if (!res.ok) throw new Error(`${p} failed: ${res.status}`);
      return res.json();
    },
    [path, body],
  );
}

/** Phase 3: study a card, rate it, undo the rating, rate again. */
test('owner studies a card, rates it and undoes the rating', async ({ page }, testInfo) => {
  const deckName = `Study ${testInfo.project.name} ${Date.now()}`;
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /Ready for today/ })).toBeVisible();

  const deck = await postJson<{ id: string }>(page, '/api/decks', { name: deckName });
  await postJson(page, '/api/notes', {
    deckId: deck.id,
    german: 'Brot',
    english: 'bread',
    wordType: 'noun',
    article: 'das',
    plural: 'Brote',
    examples: [{ german: 'Ich kaufe ein Brot.', english: 'I am buying a loaf of bread.' }],
  });

  // Choose the deck.
  await page.goto('/study');
  await page.getByRole('link', { name: new RegExp(deckName) }).click();

  // Front: the English prompt only.
  await expect(page.getByText('bread')).toBeVisible();
  await expect(page.getByText('Brot', { exact: false })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show answer' }).click();

  // Back: article, word, plural, example, and four rating buttons with intervals (44 px targets).
  await expect(page.getByText('Plural:')).toBeVisible();
  await expect(page.getByText('Ich kaufe ein Brot.')).toBeVisible();
  const group = page.getByRole('group', { name: 'Rate your answer' });
  const buttons = group.getByRole('button');
  await expect(buttons).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    const box = await buttons.nth(i).boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
  }

  // Rate Good: the session ends (one card).
  await page.getByRole('button', { name: /^Good, next review in/ }).click();
  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();
  await expect(page.getByText(/You reviewed 1 card\./)).toBeVisible();

  // Undo: the card comes back, not yet revealed.
  await page.getByRole('button', { name: 'Undo last answer' }).click();
  await expect(page.getByRole('button', { name: 'Show answer' })).toBeVisible();
  await expect(page.getByText('bread')).toBeVisible();

  // Rate again with the keyboard (space reveals, 4 = Easy).
  await page.keyboard.press('Space');
  await expect(page.getByRole('group', { name: 'Rate your answer' })).toBeVisible();
  await page.keyboard.press('4');
  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();

  // The server saw review, undo, review: the card is now a review card due in days, so nothing is due.
  await expect
    .poll(async () => {
      const res = await page.evaluate(async (id) => {
        const r = await fetch(`/api/study/queue?deckId=${id}`);
        return r.json();
      }, deck.id);
      return res.cards.length + res.counts.new + res.counts.learning + res.counts.review;
    })
    .toBe(0);
});
