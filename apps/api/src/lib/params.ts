import type { Request } from 'express';

/**
 * Read a single path parameter as a string.
 *
 * Express 5 types `req.params` values as `string | string[]`, because its new
 * path syntax can bind a parameter more than once. No route in this API declares
 * a repeated parameter, so this narrows to the first value rather than
 * scattering casts across every handler.
 */
export function param(req: Request, name: string): string {
  const value = req.params[name];
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}
