import { expect, test } from '@playwright/test';
import { ADMIN } from './global-setup';

/** MASTER_PROMPT §20: "login via invite". Runs on desktop Chromium and the WebKit iPad profile. */
test('admin invites a friend, who registers via the invite link and can sign in', async ({
  browser,
}, testInfo) => {
  const suffix = `${testInfo.project.name}-${Date.now()}`;
  const friendEmail = `friend-${suffix}@example.com`;
  const friendPassword = 'friend e2e passphrase';

  // 1. Admin signs in and creates an invite.
  const adminCtx = await browser.newContext();
  const admin = await adminCtx.newPage();
  await admin.goto('/login');
  await admin.getByLabel('Email').fill(ADMIN.email);
  await admin.getByLabel('Password').fill(ADMIN.password);
  await admin.getByRole('button', { name: 'Sign in' }).click();
  await expect(admin.getByRole('heading', { name: /Ready for today/ })).toBeVisible();

  await admin.goto('/settings/invites');
  await admin.getByLabel('Note (optional)').fill(`for ${suffix}`);
  await admin.getByRole('button', { name: 'Create invite' }).click();
  const link = await admin.locator('p.font-mono').innerText();
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{16,}$/);

  // 2. The friend opens the link in a fresh browser and registers.
  const friendCtx = await browser.newContext();
  const friend = await friendCtx.newPage();
  await friend.goto(new URL(link).pathname);
  await expect(friend.getByLabel('Invite code')).toHaveCount(0); // code comes from the link
  await friend.getByLabel('Your name').fill('Lena');
  await friend.getByLabel('Email').fill(friendEmail);
  await friend.getByLabel('Password').fill(friendPassword);
  await friend.getByRole('button', { name: 'Create account' }).click();
  await expect(friend.getByRole('heading', { name: /Ready for today/ })).toBeVisible();

  // 3. The same link cannot be used twice.
  const thirdCtx = await browser.newContext();
  const third = await thirdCtx.newPage();
  await third.goto(new URL(link).pathname);
  await third.getByLabel('Your name').fill('Someone');
  await third.getByLabel('Email').fill(`other-${suffix}@example.com`);
  await third.getByLabel('Password').fill('another e2e passphrase');
  await third.getByRole('button', { name: 'Create account' }).click();
  await expect(third.getByRole('alert').first()).toContainText(/invalid, expired or already used/);

  // 4. Members don't see admin settings; default swipe mapping is left = Hard, right = Easy.
  await friend.goto('/settings');
  await expect(friend.getByRole('link', { name: 'Invites' })).toHaveCount(0);
  await expect(friend.getByLabel('Swipe left')).toHaveValue('hard');
  await expect(friend.getByLabel('Swipe right')).toHaveValue('easy');

  // 5. Sign out everywhere, then sign in again with the password.
  await friend.goto('/settings/account');
  await friend.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(friend).toHaveURL(/\/login$/);
  await friend.getByLabel('Email').fill(friendEmail);
  await friend.getByLabel('Password').fill(friendPassword);
  await friend.getByRole('button', { name: 'Sign in' }).click();
  await expect(friend.getByRole('heading', { name: /Ready for today/ })).toBeVisible();

  await Promise.all([adminCtx.close(), friendCtx.close(), thirdCtx.close()]);
});

test('wrong password shows a clear error', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill('definitely wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('Email or password is incorrect.');
});
