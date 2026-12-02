import { serviceUrl } from '../../services/serviceUrl';
export const PHOTO_SERVICE_URL = serviceUrl(process.env.EXPO_PUBLIC_PHOTO_SERVICE_URL, 5050);
