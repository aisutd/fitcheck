type Picked = { uri: string; width?: number; height?: number; mimeType?: string | null; fileName?: string | null };

// Native pickers already return JPEG or PNG at reduced quality.
export async function photoToJpeg<T extends Picked>(photo: T): Promise<T> {
  return photo;
}
