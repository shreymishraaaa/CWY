import type { RequestHandler } from 'express';

/**
 * Wrap an async route handler so a rejected promise reaches Express's error
 * pipeline instead of becoming an unhandled rejection.
 *
 * Express 5 forwards rejections from async handlers automatically, so this is
 * belt-and-braces — but it is applied consistently because the alternative is
 * remembering which handlers are safe.
 */
export function asyncHandler(fn: RequestHandler): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
