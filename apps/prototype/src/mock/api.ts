/**
 * Shadows `apps/web/src/lib/api.ts`.
 *
 * Identical exports, no network. Every request is answered from the mock route
 * table after a short delay — the delay is not decoration: without it every
 * loading skeleton, disabled button and optimistic update in the product would
 * be dead code no one could see in a demo.
 */
import type { ApiEnvelope } from '@cwy/config/contracts';
import { isFirstParty, supportSchoolSlug, tenant } from '@/lib/tenant';
import { rememberUpload, resolve, setSupportSlugReader, setUrlWorkspace } from '~/mock/handlers';

// The product sends the workspace as a header on every request; the mock's
// equivalent is telling the route table once, since a tab never changes it.
setUrlWorkspace(isFirstParty ? null : tenant.slug);
// And the school platform support is managing, which the product attaches to
// `/tenant-admin` calls — read per call, because Manage changes it in-tab.
setSupportSlugReader(supportSchoolSlug);

/** Enough to see a spinner, not enough to feel slow. */
const LATENCY_MS = 140;

function delay<T>(value: T): Promise<T> {
  return new Promise((res) => window.setTimeout(() => res(value), LATENCY_MS));
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function call<T>(method: Method, url: string, body?: unknown): Promise<T> {
  const match = resolve(method, url);
  if (!match) {
    // Loud on purpose: an unmocked endpoint should look like a gap in the
    // prototype, not like a screen that renders empty by design.
    console.warn(`[prototype] no mock for ${method} ${url}`);
    throw new Error(`This screen needs an endpoint the prototype does not mock yet (${url}).`);
  }
  match.ctx.body = (body ?? {}) as Record<string, unknown>;
  return delay(match.handler(match.ctx) as T);
}

/** Unwrap the `{ success, data, error }` envelope, throwing on failure. */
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

/** The product's error-to-sentence helper. The mock throws plain Errors, so it is the message. */
export function apiErrorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Something went wrong. Please try again.';
}

/**
 * The axios instance, reduced to the two things anything still uses directly:
 * `api.post` in ScanUpload (which reads the raw envelope) and the verbs above.
 */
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

/** Raw callers read the envelope themselves, so hand them a real one. */
function envelope(data: unknown): unknown {
  return { success: true, data };
}

/**
 * "Upload" a file.
 *
 * The dev server answers `/__prototype-upload/*` with a 200, so the PUT really
 * happens and the progress bar really moves — it just goes nowhere.
 */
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
  // The sink keeps nothing; the route table keeps the bytes for this load, so
  // an uploaded class book opens as itself rather than a placeholder.
  rememberUpload(uploadUrl, blob);
}
