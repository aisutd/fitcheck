// Browsers can send a data: picture straight back to the try-on service.
export async function resultAsPhoto(dataUri: string): Promise<string> {
  return dataUri;
}
