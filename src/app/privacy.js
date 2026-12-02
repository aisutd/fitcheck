import { useState, useEffect } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { PrivacyDataScreen } from '../features/privacy/App';
import { onPrivacyReset } from '../features/privacy/lib/privacyApi';
export default function PrivacyRoute() {
 const [generation, setGeneration] = useState(0);
 useEffect(() => {
  return onPrivacyReset(() => setGeneration((value) => value + 1));
 }, []);
 return <View style={{ flex: 1 }}><PrivacyDataScreen key={generation} onBack={() => router.replace('/')} /></View>;
}
