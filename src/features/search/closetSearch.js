// Closet search that understands everyday words. "cute", "comfy" or "interview" rarely appear on a
// clothing tag, so each one also looks for the colors, styles, pieces and occasions people usually mean.
const { OCCASIONS } = require('../suggest/occasions');
const { QUIZ_QUESTIONS } = require('../quiz/quizModel');

const STOP = new Set(('a an the my me i im i\'m some any for to with in on of and or show find what whats should could would wear wearing ' +
  'outfit outfits look looks clothes clothing something things that is are be get give want need like pieces piece closet wardrobe ' +
  'saved please it this these those day go going really very kind sort type style styles stuff idea ideas').split(' '));

const CUTE = ['cute', 'pink', 'rose', 'blush', 'pastel', 'floral', 'lace', 'bow', 'ruffle', 'lilac', 'lavender', 'coral', 'berry', 'y2k', 'preppy', 'skirt', 'dress', 'pleated'];
const COZY = ['cozy', 'comfy', 'relaxed', 'oversized', 'knit', 'fleece', 'hoodie', 'joggers', 'sweater', 'cardigan', 'waffle', 'very casual'];
const CHIC = ['chic', 'classic', 'minimalist', 'smart casual', 'blazer', 'trousers', 'loafers', 'heels', 'tailored', 'silk'];
const WORK = ['work', 'business casual', 'smart casual', 'blazer', 'button up', 'trousers', 'oxfords', 'loafers'];
const PARTY = ['party', 'y2k', 'sequin', 'dress', 'black'];
const VIBES = {
  cute: CUTE, pretty: CUTE, girly: CUTE, sweet: CUTE, adorable: CUTE, feminine: CUTE,
  cozy: COZY, comfy: COZY, comfortable: COZY, lazy: COZY, lounge: COZY,
  chic: CHIC, elegant: CHIC, classy: CHIC, polished: CHIC, sophisticated: CHIC,
  edgy: ['edgy', 'streetwear', 'black', 'leather', 'moto', 'boots', 'oversized'],
  cool: ['streetwear', 'moto', 'denim', 'oversized', 'sneakers'],
  street: ['streetwear'], streetwear: ['streetwear'],
  sporty: ['athleisure', 'gym', 'training', 'running', 'joggers', 'sneakers', 'trainers'],
  athletic: ['athleisure', 'gym', 'training', 'running'], workout: ['gym', 'athleisure', 'training'], gym: ['gym', 'athleisure'],
  formal: ['formal', 'blazer', 'heels', 'oxfords', 'suit'], fancy: ['formal', 'dress', 'heels', 'blazer'], dressy: ['formal', 'dress', 'heels'],
  wedding: ['formal', 'dress'],
  work: WORK, office: WORK, professional: WORK, interview: WORK, business: WORK, meeting: WORK,
  date: ['date night'], dinner: ['smart casual'],
  party: PARTY, club: PARTY,
  concert: ['concert'], festival: ['y2k', 'denim'],
  vacation: ['travel'], trip: ['travel'], travel: ['travel'], airport: ['travel', 'joggers'], beach: ['travel', 'shorts', 'summer', 'hot'],
  summer: ['summer', 'hot', 'shorts', 'tee', 'linen'], hot: ['hot', 'summer', 'shorts', 'tee'], warm: ['warm', 'summer'],
  winter: ['winter', 'cold', 'coat', 'fleece', 'knit', 'boots'], cold: ['cold', 'winter', 'coat', 'fleece'], chilly: ['cold', 'fleece', 'jacket'],
  rain: ['rainy', 'rain', 'waterproof', 'anorak'], rainy: ['rainy', 'rain', 'waterproof', 'anorak'],
  casual: ['casual'], everyday: ['casual'], chill: ['casual', 'very casual'], relaxed: ['relaxed', 'casual'],
  school: ['casual', 'preppy'], class: ['casual', 'preppy'], campus: ['casual', 'preppy'],
  vintage: ['vintage', 'retro'], retro: ['vintage', 'retro'],
  minimal: ['minimalist', 'neutrals'], simple: ['minimalist', 'neutrals'], clean: ['minimalist'],
  bright: ['brights'], colorful: ['brights'], bold: ['brights'],
  dark: ['darks', 'black', 'navy', 'charcoal'], neutral: ['neutrals', 'cream', 'white', 'beige', 'taupe', 'ivory', 'grey', 'tan'],
  sleep: ['sleepwear', 'pajama', 'sleep'], pajamas: ['sleepwear', 'pajama'], bed: ['sleepwear'],
  gray: ['grey', 'gray', 'charcoal', 'slate'], grey: ['grey', 'gray', 'charcoal', 'slate'],
  pink: ['pink', 'rose', 'blush', 'berry', 'coral', 'magenta', 'fuchsia'], purple: ['purple', 'violet', 'lilac', 'lavender', 'plum'],
  red: ['red', 'berry', 'burgundy', 'maroon', 'crimson'], blue: ['blue', 'navy', 'denim', 'aqua', 'teal', 'indigo'],
  green: ['green', 'olive', 'sage', 'teal', 'khaki'], brown: ['brown', 'tan', 'espresso', 'cognac', 'chestnut', 'camel'],
  white: ['white', 'ivory', 'cream'], beige: ['beige', 'cream', 'tan', 'taupe', 'ivory'],
  shirt: ['shirt', 'top', 'tee', 'blouse'], tshirt: ['tee', 't shirt'], pants: ['pants', 'trousers', 'jeans', 'joggers'],
  jacket: ['jacket', 'blazer', 'coat', 'anorak', 'layer'], coat: ['coat', 'jacket', 'anorak'], sneakers: ['sneakers', 'trainers'],
};
// Words that point to one of the app's occasions, used to build outfits and match saved looks.
const HINTS = {
  cute: 'Date Night', pretty: 'Date Night', girly: 'Date Night', sweet: 'Date Night', date: 'Date Night', dinner: 'Date Night', party: 'Date Night', club: 'Date Night', night: 'Date Night',
  interview: 'Work', office: 'Work', professional: 'Work', business: 'Work', meeting: 'Work', work: 'Work',
  wedding: 'Formal', fancy: 'Formal', dressy: 'Formal', formal: 'Formal',
  workout: 'Gym', sporty: 'Gym', athletic: 'Gym', gym: 'Gym',
  vacation: 'Travel', trip: 'Travel', airport: 'Travel', beach: 'Travel', travel: 'Travel',
  festival: 'Concert', concert: 'Concert', sleep: 'Sleepwear', pajamas: 'Sleepwear', bed: 'Sleepwear',
  cozy: 'Casual', comfy: 'Casual', school: 'Casual', class: 'Casual', campus: 'Casual', everyday: 'Casual', chill: 'Casual', casual: 'Casual',
};
const CATEGORY_WORDS = {
  top: 'top shirt tee blouse', bottom: 'bottom pants trousers jeans skirt shorts', shoes: 'shoes footwear',
  layer: 'layer jacket coat outerwear', onepiece: 'dress one piece suit jumpsuit', accessory: 'accessory bag belt',
};

const clean = (text) => String(text || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function queryTerms(query) {
  return clean(query).split(' ').filter((word) => word && !STOP.has(word)).map((word) => {
    const base = word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
    const vibe = VIBES[word] || VIBES[base] || [];
    return { word, literal: [...new Set([word, base])], vibe: vibe.map(clean), occasion: HINTS[word] || HINTS[base] || '' };
  });
}

// What the item really says about itself. Category words ("trousers" for any bottom) only count when typed.
function itemText(item) {
  return clean([item.name, item.category, item.color, item.colorFamily, item.clothingType, item.fit,
    item.material, item.design, item.pattern, item.size, item.weatherNotes, ...(item.styleTags || []), ...(item.seasons || []),
    ...(item.occasions || []), ...(item.weatherTags || []), item.waterproof ? 'waterproof' : ''].filter(Boolean).join(' | '));
}

const has = (text, term) => new RegExp(`(^| )${escape(term)}`).test(text);

// A typed word found on the item counts most; otherwise each related word found adds a little.
function scoreText(text, terms, extra = '', occasion = '') {
  let matched = 0, points = 0;
  for (const term of terms) {
    if (term.literal.some((word) => has(text, word) || has(extra, word))) { matched += 1; points += 10; continue; }
    const related = term.vibe.filter((word) => has(text, word)).length + (occasion && term.occasion === occasion ? 1 : 0);
    if (related) { matched += 1; points += Math.min(5, related); }
  }
  return { matched, points };
}

function rank(items, query) {
  const terms = queryTerms(query);
  if (!terms.length) return { terms, scored: [] };
  const scored = items.map((item) => ({ item, ...scoreText(itemText(item), terms, clean(CATEGORY_WORDS[item.category])) }))
    .filter((entry) => entry.matched)
    .sort((a, b) => b.matched - a.matched || b.points - a.points || String(a.item.name).localeCompare(String(b.item.name)));
  return { terms, scored };
}

// exact: every word matched (best first). close: when nothing matches every word, anything that matches one.
function searchItems(items, query) {
  const { terms, scored } = rank(items, query);
  const exact = scored.filter((entry) => entry.matched === terms.length).map((entry) => entry.item);
  return { terms, exact, close: exact.length ? [] : scored.map((entry) => entry.item) };
}

function searchSavedLooks(looks, items, query) {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const byId = new Map(items.map((item) => [item.id, item]));
  return looks.map((look) => {
    const text = clean([look.weather, ...look.items.map((piece) => byId.has(piece.id) ? itemText(byId.get(piece.id)) : piece.name)].join(' | '));
    return { look, ...scoreText(text, terms, clean(look.occasion), look.occasion) };
  }).filter((entry) => entry.matched === terms.length).sort((a, b) => b.points - a.points).map((entry) => entry.look);
}

// Which occasion the words point to, if any ("cute" → Date Night, "interview" → Work).
function occasionFor(query, matchedItems = []) {
  const terms = queryTerms(query);
  const named = OCCASIONS.find((occasion) => clean(query).includes(clean(occasion))) || terms.map((term) => term.occasion).find(Boolean);
  if (named) return named;
  const counts = new Map();
  for (const item of matchedItems) for (const occasion of item.occasions || []) counts.set(occasion, (counts.get(occasion) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

// Outfits for that occasion that use the best-matching pieces. Looks through more combinations when needed.
function closetOutfits(query, items, generate, options = {}) {
  const { terms, scored } = rank(items, query);
  const best = scored.filter((entry) => entry.matched === terms.length);
  const pool = best.length ? best : scored;
  const occasion = occasionFor(query, pool.map((entry) => entry.item));
  if (!occasion || !pool.length) return { occasion, outfits: [] };
  const top = pool[0].points;
  const focus = new Set(pool.filter((entry) => entry.points >= Math.max(1, top / 2)).slice(0, 12).map((entry) => entry.item.id));
  const hits = (outfit) => outfit.items.filter((item) => focus.has(item.id)).length;
  const found = new Map();
  let seen = [];
  for (let page = 0; page < 8 && found.size < 6; page += 1) {
    const result = generate(occasion, items, options.profile || null, { ...options, previousSignatures: seen, varied: false });
    for (const outfit of result.recommendations) if (outfit.complete !== false && hits(outfit)) found.set(outfit.signature, outfit);
    if (!result.moreAvailable) break;
    seen = [...seen, ...result.signatures];
  }
  return { occasion, outfits: [...found.values()].sort((a, b) => hits(b) - hits(a)).slice(0, 2) };
}

// A short list the AI can build outfits from, without photos or private notes.
function closetForAi(items, limit = 80) {
  return items.slice(0, limit).map((item) => ({
    id: String(item.id).slice(0, 64), name: String(item.name || '').slice(0, 60), category: item.category,
    color: String(item.color || '').slice(0, 30), styles: (item.styleTags || []).slice(0, 4), occasions: (item.occasions || []).slice(0, 4),
  }));
}

// The person's quiz answers in plain words, for the AI idea. Only the answer labels; nothing personal.
const AI_NAMES = { styles: 'styles', fits: 'fit', colors: 'colors', priorities: 'priorities, most important first', coldOutfits: 'cold-weather outfits', coldSensitivity: 'feels the cold',
  hotOutfits: 'hot-weather outfits', heatTolerance: 'heat', coverage: 'coverage', rainOutfits: 'rainy-day outfits', rainProtection: 'rain protection', rainFootwear: 'rain footwear',
  formality: 'everyday formality', adventurousness: 'how adventurous', challenges: 'wants help with', primaryGoal: 'main goal' };
function profileForAi(profile) {
  const answers = profile?.answers;
  if (!answers) return null;
  const out = {};
  for (const question of QUIZ_QUESTIONS) for (const group of question.groups) {
    const value = answers[question.id]?.[group.id];
    const ids = Array.isArray(value) ? value : value ? [value] : [];
    const labels = ids.map((id) => group.options.find((option) => option.id === id)?.label).filter(Boolean);
    if (labels.length) out[AI_NAMES[group.id] || group.id] = labels;
  }
  return Object.keys(out).length ? out : null;
}

module.exports = { queryTerms, searchItems, searchSavedLooks, occasionFor, closetOutfits, closetForAi, profileForAi, itemText };
