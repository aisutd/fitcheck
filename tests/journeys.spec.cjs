// Journeys in a build without accounts (everything stays in the browser). Accounts are in accounts.spec.cjs.
const { test, expect } = require('@playwright/test');
test.skip(Boolean(process.env.ACCOUNTS_TEST), 'This build shows the login screen; see accounts.spec.cjs.');
test.beforeEach(async ({ page }) => {
 await page.addInitScript(() => !localStorage.getItem('@fitcheck/wardrobe-v1') && localStorage.setItem('@fitcheck/wardrobe-v1', JSON.stringify({ schemaVersion: 1, mode: 'demo', personalItems: [], recentlyDeleted: [], wishlistItems: [], demoAvailability: {} })));
});
test('editorial homepage, filtering, saving and integrated routes', async ({ page }) => {
 const errors = []; page.on('pageerror', (error) => errors.push(error.message));
 await page.goto('/');
 await expect(page.getByRole('heading', { name: 'Good outfits. Less effort.' })).toBeVisible();
 await page.screenshot({ path: `test-results/homepage-${test.info().project.name}.png`, fullPage: true });
 for (const name of ['Work', 'Date Night', 'Casual', 'Formal', 'Gym', 'Concert', 'Travel', 'Sleepwear']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
 await page.getByRole('button', { name: 'Casual', exact: true }).click();
 await expect(page.getByText('Easy pieces with a point of view.')).toBeVisible();
 await page.getByRole('button', { name: 'Save this look' }).first().click();
 await expect(page.getByRole('button', { name: 'Remove saved look' })).toHaveCount(1);
 await page.getByRole('button', { name: /Saved & travel/ }).click();
 await expect(page).toHaveURL(/style-tools/); await expect(page.getByText('Saved looks', { exact: true })).toBeVisible();
 await page.goto('/');
 await page.getByRole('button', { name: /Try it on/ }).first().click();
 await expect(page).toHaveURL(/try-on/); await expect(page.getByText('1 · YOU', { exact: true })).toBeVisible();
 await page.goto('/analysis'); await expect(page.getByRole('heading', { name: 'Fairness check' })).toBeVisible();
 await page.goto('/privacy'); await expect(page.getByText('A little more peace of mind.', { exact: true })).toBeVisible();
 expect(errors).toEqual([]);
});
test('wardrobe, quiz, search and shopping are reachable', async ({ page }) => {
 const errors = []; page.on('pageerror', (error) => errors.push(error.message));
 await page.goto('/'); await page.getByRole('button', { name: 'Wardrobe', exact: true }).click();
 await expect(page).toHaveURL(/wardrobe/); await expect(page.getByText('Wear what you own.', { exact: true })).toBeVisible();
 await page.getByText('My closet', { exact: true }).click();
 await page.getByRole('button', { name: /Add a piece|Add your first piece/i }).first().click();
 await expect(page.getByRole('textbox', { name: 'Item name, required' })).toBeVisible();
 await page.goto('/'); await page.getByRole('button', { name: /10 questions/ }).click();
 await expect(page).toHaveURL(/quiz/);
 await page.goto('/shopping'); await expect(page.getByRole('heading', { name: 'The finishing touch.' })).toBeVisible();
 expect(errors).toEqual([]);
});
test('search finds "cute" pieces and outfits in the sample closet before any AI idea', async ({ page }) => {
 await page.goto('/search');
 await page.getByRole('textbox', { name: 'Search clothing, occasion or style' }).fill('cute outfits');
 await expect(page.getByText(/Outfits from the sample closet · Date Night/)).toBeVisible();
 await expect(page.getByText(/Matching pieces in the sample closet · \d+/)).toBeVisible();
 await expect(page.getByText('Rose Long-Sleeve Top', { exact: true })).toBeVisible();
 await expect(page.getByText(/Ask AI to style/)).toBeVisible();
});

test('wishlist transfers use the same wardrobe store', async ({ page }) => {
 await page.goto('/');
 await expect(page.getByRole('heading', { name: 'Good outfits. Less effort.' })).toBeVisible();
 await page.evaluate(() => {
  const key = '@fitcheck/wardrobe-v1'; const state = JSON.parse(localStorage.getItem(key));
  state.wishlistItems = [{ id: 'wishlist-shirt', name: 'Blue cotton shirt', category: 'top', color: 'Blue', available: true, occasions: [], fit: 'Regular', material: 'Cotton', design: 'Solid', brand: 'Original', createdAt: '2026-01-01T00:00:00.000Z' }];
  localStorage.setItem(key, JSON.stringify(state));
 });
 await page.goto('/collections');
 await page.getByRole('button', { name: 'Open Blue cotton shirt', exact: true }).click();
 await page.getByText('Move to Closet', { exact: false }).click();
 await expect.poll(() => page.evaluate(() => {
  const state = JSON.parse(localStorage.getItem('@fitcheck/wardrobe-v1'));
  return state.personalItems.some((item) => item.name === 'Blue cotton shirt' && item.material === 'Cotton') && state.wishlistItems.length === 0;
 })).toBe(true);
 await page.goto('/wardrobe'); await page.getByText('My closet', { exact: true }).click();
 await expect(page.getByText('Blue cotton shirt', { exact: true })).toBeVisible();
});
test('mobile layout does not scroll sideways', async ({ page }) => {
 await page.setViewportSize({ width: 375, height: 812 });
 for (const path of ['/', '/try-on', '/wardrobe', '/search']) {
  await page.goto(path);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
 }
});
