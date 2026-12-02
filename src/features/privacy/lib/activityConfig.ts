import { Platform } from 'react-native';
import { behindGateway, serviceUrl } from '../../../services/serviceUrl';

// The public site reaches the privacy backend through its gateway; local browsers use this computer.
// Other builds must set EXPO_PUBLIC_ACTIVITY_API_URL to a reachable backend.
// EXPO_PUBLIC_ACCOUNTS=off builds the app without the login screen (everything stays on the device, as before accounts).
export const accountsOn = process.env.EXPO_PUBLIC_ACCOUNTS !== 'off';
const hosted = behindGateway;
export const activityApiUrl = (process.env.EXPO_PUBLIC_ACTIVITY_API_URL && !hosted
  ? process.env.EXPO_PUBLIC_ACTIVITY_API_URL
  : hosted ? serviceUrl(undefined, 8000) : Platform.OS === 'web' && __DEV__ ? 'http://127.0.0.1:8000' : '').replace(/\/$/, '');
