/** Small cover pictures for the library list. */

/** Three times the library's 30 × 42 cover, so it stays sharp on dense screens. */
const THUMBNAIL = { width: 90, height: 126 };

/**
 * Resolves with a small JPEG of `image` (a Blob) as a data URL, cropped to
 * the library's cover shape, or undefined if it cannot be drawn.
 */
export async function coverThumbnail(image) {
  if (!image) return undefined;
  const url = URL.createObjectURL(image);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    if (!picture.naturalWidth || !picture.naturalHeight) return undefined;

    const canvas = document.createElement('canvas');
    canvas.width = THUMBNAIL.width;
    canvas.height = THUMBNAIL.height;
    // Fill the frame and crop the overflow, like object-fit: cover.
    const scale = Math.max(canvas.width / picture.naturalWidth, canvas.height / picture.naturalHeight);
    const width = picture.naturalWidth * scale;
    const height = picture.naturalHeight * scale;
    canvas.getContext('2d').drawImage(picture, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}
