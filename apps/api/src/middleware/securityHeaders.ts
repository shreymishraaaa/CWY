import type { NextFunction, Request, Response } from 'express';

/**
 * Baseline HTTP security headers.
 *
 * A dependency-free subset of what `helmet()` sets, chosen deliberately: a JSON
 * API needs a handful of headers, not a middleware stack. No CSP — this process
 * serves no HTML.
 *
 * In the old deployment nginx and CloudFront supplied these; the API is now
 * reachable directly in development, so it sets its own.
 */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // The API is never meant to be framed.
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  // Harmless over plain HTTP; enforced once served over TLS.
  res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  next();
}
