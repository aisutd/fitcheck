import Constants from 'expo-constants';
import { Platform } from 'react-native';

// The public link (https) and the Docker web container (EXPO_PUBLIC_SERVICES=gateway) serve the app and
// forward /svc/<port>/... to each service, so the browser only ever talks to the address it opened.
export const behindGateway = Platform.OS === 'web' && (globalThis.location?.protocol === 'https:' || process.env.EXPO_PUBLIC_SERVICES === 'gateway');

// EXPO_PUBLIC_* settings always win. Otherwise use the computer that is serving the app: on a phone
// "localhost" would be the phone itself, both in Safari and in Expo Go.
export function serviceUrl(configured, port) {
  if (configured) return configured.replace(/\/$/, '');
  if (behindGateway) return `${globalThis.location.origin}/svc/${port}`;
  const host = Platform.OS === 'web' ? globalThis.location?.hostname : (Constants.expoConfig?.hostUri || '').split(':')[0];
  return `http://${host || 'localhost'}:${port}`;
}
