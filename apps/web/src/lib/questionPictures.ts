// Question pictures in the editor: where to upload them, how to show them, and
// how a crop is cut. The API chooses every key and signs every URL; a row
// stores keys only, so the URLs here are fetched per editor and never saved.
import { useQuery } from '@tanstack/react-query';
import {
  MAX_QUESTION_IMAGE_BYTES,
  QUESTION_IMAGE_CONTENT_TYPES,
  type QuestionImageItem,
} from '@cwy/config/contracts';
import { apiPost, uploadToS3 } from '@/lib/api';

/** Where one editor uploads pictures and asks for their URLs. */
export interface PictureEndpoints {
  presign: string;
  urls: string;
}

/** A teacher's paper and the Author page: the workspace's own pictures. */
export const TEACHER_PICTURES: PictureEndpoints = {
  presign: '/uploads/question-image-presign',
  urls: '/uploads/question-image-urls',
};

/** CWY's past papers, in the platform console. */
export const PLATFORM_PICTURES: PictureEndpoints = {
  presign: '/platform/papers/image-presign',
  urls: '/platform/papers/image-urls',
};

/** The file picker's filter: the types a question picture may be. */
export const PICTURE_ACCEPT = QUESTION_IMAGE_CONTENT_TYPES.join(',');

/** A box on a picture: [ymin, xmin, ymax, xmax], each 0–1000 of it. */
export type Box = [number, number, number, number];
export type Turn = 0 | 90 | 180 | 270;
export const WHOLE: Box = [0, 0, 1000, 1000];

/** The longest side a picture is stored at — sharp on a projector, small on a phone. */
const MAX_SIDE = 2000;

/** Every key a set of pictures names: each picture and what it was cut from. */
export function pictureKeys(images: readonly QuestionImageItem[] | null | undefined): string[] {
  return [
    ...new Set(
      (images ?? []).flatMap((image) => [image.key, ...(image.source ? [image.source.key] : [])]),
    ),
  ].sort();
}

/** Signed URLs for a row's pictures, by key. Kept well inside their four-hour life. */
export function usePictureUrls(endpoints: PictureEndpoints | undefined, keys: readonly string[]) {
  return useQuery({
    queryKey: ['question-picture-urls', endpoints?.urls ?? null, keys],
    queryFn: async () =>
      (await apiPost<{ urls: Record<string, string> }>(endpoints!.urls, { keys })).urls,
    enabled: Boolean(endpoints) && keys.length > 0,
    staleTime: 60 * 60_000,
    gcTime: 2 * 60 * 60_000,
  });
}

/**
 * A picture's pixels, from a signed URL. Not from the browser cache: an
 * `<img>` loaded without CORS leaves a cached copy the canvas may not read.
 */
async function loadBitmap(url: string): Promise<ImageBitmap> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error('That picture could not be loaded.');
  return createImageBitmap(await response.blob());
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/** The picture turned clockwise by `turn`, on a canvas of its own. */
export function turned(source: CanvasImageSource & { width: number; height: number }, turn: Turn) {
  const sideways = turn === 90 || turn === 270;
  const canvas = canvasOf(
    sideways ? source.height : source.width,
    sideways ? source.width : source.height,
  );
  const ctx = canvas.getContext('2d')!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

/** A box after a quarter turn of the picture under it, clockwise or not. */
export function turnBox([ymin, xmin, ymax, xmax]: Box, clockwise: boolean): Box {
  return clockwise
    ? [xmin, 1000 - ymax, xmax, 1000 - ymin]
    : [1000 - xmax, ymin, 1000 - xmin, ymax];
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('That picture could not be saved.'))),
      type,
      quality,
    ),
  );
}

/** A picture ready to upload: its bytes, type and size. */
export interface PreparedPicture {
  blob: Blob;
  contentType: (typeof QUESTION_IMAGE_CONTENT_TYPES)[number];
  width: number;
  height: number;
}

/** A cut of `canvas`, no longer than MAX_SIDE on its longest side, as a PNG. */
async function cutOf(canvas: HTMLCanvasElement, box: Box): Promise<PreparedPicture> {
  const [ymin, xmin, ymax, xmax] = box;
  const sx = (xmin / 1000) * canvas.width;
  const sy = (ymin / 1000) * canvas.height;
  const sw = Math.max(1, ((xmax - xmin) / 1000) * canvas.width);
  const sh = Math.max(1, ((ymax - ymin) / 1000) * canvas.height);
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const out = canvasOf(sw * scale, sh * scale);
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
  // A diagram is lines on white, which PNG keeps sharp; a photo is smaller as JPEG.
  let blob = await toBlob(out, 'image/png');
  let contentType: PreparedPicture['contentType'] = 'image/png';
  if (blob.size > MAX_QUESTION_IMAGE_BYTES / 2) {
    blob = await toBlob(out, 'image/jpeg', 0.88);
    contentType = 'image/jpeg';
  }
  return { blob, contentType, width: out.width, height: out.height };
}

/** Cut `box` out of the picture at `url`, turned by `turn` first. */
export async function cutPicture(url: string, box: Box, turn: Turn): Promise<PreparedPicture> {
  const bitmap = await loadBitmap(url);
  try {
    return await cutOf(turned(bitmap, turn), box);
  } finally {
    bitmap.close();
  }
}

/**
 * A file a teacher chose, ready to upload: as it is when it is a picture type
 * under the size limit and not huge, otherwise redrawn smaller as JPEG — a
 * phone photo of a figure is often 8 MB and 4000 px wide.
 */
export async function preparePicture(file: File): Promise<PreparedPicture> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('That file is not a picture this editor can read. Use a PNG, JPEG or WEBP.');
  });
  try {
    const known = (QUESTION_IMAGE_CONTENT_TYPES as readonly string[]).includes(file.type);
    if (
      known &&
      file.size <= MAX_QUESTION_IMAGE_BYTES &&
      Math.max(bitmap.width, bitmap.height) <= MAX_SIDE
    ) {
      return {
        blob: file,
        contentType: file.type as PreparedPicture['contentType'],
        width: bitmap.width,
        height: bitmap.height,
      };
    }
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = canvasOf(bitmap.width * scale, bitmap.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await toBlob(canvas, 'image/jpeg', 0.88);
    if (blob.size > MAX_QUESTION_IMAGE_BYTES) {
      throw new Error('That picture is too large even when made smaller. Try a smaller one.');
    }
    return { blob, contentType: 'image/jpeg', width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}

/** Upload a prepared picture; the key the API chose for it. */
export async function uploadPicture(
  endpoints: PictureEndpoints,
  picture: PreparedPicture,
): Promise<string> {
  const { uploadUrl, s3Key } = await apiPost<{ uploadUrl: string; s3Key: string }>(
    endpoints.presign,
    { contentType: picture.contentType, sizeBytes: picture.blob.size },
  );
  await uploadToS3(uploadUrl, picture.blob, picture.contentType);
  return s3Key;
}
