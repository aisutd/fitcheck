const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { WARDROBE } = require('../src/features/wardrobe/demoCloset');
const { OCCASIONS, generateRecommendations } = require('../src/features/suggest/outfitRecommendations');
const { coordination } = require('../src/features/suggest/colorMatch');
const { suggestDetails } = require('../src/features/recognition/suggestDetails');
const { applyRecognition } = require('../src/features/recognition/recognitionAdapter');
const { isWardrobeItem } = require('../src/features/wardrobe/wardrobeModel');
const photos = fs.readFileSync(path.join(__dirname, '../src/features/collections/demoPhotos.js'), 'utf8');
for (const item of WARDROBE) {
  assert.ok(isWardrobeItem({ ...item, available: true }), item.id);
  const name = item.photoUri.slice('public-photo:'.length);
  assert.ok(photos.includes(`'${name}'`) && fs.existsSync(path.join(__dirname, '../assets', name)), `${item.id} has a real picture`);
}
for (const occasion of OCCASIONS) {
  const { recommendations } = generateRecommendations(occasion, WARDROBE, null, { varied: true });
  assert.equal(recommendations.length, 3, occasion);
  assert.ok(recommendations.every((look) => look.complete && look.items.every((item) => item.occasions.includes(occasion))), occasion);
  assert.ok(new Set(recommendations.map((look) => look.items.find((item) => ['top', 'onepiece'].includes(item.category)).id)).size > 1, `${occasion} looks differ`);
}
const answers = (styles, colors, fits) => ({ answers: { q1: { styles }, q2: { fits }, q3: { colors }, q4: { priorities: ['style', 'comfort', 'weather'] } } });
const look = (profile) => generateRecommendations('Casual', WARDROBE, profile, { varied: true }).recommendations[0];
const sporty = look(answers(['streetwear'], ['darks'], ['oversized'])), neat = look(answers(['minimalist', 'classic'], ['neutrals'], ['relaxed']));
assert.notEqual(sporty.signature, neat.signature, 'quiz answers change the demo outfit');
assert.ok(sporty.score > 0 && neat.score > 0);
const hex = (category, colorHex) => ({ category, colorHex });
assert.ok(coordination([hex('top', '#F4F4F2'), hex('bottom', '#24344F')]) > coordination([hex('top', '#E03030'), hex('bottom', '#30C040')]), 'neutrals beat clashing brights');
assert.ok(coordination([{ category: 'top', color: 'White' }, { category: 'bottom', color: 'Navy' }]) > 0.8, 'color names work without a hex value');
const scan = (tags) => ({ id: `scan-${tags.item}`, available: true, color: '', fit: '', name: '', ...suggestDetails(tags), ...applyRecognition({ name: '', color: '', fit: '' }, tags) });
const closet = [scan({ category: 'Tops', item: 'shirt', color: 'White', design: 'Solid' }), scan({ category: 'Bottoms', item: 'pants', color: 'Black', design: 'Solid' }), scan({ category: 'Shoes', item: 'dress shoe', color: 'Brown', design: 'Solid' })];
assert.ok(closet.every(isWardrobeItem));
for (const occasion of ['Work', 'Formal', 'Date Night']) assert.ok(generateRecommendations(occasion, closet).recommendations[0].complete, `scanned clothes make a ${occasion} look`);
assert.ok(!suggestDetails({ category: 'Tops', item: 't-shirt', design: 'Graphic' }).occasions.includes('Work'));
assert.ok(suggestDetails({ category: 'Bottoms', item: 'pants', fit: 'Jogger' }).occasions.includes('Gym'));
assert.deepEqual(suggestDetails(null), {}); assert.deepEqual(suggestDetails({}), {});
console.log(`Passed real demo garments (${WARDROBE.length}), complete varied looks for every occasion, quiz personalization, color matching and scanned-clothes checks.`);
