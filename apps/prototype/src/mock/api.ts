import type { ApiEnvelope } from '@cwy/config/contracts';
import { isFirstParty, supportSchoolSlug, tenant } from '@/lib/tenant';
import { rememberUpload, resolve, setSupportSlugReader, setUrlWorkspace } from '~/mock/handlers';

setUrlWorkspace(isFirstParty ? null : tenant.slug);
setSupportSlugReader(supportSchoolSlug);

const LATENCY_MS = 140;

function delay<T>(value: T): Promise<T> {
  return new Promise((res) => window.setTimeout(() => res(value), LATENCY_MS));
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function call<T>(method: Method, url: string, body?: unknown): Promise<T> {
  const match = resolve(method, url);
  if (!match) {
    console.warn(`[prototype] no mock for ${method} ${url}`);
    throw new Error(`This screen needs an endpoint the prototype does not mock yet (${url}).`);
  }
  match.ctx.body = (body ?? {}) as Record<string, unknown>;
  return delay(match.handler(match.ctx) as T);
}

export function unwrap<T>(envelope: ApiEnvelope<T>): T {
  if (!envelope.success || envelope.data === undefined) {
    throw new Error(envelope.error ?? 'Request failed');
  }
  return envelope.data;
}

export const apiGet = <T>(url: string): Promise<T> => call<T>('GET', url);
export const apiPost = <T>(url: string, body?: unknown): Promise<T> => call<T>('POST', url, body);
export const apiPut = <T>(url: string, body?: unknown): Promise<T> => call<T>('PUT', url, body);
export const apiPatch = <T>(url: string, body?: unknown): Promise<T> => call<T>('PATCH', url, body);
export const apiDelete = <T>(url: string): Promise<T> => call<T>('DELETE', url);

export function apiErrorMessage(err: unknown): string {
  return err instanceof Error && err.message
    ? err.message
    : 'Something went wrong. Please try again.';
}

export const api = {
  get: async <T>(url: string) => ({ data: (await call('GET', url)) as T }),
  post: async <T>(url: string, body?: unknown) => ({
    data: envelope(await call('POST', url, body)) as T,
  }),
  put: async <T>(url: string, body?: unknown) => ({
    data: envelope(await call('PUT', url, body)) as T,
  }),
  patch: async <T>(url: string, body?: unknown) => ({
    data: envelope(await call('PATCH', url, body)) as T,
  }),
  delete: async <T>(url: string) => ({ data: envelope(await call('DELETE', url)) as T }),
};

function envelope(data: unknown): unknown {
  return { success: true, data };
}

export async function uploadToS3(
  uploadUrl: string,
  blob: Blob,
  contentType: string,
  onProgress?: (percent: number) => void,
): Promise<void> {
  for (const percent of [10, 40, 75, 100]) {
    onProgress?.(percent);
    await delay(null);
  }
  await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: blob });
  rememberUpload(uploadUrl, blob);
}
