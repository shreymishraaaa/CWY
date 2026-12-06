import { useQuery } from '@tanstack/react-query';
import {
  MAX_QUESTION_IMAGE_BYTES,
  QUESTION_IMAGE_CONTENT_TYPES,
  type QuestionImageItem,
} from '@cwy/config/contracts';
import { apiPost, uploadToS3 } from '@/lib/api';

export interface PictureEndpoints {
  presign: string;
  urls: string;
}

export const TEACHER_PICTURES: PictureEndpoints = {
  presign: '/uploads/question-image-presign',
  urls: '/uploads/question-image-urls',
};

export const PLATFORM_PICTURES: PictureEndpoints = {
  presign: '/platform/papers/image-presign',
  urls: '/platform/papers/image-urls',
};

export const PICTURE_ACCEPT = QUESTION_IMAGE_CONTENT_TYPES.join(',');

export type Box = [number, number, number, number];
export type Turn = 0 | 90 | 180 | 270;
export const WHOLE: Box = [0, 0, 1000, 1000];

const MAX_SIDE = 2000;

export function pictureKeys(images: readonly QuestionImageItem[] | null | undefined): string[] {
  return [
    ...new Set(
      (images ?? []).flatMap((image) => [image.key, ...(image.source ? [image.source.key] : [])]),
    ),
  ].sort();
}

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

export interface PreparedPicture {
  blob: Blob;
  contentType: (typeof QUESTION_IMAGE_CONTENT_TYPES)[number];
  width: number;
  height: number;
}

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
  let blob = await toBlob(out, 'image/png');
  let contentType: PreparedPicture['contentType'] = 'image/png';
  if (blob.size > MAX_QUESTION_IMAGE_BYTES / 2) {
    blob = await toBlob(out, 'image/jpeg', 0.88);
    contentType = 'image/jpeg';
  }
  return { blob, contentType, width: out.width, height: out.height };
}

export async function cutPicture(url: string, box: Box, turn: Turn): Promise<PreparedPicture> {
  const bitmap = await loadBitmap(url);
  try {
    return await cutOf(turned(bitmap, turn), box);
  } finally {
    bitmap.close();
  }
}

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
