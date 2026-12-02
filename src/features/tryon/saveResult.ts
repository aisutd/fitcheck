import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

export async function saveResult(dataUri: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Saving is not available on this device.');
  if (!FileSystem.cacheDirectory) throw new Error('Temporary storage is unavailable.');
  const uri = `${FileSystem.cacheDirectory}fitcheck-try-on.png`;
  await FileSystem.writeAsStringAsync(uri, dataUri.slice(dataUri.indexOf(',') + 1), { encoding: FileSystem.EncodingType.Base64 });
  await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Save your try-on', UTI: 'public.png' });
}
