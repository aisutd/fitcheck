import { Platform } from 'react-native';
import { serviceUrl } from '../../services/serviceUrl';
const API = serviceUrl(process.env.EXPO_PUBLIC_TRYON_API_URL, 8001);
export async function generateTryOn(person, garment, signal, onAhead) {
  const data = new FormData();
  data.append('description', garment?.garmentDescription?.trim() || 'a clothing item');
  data.append('category', garment?.garmentCategory || 'unknown');
  for (const [name, photo] of [['person', person], ['garment', garment]]) {
    if (!photo?.uri) throw new Error('Choose both a person and a garment photo.');
    if (Platform.OS === 'web') {
      const response = await fetch(photo.uri, { signal });
      if (!response.ok) throw new Error('The selected photo could not be read.');
      data.append(name, await response.blob(), photo.fileName || `${name}.jpg`);
    } else data.append(name, { uri: photo.uri, name: photo.fileName || `${name}.jpg`, type: photo.mimeType || 'image/jpeg' });
  }
  const sent = await send('POST', `${API}/tryon`, data, signal);
  return typeof sent === 'string' ? sent : waitInLine(sent.job, signal, onAhead, sent.ahead);
}

// Online, the server answers 202 with a place in line instead of holding one long connection.
async function waitInLine(job, signal, onAhead, first) {
  onAhead?.(first);
  for (let misses = 0; ;) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    if (signal?.aborted) throw new Error('Try on was canceled.');
    try {
      const result = await send('GET', `${API}/tryon/${job}`, null, signal);
      misses = 0;
      if (typeof result === 'string') return result;
      onAhead?.(result.ahead);
    } catch (error) {
      // A phone can drop its connection for a moment while waiting.
      if (!error.network || ++misses > 8) throw error;
    }
  }
}

function send(method, url, data, signal) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const cleanup = () => signal?.removeEventListener('abort', abort);
    request.open(method, url); request.timeout = 610000; request.responseType = 'blob';
    request.onload = () => {
      cleanup();
      const blob = request.response;
      const reader = new FileReader();
      if (request.status < 200 || request.status >= 300) {
        reader.onload = () => {
          let message = `Try on didn’t work (status ${request.status}).`;
          try { message = JSON.parse(String(reader.result)).detail || message; } catch { /* Use status if server returns non-JSON. */ }
          reject(new Error(message));
        };
        reader.onerror = () => reject(new Error('Try on didn’t work. Please try again.'));
        reader.readAsText(blob); return;
      }
      if (request.status === 202) {
        reader.onload = () => { try { resolve(JSON.parse(String(reader.result))); } catch { reject(new Error('Try on didn’t work. Please try again.')); } };
        reader.onerror = () => reject(new Error('Try on didn’t work. Please try again.'));
        reader.readAsText(blob); return;
      }
      if (!blob?.type?.startsWith('image/')) { reject(new Error('Try on didn’t return a picture. Please try again.')); return; }
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('The generated image could not be read.'));
      reader.readAsDataURL(blob);
    };
    request.onerror = () => { cleanup(); reject(Object.assign(new Error('Cannot reach the try-on service.'), { network: true })); };
    request.ontimeout = () => { cleanup(); reject(new Error('Try on took too long. Please try again.')); };
    request.onabort = () => { cleanup(); reject(new Error('Try on was canceled.')); };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { cleanup(); reject(new Error('Try on was canceled.')); return; }
    request.send(data);
  });
}
