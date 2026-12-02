import { Platform } from 'react-native';
import { postMultipart } from '../../services/multipart';
import { serviceUrl } from '../../services/serviceUrl';

const API = serviceUrl(process.env.EXPO_PUBLIC_CUTOUT_API_URL, 5070);
export type Garment = { uri: string; color: string };

// Removes the background from a clothing photo. Returns null when no clean garment was found.
export async function cutOutGarment(uri: string): Promise<Garment | null> {
  const form = new FormData();
  if (Platform.OS === 'web') form.append('photo', await (await fetch(uri)).blob(), 'clothing.jpg');
  else form.append('photo', { uri, name: 'clothing.jpg', type: 'image/jpeg' } as unknown as Blob);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  try {
    const response = Platform.OS === 'web'
      ? await fetch(`${API}/cutout`, { method: 'POST', body: form, signal: controller.signal })
      : await postMultipart(`${API}/cutout`, form, controller.signal);
    if (!response.ok) throw new Error('The background could not be removed right now.');
    const result = await response.json() as { ok?: boolean; image?: string; color?: string };
    return result.ok && result.image ? { uri: `data:image/webp;base64,${result.image}`, color: result.color || '' } : null;
  } finally { clearTimeout(timeout); }
}
