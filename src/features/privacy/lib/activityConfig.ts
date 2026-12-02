import { Platform } from 'react-native';
import { serviceUrl } from '../../../services/serviceUrl';

// The public site reaches the privacy backend through its gateway; local browsers use this computer.
// Other builds must set EXPO_PUBLIC_ACTIVITY_API_URL to a reachable backend.
const hosted = Platform.OS === 'web' && globalThis.location?.protocol === 'https:';
export const activityApiUrl = (process.env.EXPO_PUBLIC_ACTIVITY_API_URL && !hosted
  ? process.env.EXPO_PUBLIC_ACTIVITY_API_URL
  : hosted ? serviceUrl(undefined, 8000) : Platform.OS === 'web' && __DEV__ ? 'http://127.0.0.1:8000' : '').replace(/\/$/, '');
