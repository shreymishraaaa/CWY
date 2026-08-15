import type { NextFunction, Request, Response } from 'express';
import { consumeRateLimit } from '@cwy/utilities';
import { fail } from '../lib/envelope';

/**
 * Fixed-window rate limiting, backed by Redis so a limit holds across all API
 * instances. The implementation lives in `@cwy/utilities`; this is the Express
 * adapter.
 *
 * Fails OPEN when Redis is unreachable — serving traffic beats rate-limiting it.
 */
export interface RateLimitOptions {
  windowMs: number;
  max: number;
  /** Short label used in the 429 message and the Redis key, e.g. "auth-login". */
  label: string;
  /** Bucket by client IP (default) or by authenticated user, falling back to IP. */
  keyBy?: 'ip' | 'user';
}

export function rateLimit({ windowMs, max, label, keyBy = 'ip' }: RateLimitOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const bucket = keyBy === 'user' && req.user?.id ? `u:${req.user.id}` : ip;

    const verdict = await consumeRateLimit({ scope: label, bucket, windowMs, max });

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - verdict.count)));
    res.setHeader('RateLimit-Reset', String(verdict.resetSeconds));

    if (!verdict.allowed) {
      res.setHeader('Retry-After', String(verdict.resetSeconds));
      fail(res, 429, `Too many requests (${label}). Please slow down and retry shortly.`);
      return;
    }
    next();
  };
}
