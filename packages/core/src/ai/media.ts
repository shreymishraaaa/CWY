/**
 * Content types for the multimodal surfaces.
 *
 * `UPLOAD_CONTENT_TYPES` is the single allowlist: the presign endpoints validate
 * against it and derive the extension they bake into the S3 key. This module
 * inverts that same table rather than restating it, so an added format cannot be
 * accepted at upload and then rejected at grading time.
 */

import { UPLOAD_CONTENT_TYPES } from '@cwy/config/contracts';

/**
 * Extension → content type, inverted from the allowlist.
 *
 * `.jpeg` is the one alias: the key builder only ever writes `.jpg`, but a key
 * minted before that rule, or by hand, can still carry the long form.
 */
const MIME_BY_EXTENSION: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(UPLOAD_CONTENT_TYPES).map(([mimeType, ext]) => [ext, mimeType]),
  ),
  jpeg: 'image/jpeg',
};

/** Null for an unknown or extensionless key — the caller routes it to review. */
export function mimeForKey(s3Key: string): string | null {
  const ext = s3Key.toLowerCase().split('.').pop();
  return (ext && MIME_BY_EXTENSION[ext]) ?? null;
}
