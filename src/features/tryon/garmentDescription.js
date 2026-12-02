const CATEGORY_NAMES = { top: 'top', bottom: 'bottoms', layer: 'outerwear', onepiece: 'dress', shoes: 'shoes', accessory: 'accessory' };
// Starting heuristic, not calibrated probabilities. Tune against labeled examples.
const MIN_CONFIDENCE = 0.3;
const CATEGORIES = { top: 'tops', tops: 'tops', bottom: 'bottoms', bottoms: 'bottoms', shoes: 'shoes', layer: 'outerwear', outerwear: 'outerwear', onepiece: 'dresses', dresses: 'dresses', suits: 'suits', accessory: 'accessories', accessories: 'accessories' };
function getGarmentCategory(item = {}) {
  const normalize = value => typeof value === 'string' ? CATEGORIES[value.trim().toLowerCase()] : undefined;
  const saved = normalize(item.category);
  if (saved) return saved;
  const tags = item.recognition || {};
  const score = tags.scores?.category ?? tags.predictions?.category?.score;
  return typeof score === 'number' && Number.isFinite(score) && score >= MIN_CONFIDENCE && score <= 1
    ? normalize(tags.category) || 'unknown' : 'unknown';
}
const ALIASES = { 'slim/fitted': 'fitted', plain: 'solid', grey: 'gray', tshirt: 't-shirt', 't shirt': 't-shirt', tanktop: 'tank top', 'polka dot': 'polka-dot', tops: 'top', dresses: 'dress' };
function label(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim().toLowerCase().replace(/\s+/g, ' ');
  return ['', 'not applicable', 'unknown', 'unclear', 'n/a', 'other', 'none'].includes(text) ? '' : ALIASES[text] || text;
}

// Prefer the wardrobe fields the user reviewed; fill missing details from AI tags.
function buildGarmentDescription(item = {}) {
  const tags = item.recognition || {};
  function recognized(field) {
    const score = tags.scores?.[field] ?? tags.predictions?.[field]?.score;
    return typeof score === 'number' && Number.isFinite(score) && score >= MIN_CONFIDENCE && score <= 1 ? label(tags[field]) : '';
  }
  function reviewed(field, value) {
    const text = label(value);
    // Auto-filled wardrobe fields are still AI suggestions when unchanged.
    return text && text !== label(tags[field]) ? text : recognized(field);
  }
  const kind = reviewed('item', item.clothingType || item.itemType || item.item);
  const category = reviewed('category', CATEGORY_NAMES[item.category] || item.category);
  const shoe = /\b(shoes?|sneakers?|boots?|sandals?|heels?|loafers?|slippers?|trainers?|footwear)\b/.test(kind || category);
  const accessory = /\b(accessor(?:y|ies)|bags?|belts?|hats?|scarves|scarf|jewel(?:ry|lery)|sunglasses)\b/.test(kind || category);
  const design = reviewed('design', item.design);
  // Avoid treating vague style words like "classic" or "formal" as patterns.
  const patterns = ['solid', 'striped', 'plaid', 'floral', 'polka-dot', 'graphic', 'ribbed', 'knitted', 'lace', 'embroidered', 'pleated', 'ruffled', 'distressed', 'textured', 'patterned', 'tie-dye'];
  const parts = [
    reviewed('color', item.color),
    shoe || accessory ? '' : reviewed('fit', item.fit),
    reviewed('material', item.material),
    patterns.includes(design) ? design : '',
    kind || category,
  ];
  return [...new Set(parts.filter(Boolean))].join(' ').slice(0, 500).trim() || 'a clothing item';
}

module.exports = { buildGarmentDescription, getGarmentCategory, MIN_CONFIDENCE };
