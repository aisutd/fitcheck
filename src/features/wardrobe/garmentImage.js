// The picture to show for a piece: the garment with its background removed, or the photo itself.
export function garmentUri(item) {
  return item?.cutoutUri || item?.photoUri || null;
}
