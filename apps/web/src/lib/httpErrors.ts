export const HTTP_STATUS_TEXT: Readonly<Record<number, string>> = {
  400: 'Something in the request wasn’t right. Check what you entered and try again.',
  401: 'Your session has ended. Please sign in again.',
  403: 'You don’t have permission to do this.',
  404: 'Page or item not found. It may have been moved or removed.',
  405: 'That action isn’t allowed here.',
  408: 'The request took too long. Please try again.',
  409: 'This clashes with a change already made. Refresh the page and try again.',
  413: 'That file is too large.',
  415: 'That file type isn’t supported.',
  422: 'Some details aren’t valid. Check them and try again.',
  429: 'Too many requests just now. Wait a moment and try again.',
  500: 'Something went wrong on our side. Please try again in a moment.',
  502: 'The server can’t be reached just now. Please try again in a moment.',
  503: 'This service is temporarily unavailable. Please try again shortly.',
  504: 'The server took too long to respond. Please try again.',
};

export const NETWORK_ERROR_TEXT =
  'Can’t reach the server. Check your internet connection and try again.';
export const TIMEOUT_ERROR_TEXT = 'The request took too long. Please try again.';
export const FALLBACK_ERROR_TEXT = 'Something went wrong. Please try again.';

const STATUS_NAMES = new Set([
  'bad request',
  'unauthorized',
  'unauthorised',
  'forbidden',
  'not permitted',
  'not found',
  'conflict',
  'invalid request',
  'too many requests',
  'internal server error',
  'service unavailable',
  'request failed',
  'network error',
]);

function isStatusName(message: string): boolean {
  const plain = message.trim().replace(/\.$/, '').toLowerCase();
  return STATUS_NAMES.has(plain) || /^request failed with status code \d+$/.test(plain);
}

export function statusText(status: number): string {
  return (
    HTTP_STATUS_TEXT[status] ?? HTTP_STATUS_TEXT[status >= 500 ? 500 : 400] ?? FALLBACK_ERROR_TEXT
  );
}

export function httpErrorText(status: number, message?: string | null): string {
  const said = message?.trim();
  return `Error ${status}: ${said && !isStatusName(said) ? said : statusText(status)}`;
}

interface ErrorShape {
  isAxiosError?: boolean;
  code?: string;
  message?: string;
  response?: { status?: number; data?: unknown };
}

export function errorText(err: unknown): string {
  if (typeof err !== 'object' || err === null) return FALLBACK_ERROR_TEXT;
  const e = err as ErrorShape;
  if (e.isAxiosError) {
    const status = e.response?.status;
    if (status) {
      const said = (e.response?.data as { error?: unknown } | null | undefined)?.error;
      return httpErrorText(status, typeof said === 'string' ? said : null);
    }
    if (e.code === 'ECONNABORTED' || e.code === 'ETIMEDOUT') return TIMEOUT_ERROR_TEXT;
    return NETWORK_ERROR_TEXT;
  }
  const message = e.message?.trim();
  return message && !isStatusName(message) ? message : FALLBACK_ERROR_TEXT;
}
