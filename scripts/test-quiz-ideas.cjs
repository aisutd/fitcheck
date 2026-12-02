const assert = require('node:assert/strict');
const { IDEAS, quizOutfitIdea } = require('../src/features/quiz/quizOutfitIdeas');
const { QUIZ_SHOPPING } = require('../src/features/quiz/carouselModel');
const { WARDROBE } = require('../src/features/wardrobe/demoCloset');

assert.deepEqual(Object.keys(IDEAS).sort(), Object.keys(QUIZ_SHOPPING).sort(), 'every weather answer has a picture');
for (const [id, pieces] of Object.entries(IDEAS)) {
  const items = quizOutfitIdea(id, WARDROBE);
  assert.equal(items.length, pieces.length, `${id} uses only pieces that exist in the sample closet`);
  assert.ok(items.some((item) => item.category === 'top'), `${id} shows a top`);
  assert.ok(items.some((item) => item.category === 'shoes'), `${id} shows shoes`);
  assert.ok(items.every((item) => item.photoUri), `${id} uses real photos`);
}
const shorts = quizOutfitIdea('shorts-and-tee', WARDROBE);
assert.ok(shorts.some((item) => /short/i.test(item.name)), 'shorts answers show shorts');
assert.ok(quizOutfitIdea('waterproof-layers', WARDROBE).some((item) => item.waterproof), 'rain answer shows a rain jacket');
assert.deepEqual(quizOutfitIdea('unknown', WARDROBE), []);
console.log('Passed quiz outfit pictures: every answer maps to real sample-closet pieces.');
