const assert = require('node:assert/strict');
const { searchItems, searchSavedLooks, closetOutfits, closetForAi, occasionFor } = require('../src/features/search/closetSearch');
const { WARDROBE, generateRecommendations } = require('../src/features/suggest/outfitRecommendations');
const { usernameProblem, emailFor, usernameFrom, accountError } = require('../src/features/account/accountModel');
const { createApp } = require('../services/search/server.cjs');

// Vibe words find the pieces people mean, best first.
const cute = searchItems(WARDROBE, 'cute');
assert.ok(cute.exact.length > 0, '"cute" finds pieces in the sample closet');
assert.equal(cute.exact[0].name, 'Rose Long-Sleeve Top');
assert.deepEqual(searchItems(WARDROBE, 'cute outfits').exact.map((item) => item.id), cute.exact.map((item) => item.id), 'filler words are ignored');
assert.ok(searchItems(WARDROBE, 'pink').exact.some((item) => item.name === 'Rose Long-Sleeve Top'), 'colour families match');
assert.deepEqual(searchItems(WARDROBE, 'black jacket').exact.map((item) => item.name), ['Black Blazer'], 'every word must match, in any order');
assert.ok(!searchItems(WARDROBE, 'interview').exact.some((item) => item.occasions.includes('Gym') && !item.occasions.includes('Work')), 'category synonyms never pull in gym clothes');
// A tag the person typed themselves is found directly.
const mine = [{ id: 'p1', name: 'Floral blouse', category: 'top', color: 'White', styleTags: ['Cute'], occasions: ['Casual'] }, { id: 'p2', name: 'Grey hoodie', category: 'layer', color: 'Grey', styleTags: [], occasions: ['Casual'] }];
assert.deepEqual(searchItems(mine, 'cute').exact.map((item) => item.id), ['p1']);
assert.deepEqual(searchItems(mine, 'material').exact, [], 'unknown words do not match everything');
assert.equal(searchItems(mine, '').exact.length, 0);

// Occasions and outfits come from the closet.
assert.equal(occasionFor('cute'), 'Date Night');
assert.equal(occasionFor('interview'), 'Work');
assert.equal(occasionFor('wedding guest'), 'Formal');
const outfits = closetOutfits('cute', WARDROBE, generateRecommendations, {});
assert.equal(outfits.occasion, 'Date Night');
assert.ok(outfits.outfits.length > 0 && outfits.outfits.every((outfit) => outfit.items.every((item) => WARDROBE.includes(item))), 'outfits use only closet pieces');

// Saved looks are searched too, by their pieces and occasion.
const looks = [{ key: 'a', mode: 'demo', occasion: 'Date Night', weather: '', items: [{ id: 'top-rose-knit', name: 'Rose Long-Sleeve Top' }] },
  { key: 'b', mode: 'demo', occasion: 'Gym', weather: '', items: [{ id: 'top-training-tee', name: 'Black Training Tee' }] }];
assert.deepEqual(searchSavedLooks(looks, WARDROBE, 'cute').map((look) => look.key), ['a']);
assert.deepEqual(searchSavedLooks(looks, WARDROBE, 'workout').map((look) => look.key), ['b']);

// The AI only gets names and tags, never photos or notes.
const sent = closetForAi([{ id: 'x', name: 'Tee', category: 'top', color: 'Red', photoUri: 'data:image/jpeg;base64,AAAA', weatherNotes: 'private', styleTags: ['a'], occasions: ['Casual'] }]);
assert.deepEqual(Object.keys(sent[0]).sort(), ['category', 'color', 'id', 'name', 'occasions', 'styles']);

// Usernames map to sign-in addresses and back.
assert.equal(usernameProblem('ab'), 'Usernames are 3 to 24 characters.');
assert.equal(usernameProblem('bad name'), 'Use only letters, numbers, dots, dashes and underscores.');
assert.equal(usernameProblem('Vedha_1'), '');
assert.equal(emailFor(' Vedha_1 '), 'vedha_1@users.tryfitcheck.pages.dev');
assert.equal(usernameFrom(emailFor('vedha_1')), 'vedha_1');
assert.equal(accountError({ code: 'invalid_credentials' }), 'That username and password don’t match.');
assert.equal(accountError({ message: 'User already registered' }), 'That username is taken. Pick another one.');
assert.equal(accountError({ status: 429 }), 'Too many tries. Wait a minute and try again.');

// The AI search server builds from closet ids it was given and drops any it made up.
(async () => {
  const app = createApp({ apiKey: 'fixture', fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body);
    assert.ok(body.messages.some((message) => message.content.includes('"id":"top-rose-knit"')), 'closet reaches the prompt');
  assert.ok(body.messages.some((message) => message.content.includes('style quiz') && message.content.includes('"styles":["Minimalist"]')), 'quiz answers reach the prompt');
    return Response.json({ choices: [{ message: { content: JSON.stringify({ category: 'Date', title: 'Soft and sweet', closet_ids: ['top-rose-knit', 'made-up'], items: [], styling_tip: 'Add a little shine.' }) } }] });
  } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/search-ai`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'cute', closet: closetForAi(WARDROBE), style: { styles: ['Minimalist'], fit: ['Relaxed'] } }) });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.deepEqual(data.closet_ids, ['top-rose-knit']);
    assert.deepEqual(data.items, []);
  } finally { await new Promise((resolve) => server.close(resolve)); }
  console.log('Passed closet search (vibe words, colours, all-words matching, typed tags, saved looks, closet-only outfits), account username and AI closet-id checks.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
