import * as FileSystem from 'expo-file-system/legacy';

// A finished try-on picture becomes the "you" photo for the next piece of an outfit.
export async function resultAsPhoto(dataUri: string): Promise<string> {
  if (!FileSystem.cacheDirectory) throw new Error('Temporary storage is unavailable.');
  const uri = `${FileSystem.cacheDirectory}fitcheck-try-on-step.png`;
  await FileSystem.writeAsStringAsync(uri, dataUri.slice(dataUri.indexOf(',') + 1), { encoding: FileSystem.EncodingType.Base64 });
  return uri;
}
