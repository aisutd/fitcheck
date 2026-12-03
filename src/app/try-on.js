import { buildGarmentDescription, getGarmentCategory } from '../features/tryon/garmentDescription';
import { resolveImageUri } from '../features/collections/photoSource';
import { router, useLocalSearchParams } from 'expo-router';
import { useFitCheck } from '../fitcheckContext';
import VirtualTryOn from '../features/tryon/VirtualTryOn';
import { Image, Text, View } from 'react-native';
import { useEffect, useState } from 'react';
import FeaturePage, { ui } from '../components/FeaturePage';
import { garmentUri } from '../features/wardrobe/garmentImage';
import { WARDROBE as DEMO_ITEMS } from '../features/wardrobe/demoCloset';
import { photoToJpeg } from '../services/photoJpeg';
import { forgetSavedPhoto, loadSavedPhoto, savePhoto } from '../features/account/account';
import { addPhotoToCloset } from '../features/wardrobe/addFromPhoto';

// The try-on model changes the upper body, the lower body or a whole dress; not shoes or accessories yet.
const WORKS = ['top', 'layer', 'bottom', 'onepiece'];
const toGarment = (item) => ({ id: item.id, name: item.name, uri: resolveImageUri(garmentUri(item)), garmentDescription: buildGarmentDescription(item), garmentCategory: getGarmentCategory(item) });

// An outfit is tried on as a dress, or as a top (or jacket) with pants or a skirt.
function outfitPieces(items) {
  const dress = items.find((item) => item.category === 'onepiece');
  const upper = items.find((item) => item.category === 'top') || items.find((item) => item.category === 'layer');
  const lower = items.find((item) => item.category === 'bottom');
  if (dress && !upper && !lower) return [dress];
  if (upper) return lower ? [upper, lower] : [upper];
  return lower ? [lower] : dress ? [dress] : [];
}

function asPhoto(item) {
  const choice = toGarment(item);
  return photoToJpeg({ uri: choice.uri }).then(({ uri }) => new Promise((resolve) => Image.getSize(uri,
    (width, height) => resolve({ ...choice, uri, width, height, type: 'image', mimeType: 'image/jpeg', fileName: 'garment.jpg', garmentName: item.name, closetId: item.id }),
    () => resolve(null))), () => null);
}

export default function TryOnRoute() {
 const { items = '', demo = '' } = useLocalSearchParams();
 const { wardrobeState, account, hasSavedPhoto, setHasSavedPhoto, persistWardrobe } = useFitCheck();
 const source = demo || wardrobeState.mode === 'demo' ? DEMO_ITEMS : wardrobeState.personalItems;
 const usable = source.filter((item) => item.photoUri && WORKS.includes(item.category));
 const ids = String(items).split(',').filter(Boolean);
 const pieces = outfitPieces(usable.filter((item) => ids.includes(item.id)));
 const [loaded, setLoaded] = useState(null);
 useEffect(() => {
  if (!pieces.length) return;
  Promise.all(pieces.map(asPhoto)).then((photos) => setLoaded(photos.filter(Boolean)));
  // Load the outfit's pieces once; the user can change them on the next screen.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 }, []);
 if (pieces.length && !loaded) return <FeaturePage title="Try on"><Text style={ui.body}>Loading {pieces.map((item) => item.name).join(' and ')}…</Text></FeaturePage>;
 const [garment = null, ...others] = loaded || [];
 const notice = !pieces.length && ids.length ? 'This outfit has no piece with a photo that Try on can use. It works with tops, jackets, pants, skirts and dresses, so add one below.' : '';
 const savedPhoto = account ? { has: hasSavedPhoto, load: loadSavedPhoto, save: savePhoto, forget: forgetSavedPhoto, onChange: setHasSavedPhoto } : undefined;
 const addToCloset = async (photo, kind, tags) => (await addPhotoToCloset(photo, { tags, kind, persistWardrobe })).name;
 return <View style={{ flex: 1 }}><VirtualTryOn initialGarment={garment} initialOthers={others} closet={usable.map(toGarment)} notice={notice} savedPhoto={savedPhoto} onAddToCloset={addToCloset} onClose={() => router.replace('/')} /></View>;
}
