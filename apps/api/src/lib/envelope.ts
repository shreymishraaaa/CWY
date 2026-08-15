import type { Response } from 'express';

/**
 * The response envelope every endpoint uses: `{ success, data? , error? }`.
 *
 * Preserved byte-for-byte from the pre-migration API so the web client's
 * `unwrap()` needs no change.
 */
export interface Envelope<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

export function ok<T>(res: Response, data: T, status = 200): Response {
  return res.status(status).json({ success: true, data } satisfies Envelope<T>);
}

export function fail(res: Response, status: number, error: string): Response {
  return res.status(status).json({ success: false, error } satisfies Envelope);
}
