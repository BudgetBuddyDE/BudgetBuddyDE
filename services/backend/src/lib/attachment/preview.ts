/** Return a smaller WebP preview when the uploaded image can be converted. */
export async function createPreview(source: Buffer, maxInputPixels: number) {
  const {default: sharp} = await import('sharp');
  const image = sharp(source, {limitInputPixels: maxInputPixels});
  const metadata = await image.metadata().catch(() => null);
  if (!metadata) return null;
  if ((metadata.pages ?? 1) > 1) return null;
  const preview = await image
    .rotate()
    .resize({
      width: 1600,
      height: 1600,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({quality: 80})
    .toBuffer()
    .catch(() => null);
  return preview && preview.length < source.length ? preview : null;
}
