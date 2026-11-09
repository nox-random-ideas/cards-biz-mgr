import { api } from './api';

/** Shrinks a phone photo (often 4000px+) to a sharp but small JPEG before upload. */
export async function shrinkImage(file: File, maxSide = 1600, quality = 0.85): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Please choose a photo.');
  let bitmap: ImageBitmap | HTMLImageElement;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  } catch {
    bitmap = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Couldn't open that photo. Try a JPG or PNG."));
      img.src = URL.createObjectURL(file);
    });
  }
  const w = 'naturalWidth' in bitmap ? bitmap.naturalWidth : bitmap.width;
  const h = 'naturalHeight' in bitmap ? bitmap.naturalHeight : bitmap.height;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error("Your browser can't process photos.");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

export async function uploadPhoto(file: File): Promise<string> {
  return (await uploadPhotoWithData(file)).url;
}

/** Uploads a photo and also returns the shrunk image (so a person's own AI can read it without downloading it again). */
export async function uploadPhotoWithData(file: File): Promise<{ url: string; data: string }> {
  const data = await shrinkImage(file);
  const r = await api.post<{ url: string }>('/api/photos', { data });
  return { url: r.url, data };
}
