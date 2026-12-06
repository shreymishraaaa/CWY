import type { NextFunction, Request, Response } from 'express';
import { consumeRateLimit } from '@cwy/utilities';
import { fail } from '../lib/envelope';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  label: string;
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
      fail(res, 429, 'You’re going a little fast. Wait a moment and try again.');
      return;
    }
    next();
  };
}
