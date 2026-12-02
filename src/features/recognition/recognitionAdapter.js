const CATEGORY_MAP = { Tops: 'top', Bottoms: 'bottom', Shoes: 'shoes', Outerwear: 'layer', Dresses: 'onepiece', Suits: 'onepiece' };
const FIT_MAP = { Fitted: 'Slim/Fitted', Slim: 'Slim/Fitted', Regular: 'Regular', Relaxed: 'Relaxed', Oversized: 'Oversized' };
// Suggested from the recognized color; the user can change it. Outfit matching uses the family.
const COLOR_FAMILY = { Black: 'Darks', Maroon: 'Darks', White: 'Neutrals', Gray: 'Neutrals', Beige: 'Neutrals', Brown: 'Earth Tones',
  Pink: 'Pastels', Red: 'Brights', Blue: 'Brights', Green: 'Brights', Yellow: 'Brights', Orange: 'Brights', Purple: 'Brights' };
function applyRecognition(form, tags) {
  if (!tags || typeof tags !== 'object' || Array.isArray(tags)) throw new Error('Recognition returned invalid clothing details.');
  return { ...form, recognition: tags, category: tags.item === 'hoodie' ? 'top' : CATEGORY_MAP[tags.category] || form.category,
    name: form.name || [tags.color, tags.item || tags.category].filter(Boolean).join(' '),
    clothingType: tags.item || form.clothingType, color: tags.color || form.color,
    colorFamily: form.colorFamily || COLOR_FAMILY[tags.color] || '',
    material: tags.material || form.material || '', design: tags.design === 'Plain' ? 'Solid' : tags.design || form.design || '',
    recognizedFit: tags.fit || '', fit: FIT_MAP[tags.fit] || form.fit || tags.fit };
}
module.exports = { applyRecognition, CATEGORY_MAP, COLOR_FAMILY };
