import { tagPhoto } from '../recognition/photoService';
import { applyRecognition } from '../recognition/recognitionAdapter';
import { suggestDetails } from '../recognition/suggestDetails';
import { cutOutGarment } from '../recognition/cutoutService';
import { addPersonalItem } from './wardrobeModel';
import { deleteWardrobePhoto, saveWardrobePhoto } from './wardrobeStorage';

const blank = (value) => value === '' || value === undefined || value === null || (Array.isArray(value) && !value.length);

// The same empty piece the closet's "Add a piece" form starts from.
export function newClosetItem() {
  const now = new Date().toISOString();
  return {
    id: `item-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    name: '', category: 'top', clothingType: '', color: '', colorFamily: '', colorHex: '', fit: '', size: '', sizeSystem: '',
    styleTags: [], seasons: [], weatherTags: [], weatherNotes: '', warmth: '', coverage: '', waterproof: false, occasions: [],
    available: true, photoUri: null, cutoutUri: null, createdAt: now, updatedAt: now,
  };
}

// Fill a piece from what recognition saw, like the closet form does when nothing has been typed yet.
export function itemFromTags(item, tags) {
  if (!tags) return item;
  const filled = applyRecognition(item, tags);
  for (const [key, value] of Object.entries(suggestDetails(tags))) if (blank(filled[key])) filled[key] = value;
  return filled;
}

// Clothes added from Try on go straight into My closet: background removed, details read, photo kept.
// kind is what the person picked on the Try on screen (tops, outerwear, bottoms, dresses), which wins over recognition.
export async function addPhotoToCloset(photo, { tags = null, kind = '', persistWardrobe }) {
  const [garment, read] = await Promise.all([
    cutOutGarment(photo.uri).catch(() => null),
    tags ? Promise.resolve(tags) : tagPhoto(photo).catch(() => null),
  ]);
  let item = itemFromTags(newClosetItem(), read);
  const chosen = { tops: 'top', outerwear: 'layer', bottoms: 'bottom', dresses: 'onepiece' }[kind];
  if (chosen) item.category = chosen;
  if (!item.name) item.name = { top: 'Top', layer: 'Jacket', bottom: 'Pants', onepiece: 'Dress' }[item.category] || 'New piece';
  const photoUri = await saveWardrobePhoto(photo.uri, item.id);
  item = { ...item, name: item.name.charAt(0).toUpperCase() + item.name.slice(1), photoUri, cutoutUri: garment?.uri || null, colorHex: garment?.color || '' };
  try { await persistWardrobe((state) => addPersonalItem(state, item)); }
  catch (error) { await Promise.resolve(deleteWardrobePhoto(photoUri)).catch(() => {}); throw error; }
  return item;
}
