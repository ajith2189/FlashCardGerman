import { expect, test } from '@playwright/test';
import { ADMIN } from './global-setup';

/** The optimiser runs natively in the API; a new account has too few answers for a proposal. */
test('the personal schedule says when there are not enough answers', async ({ page }, info) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /Ready for today/ })).toBeVisible();
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Check my answers' }).click();
  const answer = page.getByText(/There are not enough answers yet: \d+ of 400/);
  await expect(answer).toBeVisible();
  await expect(page.getByText('You use the standard schedule.')).toBeVisible();
  await answer.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('schedule.png') });
});
