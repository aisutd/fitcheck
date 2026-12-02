// Real accounts, end to end: log in, the quiz, saving, a second device, the saved Try on photo, logging out.
// Needs a build with accounts on (ACCOUNTS_TEST=1, BASE_URL pointing at it) and the test account in
// .fitcheck-private/test-account.json (git-ignored; made by scripts/make-test-account.cjs), or TEST_ACCOUNT_FILE.
// SIGNUP=confirm: Supabase still has "Confirm email" on, so the site must work exactly as before, with no login screen.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const file = process.env.TEST_ACCOUNT_FILE || path.join(__dirname, '..', '.fitcheck-private', 'test-account.json');
const account = process.env.ACCOUNTS_TEST && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
const photo = path.join(__dirname, '..', 'assets', 'garments', 'top-rose-knit.webp');
test.skip(!account, 'Set ACCOUNTS_TEST=1 and make the test account first.');
test.describe.configure({ mode: 'serial' });
test.beforeEach(({}, info) => test.skip((process.env.SIGNUP === 'confirm') !== info.title.startsWith('while Confirm email is on'), 'For the other Confirm email setting.'));

test('while Confirm email is on, the site works without logging in, on this device', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Good outfits. Less effort.' })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toHaveCount(0);
  await expect(page.getByText(/Signed in as/)).toHaveCount(0);
  await page.goto('/privacy');
  await expect(page.getByRole('button', { name: 'Closet visibility: Private' })).toBeVisible({ timeout: 20000 });
  await expect(page.getByText('On this device: your closet, quiz answers and saved looks.')).toBeVisible();
  expect(errors).toEqual([]);
});

async function logIn(page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Username' }).fill(account.username);
  await page.getByRole('textbox', { name: 'Password' }).fill(account.password);
  await page.getByRole('button', { name: /Log In/ }).click();
  // No style profile yet, so the 10 questions open straight away.
  await expect(page).toHaveURL(/quiz/, { timeout: 20000 });
  await page.getByRole('button', { name: 'Exit quiz' }).click();
  await expect(page.getByText(`Signed in as ${account.username}`).filter({ visible: true })).toBeVisible({ timeout: 20000 });
}
const backedUp = (page) => page.waitForResponse((response) => response.url().endsWith('/account/data') && response.request().method() === 'POST' && response.ok(), { timeout: 20000 });

test('an account follows the person to another device, and logging out clears this one', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'One run is enough; it changes the account.');
  const errors = [];
  const first = await browser.newContext();
  const page = await first.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await logIn(page);

  // New accounts start on the sample closet. Save a look and wait for the account copy.
  await expect(page.getByText('Showing the sample closet')).toBeVisible();
  await page.getByRole('button', { name: 'Casual', exact: true }).click();
  const saved = backedUp(page);
  await page.getByRole('button', { name: 'Save this look' }).first().click();
  await saved;
  await expect(page.getByRole('button', { name: 'Remove saved look' })).toHaveCount(1);

  // Keep a photo for Try on.
  await page.goto('/try-on');
  await page.getByRole('button', { name: 'Add a photo of you' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('Choose from photos', { exact: true }).click();
  await (await chooser).setFiles(photo);
  await page.getByRole('button', { name: 'Save this photo for next time' }).click();
  await expect(page.getByText('Saved. It will be ready next time you open Try on.')).toBeVisible({ timeout: 20000 });

  // Privacy settings load for this account.
  await page.goto('/privacy');
  await expect(page.getByRole('button', { name: 'Closet visibility: Private' })).toBeVisible({ timeout: 20000 });
  await expect(page.getByText('Cloud privacy isn’t connected')).toHaveCount(0);

  // Log out: back to the login screen, and this device no longer holds the saved look.
  await page.goto('/');
  await page.getByRole('button', { name: `Log out of ${account.username}` }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('@fitcheck/suggest-memory-v1') || '{"saved":[]}').saved.length)).toBe(0);
  await first.close();

  // A second device: the saved look and photo come back.
  const second = await browser.newContext();
  const other = await second.newPage();
  other.on('pageerror', (error) => errors.push(error.message));
  await logIn(other);
  await other.getByRole('button', { name: 'Casual', exact: true }).click();
  await expect(other.getByRole('button', { name: 'Remove saved look' })).toHaveCount(1);
  await other.goto('/try-on');
  await expect(other.getByText('Using your saved photo.')).toBeVisible({ timeout: 20000 });
  await other.getByRole('button', { name: 'Delete saved photo' }).click();
  await expect(other.getByText('Your saved photo was deleted from your account.')).toBeVisible();
  // Leave the account as it started: remove the saved look, then log out.
  await other.goto('/');
  await other.getByRole('button', { name: 'Casual', exact: true }).click();
  const removed = backedUp(other);
  await other.getByRole('button', { name: 'Remove saved look' }).click();
  await removed;
  await other.getByRole('button', { name: `Log out of ${account.username}` }).click();
  await expect(other.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
  await second.close();
  expect(errors).toEqual([]);
});

test('a new account can be made from the login screen and opens the 10 questions', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop' || Boolean(process.env.NO_NEW_ACCOUNTS), 'Makes an account (skip with NO_NEW_ACCOUNTS=1 on the real Supabase).');
  const name = `new-${Date.now().toString(36)}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await expect(page.getByRole('heading', { name: 'Make your style space.' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Username' }).fill(name);
  await page.getByRole('textbox', { name: 'Password' }).fill('a-new-password-1');
  await page.getByRole('button', { name: /Create account/ }).click();
  await expect(page).toHaveURL(/quiz/, { timeout: 20000 });
  await expect(page.getByText('Your answers are saved to your account.')).toBeVisible();
  await page.getByRole('button', { name: 'Exit quiz' }).click();
  await expect(page.getByText(`Signed in as ${name}`).filter({ visible: true })).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: `Log out of ${name}` }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
  // And back in with the same name and password.
  await page.getByRole('textbox', { name: 'Username' }).fill(name.toUpperCase());
  await page.getByRole('textbox', { name: 'Password' }).fill('a-new-password-1');
  await page.getByRole('button', { name: /Log In/ }).click();
  await expect(page).toHaveURL(/quiz/, { timeout: 20000 });
});

test('wrong passwords and taken usernames get plain answers', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Username' }).fill(account.username);
  await page.getByRole('textbox', { name: 'Password' }).fill('definitely-wrong-1');
  await page.getByRole('button', { name: /Log In/ }).click();
  await expect(page.getByText('That username and password don’t match.')).toBeVisible();
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByRole('textbox', { name: 'Password' }).fill('another-password-1');
  await page.getByRole('button', { name: /Create account/ }).click();
  await expect(page.getByText('That username is taken. Pick another one.')).toBeVisible();
});
