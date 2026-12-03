import { importLegacyCollections } from './legacyCollections';
import { notifyLocalChange } from '../account/localChanges';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { readLarge, removeLarge, writeLarge } from './largeStore.web';
import { createEmptyWardrobeState, isWardrobeState, pruneExpiredItems } from './wardrobeModel';
const KEY = '@fitcheck/wardrobe-v1';
const SMALL = 1000000;
let writes = Promise.resolve();
let inLargeStore = false;

// The closet lives in exactly one place: localStorage while it is small, IndexedDB once photos make it big.
async function readState() {
  const small = await AsyncStorage.getItem(KEY);
  if (small !== null) return small;
  let large = null;
  try { large = await readLarge(KEY); } catch (error) { if (globalThis.indexedDB) throw error; }
  inLargeStore = large !== null;
  return large;
}
async function writeState(text) {
  if (text.length > SMALL && globalThis.indexedDB) {
    await writeLarge(KEY, text);
    inLargeStore = true;
    await AsyncStorage.removeItem(KEY);
    return;
  }
  await AsyncStorage.setItem(KEY, text);
  if (inLargeStore) { await removeLarge(KEY); inLargeStore = false; }
}
export async function loadWardrobeState() {
  const raw = await readState();
  if (raw === null) {
    const state = await importLegacyCollections(createEmptyWardrobeState());
    if (state.personalItems.length || state.wishlistItems.length) await saveWardrobeState(state);
    return { state, cleanupWarning: '' };
  }
  let state;
  try { state = JSON.parse(raw); } catch { throw new Error('Saved wardrobe data could not be read as valid JSON.'); }
  if (!isWardrobeState(state)) throw new Error('Saved wardrobe data has an unsupported or invalid format.');
  const { state: pruned, expired } = pruneExpiredItems(state);
  if (expired.length) await saveWardrobeState(pruned);
  return { state: pruned, cleanupWarning: '' };
}
export function saveWardrobeState(state) {
  if (!isWardrobeState(state)) return Promise.reject(new Error('The wardrobe data is invalid and was not saved.'));
  const next = writes.then(() => writeState(JSON.stringify(state))).then(notifyLocalChange);
  writes = next.catch(() => {}); return next;
}
export async function saveWardrobePhoto(sourceUri) {
  const context = ImageManipulator.manipulate(sourceUri);
  // The web resizer treats a null height as zero, so leave it out. 900 px also keeps browser storage small.
  context.resize({ width: 900 });
  const image = await context.renderAsync();
  const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.82, base64: true });
  if (!result.base64) throw new Error('The clothing photo could not be saved.');
  return `data:image/jpeg;base64,${result.base64}`;
}
export async function deleteWardrobePhoto() { /* Browser photos are owned by their stored record. */ }
export function wardrobePhotoExists(uri) { return typeof uri === 'string' && /^(data:image\/|https?:\/\/|public-photo:)/.test(uri); }
