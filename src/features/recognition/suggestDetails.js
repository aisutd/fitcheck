// Sensible starting details for a recognized piece, so it can appear in outfits right away. The user can change any of them.
const BASE = {
  't-shirt': { occasions: ['Casual', 'Travel', 'Concert'], styleTags: ['casual', 'minimalist'], warmth: 'Light', coverage: 'Moderate', weatherTags: ['hot', 'mild'] },
  shirt: { occasions: ['Work', 'Formal', 'Date Night', 'Casual'], styleTags: ['classic', 'smart-casual', 'business-casual'], warmth: 'Light', coverage: 'More', weatherTags: ['mild', 'hot'] },
  blouse: { occasions: ['Work', 'Date Night', 'Formal'], styleTags: ['classic', 'smart-casual', 'business-casual'], warmth: 'Light', coverage: 'More', weatherTags: ['mild', 'hot'] },
  sweater: { occasions: ['Casual', 'Work', 'Date Night', 'Travel'], styleTags: ['classic', 'casual'], warmth: 'Warm', coverage: 'More', weatherTags: ['cold', 'mild'] },
  hoodie: { occasions: ['Casual', 'Travel', 'Gym'], styleTags: ['streetwear', 'athleisure', 'casual'], warmth: 'Warm', coverage: 'More', weatherTags: ['cold', 'mild'] },
  coat: { occasions: ['Work', 'Formal', 'Date Night', 'Casual', 'Travel'], styleTags: ['classic'], warmth: 'Warm', coverage: 'More', weatherTags: ['cold'] },
  jacket: { occasions: ['Casual', 'Date Night', 'Concert', 'Travel'], styleTags: ['casual', 'classic'], warmth: 'Warm', coverage: 'More', weatherTags: ['cold', 'mild'] },
  suit: { occasions: ['Work', 'Formal'], styleTags: ['formal', 'classic'], warmth: 'Warm', coverage: 'More', weatherTags: ['mild', 'cold'] },
  jeans: { occasions: ['Casual', 'Date Night', 'Concert', 'Travel'], styleTags: ['casual', 'classic'], warmth: 'Warm', coverage: 'More', weatherTags: ['cold', 'mild'] },
  pants: { occasions: ['Work', 'Casual', 'Date Night', 'Formal', 'Travel'], styleTags: ['classic', 'smart-casual', 'business-casual'], warmth: 'Warm', coverage: 'More', weatherTags: ['mild', 'cold'] },
  shorts: { occasions: ['Casual', 'Travel'], styleTags: ['casual'], warmth: 'Light', coverage: 'Minimal', weatherTags: ['hot'] },
  skirt: { occasions: ['Work', 'Date Night', 'Casual', 'Formal'], styleTags: ['classic', 'smart-casual'], warmth: 'Light', coverage: 'Moderate', weatherTags: ['mild', 'hot'] },
  dress: { occasions: ['Date Night', 'Formal', 'Work', 'Casual'], styleTags: ['classic', 'smart-casual'], warmth: 'Light', coverage: 'Moderate', weatherTags: ['mild', 'hot'] },
  boots: { occasions: ['Work', 'Date Night', 'Casual', 'Concert', 'Travel'], styleTags: ['classic'], warmth: 'Warm', coverage: 'More', weatherTags: ['cold', 'rainy'] },
  'dress shoe': { occasions: ['Work', 'Formal', 'Date Night'], styleTags: ['classic', 'formal', 'business-casual'], weatherTags: ['mild'] },
  sneakers: { occasions: ['Casual', 'Travel', 'Concert', 'Gym'], styleTags: ['casual', 'athleisure'], weatherTags: ['mild', 'hot'] },
};
const CATEGORY = { Tops: 't-shirt', Bottoms: 'pants', Dresses: 'dress', Outerwear: 'jacket', Suits: 'suit', Shoes: 'sneakers' };
const HEX = { White: '#F1F1EF', Black: '#1E1F21', Gray: '#8A8D90', Beige: '#DCCBB0', Brown: '#5F4130', Maroon: '#6B2433', Red: '#B93A38', Pink: '#D98CA8', Purple: '#6C4A96', Blue: '#3F6FB5', Green: '#4E7F57', Yellow: '#DDBB3F', Orange: '#D9772F' };
const without = (list, ...gone) => list.filter((value) => !gone.includes(value));
const plus = (list, ...more) => [...new Set([...list, ...more])];

function suggestDetails(tags) {
  if (!tags || typeof tags !== 'object') return {};
  const base = BASE[tags.item] || BASE[CATEGORY[tags.category]];
  if (!base) return {};
  let { occasions, styleTags } = base;
  if (tags.design === 'Graphic' || tags.design === 'Distressed') { occasions = without(occasions, 'Work', 'Formal'); styleTags = plus(without(styleTags, 'minimalist', 'business-casual', 'classic'), 'streetwear'); }
  if (tags.design === 'Sporty' || ['Athletic', 'Compression'].includes(tags.fit)) { occasions = plus(without(occasions, 'Work', 'Formal', 'Date Night'), 'Gym'); styleTags = plus(styleTags, 'athleisure'); }
  if (tags.design === 'Formal' || tags.design === 'Elegant') { occasions = plus(occasions, 'Formal', 'Date Night'); styleTags = plus(styleTags, 'formal'); }
  if (['Fleece', 'Jersey'].includes(tags.material) && tags.item === 'pants') { occasions = plus(without(occasions, 'Work', 'Formal', 'Date Night'), 'Gym'); styleTags = ['athleisure', 'casual']; }
  if (['Jogger', 'Baggy'].includes(tags.fit)) { occasions = plus(without(occasions, 'Work', 'Formal', 'Date Night'), 'Gym'); styleTags = ['athleisure', 'casual', 'streetwear']; }
  if (['Floral', 'Plaid', 'Striped'].includes(tags.design)) styleTags = plus(without(styleTags, 'minimalist'), tags.design === 'Floral' ? 'vintage' : 'preppy');
  return { occasions: [...occasions], styleTags: [...styleTags], warmth: base.warmth || '', coverage: base.coverage || '', weatherTags: [...base.weatherTags], colorHex: HEX[tags.color] || '' };
}
module.exports = { suggestDetails };
