import { UPLOAD_CONTENT_TYPES } from '@cwy/config/contracts';

const MIME_BY_EXTENSION: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(UPLOAD_CONTENT_TYPES).map(([mimeType, ext]) => [ext, mimeType]),
  ),
  jpeg: 'image/jpeg',
};

export function mimeForKey(s3Key: string): string | null {
  const ext = s3Key.toLowerCase().split('.').pop();
  return (ext && MIME_BY_EXTENSION[ext]) ?? null;
}
