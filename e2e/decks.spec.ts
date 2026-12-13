import { expect, test } from '@playwright/test';
import { ADMIN } from './global-setup';

/** Phase 2: create a deck and a noun, enforce the article rule, search, edit, delete. */
test('owner builds a deck by hand, with noun rules enforced and search working', async ({
  page,
}, testInfo) => {
  const deckName = `E2E ${testInfo.project.name} ${Date.now()}`;
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /Ready for today/ })).toBeVisible();

  await page.goto('/decks');
  await page.getByRole('button', { name: 'New deck' }).click();
  await page.getByLabel('Name').fill(deckName);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await page.getByRole('link', { name: new RegExp(deckName) }).click();
  await expect(page.getByRole('heading', { name: deckName })).toBeVisible();
  await expect(page.getByText('This deck is empty.')).toBeVisible();

  // A noun without an article is refused with a clear message.
  await page.getByRole('button', { name: 'Add note' }).click();
  await page.getByLabel('German (without article)').fill('Brot');
  await page.getByLabel('English', { exact: true }).fill('bread');
  await page.getByRole('button', { name: 'Add note' }).last().click();
  await expect(page.getByText(/needs its article/)).toBeVisible();

  // Choosing the article saves it.
  await page.getByLabel('Article', { exact: true }).selectOption('das');
  await page.getByLabel('Plural', { exact: true }).fill('Brote');
  await page.getByRole('button', { name: 'Add note' }).last().click();
  await expect(page.getByText('das Brot')).toBeVisible();
  await expect(page.getByText('Pl. Brote')).toBeVisible();

  // Search narrows the list.
  await page.getByLabel('Search', { exact: true }).fill('zzz');
  await expect(page.getByText('No notes match these filters.')).toBeVisible();
  await page.getByLabel('Search', { exact: true }).fill('bread');
  await expect(page.getByText('das Brot')).toBeVisible();

  // Delete the deck with confirmation.
  await page.getByRole('button', { name: 'Delete', exact: true }).first().click();
  await page.getByRole('button', { name: 'Delete deck' }).click();
  await expect(page).toHaveURL(/\/decks$/);
  await expect(page.getByText(deckName)).toHaveCount(0);
});
