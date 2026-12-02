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

// The try-on model only changes upper-body clothing.
const WORKS = ['top', 'layer'];
const toGarment = (item) => ({ id: item.id, name: item.name, uri: resolveImageUri(garmentUri(item)), garmentDescription: buildGarmentDescription(item), garmentCategory: getGarmentCategory(item) });

export default function TryOnRoute() {
 const { items = '', demo = '' } = useLocalSearchParams();
 const { wardrobeState } = useFitCheck();
 const source = demo || wardrobeState.mode === 'demo' ? DEMO_ITEMS : wardrobeState.personalItems;
 const usable = source.filter((item) => item.photoUri && WORKS.includes(item.category));
 const ids = String(items).split(',').filter(Boolean);
 const first = usable.find((item) => ids.includes(item.id));
 const [garment, setGarment] = useState(null);
 const [ready, setReady] = useState(!first);
 useEffect(() => {
  if (!first) return;
  const choice = toGarment(first);
  photoToJpeg({ uri: choice.uri }).then(({ uri }) => Image.getSize(uri, (width, height) => { setGarment({ ...choice, uri, width, height, type: 'image', mimeType: 'image/jpeg', fileName: 'garment.jpg' }); setReady(true); }, () => setReady(true)), () => setReady(true));
  // Load the outfit's top once; the user can change it on the next screen.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 }, []);
 if (!ready) return <FeaturePage title="Virtual Try-On"><Text style={ui.body}>Loading {first.name}…</Text></FeaturePage>;
 const notice = first ? `Using ${first.name}. Now add a photo of you.`
  : ids.length ? 'This outfit has no top with a photo. Try-on works with tops and jackets, so add one below.' : '';
 return <View style={{ flex: 1 }}><VirtualTryOn initialGarment={garment} closet={usable.map(toGarment)} notice={notice} onClose={() => router.replace('/')} /></View>;
}
