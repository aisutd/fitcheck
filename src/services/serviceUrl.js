import Constants from 'expo-constants';
import { Platform } from 'react-native';

// EXPO_PUBLIC_* settings always win. Otherwise use the computer that is serving the app: on a phone
// "localhost" would be the phone itself, both in Safari and in Expo Go.
export function serviceUrl(configured, port) {
  if (configured) return configured.replace(/\/$/, '');
  // The public link has one secure address; its gateway forwards /svc/<port> to this computer.
  if (Platform.OS === 'web' && globalThis.location?.protocol === 'https:') return `${globalThis.location.origin}/svc/${port}`;
  const host = Platform.OS === 'web' ? globalThis.location?.hostname : (Constants.expoConfig?.hostUri || '').split(':')[0];
  return `http://${host || 'localhost'}:${port}`;
}
