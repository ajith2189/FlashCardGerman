import { expect, test } from '@playwright/test';
import { ADMIN } from './global-setup';

/** Invented, so that no dictionary data left by another spec can know it (all specs share one database). */
const WORD = 'Flunkelbaum';

/** Dictionary-first generation without any data or AI: the draft degrades and the user must confirm gaps. */
test('add vocabulary: degraded draft needs the user to fill and confirm the gaps', async ({
  page,
}, testInfo) => {
  const deckName = `Add ${testInfo.project.name} ${Date.now()}`;
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /Ready for today/ })).toBeVisible();

  await page.goto('/decks');
  await page.getByRole('button', { name: 'New deck' }).click();
  await page.getByLabel('Name').fill(deckName);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await expect(page.getByText(deckName)).toBeVisible();

  await page.goto('/add');
  await page.getByLabel('Deck').selectOption({ label: deckName });
  await page.getByLabel('German word, phrase or sentence').fill(WORD);
  await page.getByRole('button', { name: 'Prepare card' }).click();
  await expect(page.getByText(/uses the dictionary only/)).toBeVisible();

  // Nothing is invented: save stays disabled until the missing facts are provided and confirmed.
  const save = page.getByRole('button', { name: 'Save note' });
  await expect(save).toBeDisabled();
  await page.getByLabel('Type', { exact: true }).last().selectOption('noun');
  await page.getByLabel('English', { exact: true }).fill('test tree');
  await page.getByLabel('Article', { exact: true }).selectOption('der');
  await page.getByLabel('I checked this translation').check();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: `Saved “der ${WORD}”` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find a human recording' })).toBeVisible();

  await page.goto('/decks');
  await page.getByRole('link', { name: new RegExp(deckName) }).click();
  await expect(page.getByText(`der ${WORD}`)).toBeVisible();
});
