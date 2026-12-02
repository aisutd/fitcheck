// Real try-ons on this PC's GPU (about a minute a piece). Run with TRYON_LIVE=1 and TRYON_PERSON=<photo of one person, head to knees>.
const path = require('node:path');
const { test, expect } = require('@playwright/test');
test.skip(!process.env.TRYON_LIVE || !process.env.TRYON_PERSON, 'Needs the try-on model running and a person photo.');
test.describe.configure({ mode: 'serial' });
test.setTimeout(8 * 60 * 1000);
test.beforeEach(async ({ page }, info) => {
 test.skip(info.project.name !== 'desktop', 'One run is enough for the GPU.');
 await page.addInitScript(() => !localStorage.getItem('@fitcheck/wardrobe-v1') && localStorage.setItem('@fitcheck/wardrobe-v1', JSON.stringify({ schemaVersion: 1, mode: 'demo', personalItems: [], recentlyDeleted: [], wishlistItems: [], demoAvailability: {} })));
});
async function choose(page, button, file) {
 await page.getByRole('button', { name: button }).click();
 const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose from photos' }).click()]);
 await chooser.setFiles(file);
}

test('a whole outfit: top and pants in one picture', async ({ page }) => {
 await page.goto('/try-on');
 await page.getByRole('button', { name: 'Use Rose Long-Sleeve Top' }).click();
 await page.getByRole('button', { name: 'Use Black Wide-Leg Trousers' }).click();
 await expect(page.getByText('Also trying on: Rose Long-Sleeve Top')).toBeVisible();
 await choose(page, 'Add a photo of you', process.env.TRYON_PERSON);
 await page.getByRole('button', { name: 'Try it on →' }).click();
 await expect(page.getByText(/Piece 1 of 2/)).toBeVisible();
 await expect(page.getByText(/Piece 2 of 2/)).toBeVisible({ timeout: 4 * 60 * 1000 });
 await expect(page.getByText('Here’s how it looks')).toBeVisible({ timeout: 4 * 60 * 1000 });
 await page.getByLabel('You wearing it').screenshot({ path: 'test-results/tryon-outfit.png' });
});

test('uploaded pants are read, tried on and added to My closet', async ({ page }) => {
 await page.goto('/try-on');
 await choose(page, 'Add a photo of you', process.env.TRYON_PERSON);
 await choose(page, 'Add a photo of the clothes', path.join(__dirname, '../assets/garments/bottom-dark-denim.webp'));
 await expect(page.getByRole('radio', { name: 'Pants, skirt or shorts' })).toBeChecked({ timeout: 60000 });
 await page.getByRole('button', { name: 'Add this to my closet' }).click();
 const note = page.getByText(/Added “.+” to My closet\./);
 await expect(note).toBeVisible({ timeout: 90000 });
 const name = (await note.textContent()).match(/“(.+)”/)[1];
 await page.getByRole('button', { name: 'Try it on →' }).click();
 await expect(page.getByText('Here’s how it looks')).toBeVisible({ timeout: 4 * 60 * 1000 });
 await page.getByLabel('You wearing it').screenshot({ path: 'test-results/tryon-pants.png' });
 const saved = await page.evaluate(async () => {
  const small = localStorage.getItem('@fitcheck/wardrobe-v1');
  if (small && small.includes('personalItems')) return JSON.parse(small).personalItems;
  const db = await new Promise((resolve, reject) => { const open = indexedDB.open('fitcheck'); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
  const names = Array.from(db.objectStoreNames);
  for (const store of names) {
   const all = await new Promise((resolve) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => resolve([]); });
   for (const value of all) { const text = typeof value === 'string' ? value : JSON.stringify(value); if (text.includes('personalItems')) return JSON.parse(typeof value === 'string' ? value : value.value || text).personalItems; }
  }
  return null;
 });
 const item = (saved || []).find((piece) => piece.name === name);
 expect(item, `saved closet: ${JSON.stringify((saved || []).map((piece) => piece.name))}`).toBeTruthy();
 expect(item.category).toBe('bottom');
 expect(item.photoUri).toBeTruthy();
 // The cutout helper only answers the dev app and the public site's gateway, not plain-http test copies.
 if (process.env.EXPECT_CUTOUT) expect(item.cutoutUri || '').toMatch(/^data:image\/webp/);
});
