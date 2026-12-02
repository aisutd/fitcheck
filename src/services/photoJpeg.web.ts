type Picked = { uri: string; width?: number; height?: number; mimeType?: string | null; fileName?: string | null };
const LONGEST_SIDE = 1600;

// Safari can hand over HEIC files and 24-48 megapixel photos. Services need JPEG, and very large
// canvases come out blank on iPhones, so draw a smaller copy right away. Safari applies the rotation.
export async function photoToJpeg<T extends Picked>(photo: T): Promise<T> {
  const image = new window.Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('This photo could not be opened. Please choose another one.'));
    image.src = photo.uri;
  });
  const { naturalWidth, naturalHeight } = image;
  if (!naturalWidth || !naturalHeight) throw new Error('This photo is empty. Please choose another one.');
  const scale = Math.min(1, LONGEST_SIDE / Math.max(naturalWidth, naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This photo could not be prepared.');
  context.fillStyle = '#FFFFFF';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) throw new Error('This photo could not be prepared.');
  return { ...photo, uri: URL.createObjectURL(blob), width: canvas.width, height: canvas.height, mimeType: 'image/jpeg', fileName: 'photo.jpg' };
}
