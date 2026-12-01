// Photo file -> RGBA pixels, plus small canvas helpers. Browser-only.

const MAX_SIDE = 4096; // keeps 48 MP photos under Safari's canvas limit

export async function loadPhoto(file) {
  const bitmap = await createImageBitmap(file); // applies EXIF rotation
  const s = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * s), Math.round(bitmap.height * s));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function toCanvas(img) {
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  cv.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return cv;
}

export async function toJpeg(img, quality = 0.82) {
  const cv = new OffscreenCanvas(img.width, img.height);
  cv.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return cv.convertToBlob({ type: 'image/jpeg', quality });
}

export function nextFrame() {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}
