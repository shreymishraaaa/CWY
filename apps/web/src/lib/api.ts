/**
 * Axios instance.
 *
 * `withCredentials` is the whole story: the session travels as an HTTP-only
 * cookie, so requests must carry it and CORS must allow credentials.
 *
 * Gone from the old version: the Bearer-token request interceptor and the
 * 401 → refresh → retry response interceptor. There is no access token to attach
 * and none to refresh. A 401 now means the session has genuinely expired, so the
 * only sensible response is to send the user to sign in.
 */
import axios from 'axios';
import type { ApiEnvelope } from '@cwy/config/contracts';
import { apiOrigin } from '@/lib/apiOrigin';

export const api = axios.create({
  baseURL: `${apiOrigin}/api/v1`,
  timeout: 20_000,
  withCredentials: true,
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    const status = error.response?.status;
    // Never redirect away from the auth screens themselves, or a failed sign-in
    // attempt would bounce the user mid-typing.
    const onAuthScreen = ['/login', '/signup', '/', '/verify-email'].includes(
      window.location.pathname,
    );
    if (status === 401 && !onAuthScreen) {
      window.location.assign('/login');
    }
    return Promise.reject(error);
  },
);

/** Unwrap the `{ success, data, error }` envelope, throwing on failure. */
export function unwrap<T>(envelope: ApiEnvelope<T>): T {
  if (!envelope.success || envelope.data === undefined) {
    throw new Error(envelope.error ?? 'Request failed');
  }
  return envelope.data;
}

export async function apiGet<T>(url: string): Promise<T> {
  const { data } = await api.get<ApiEnvelope<T>>(url);
  return unwrap(data);
}

export async function apiPost<T>(url: string, body?: unknown): Promise<T> {
  const { data } = await api.post<ApiEnvelope<T>>(url, body);
  return unwrap(data);
}

export async function apiPut<T>(url: string, body?: unknown): Promise<T> {
  const { data } = await api.put<ApiEnvelope<T>>(url, body);
  return unwrap(data);
}

export async function apiPatch<T>(url: string, body?: unknown): Promise<T> {
  const { data } = await api.patch<ApiEnvelope<T>>(url, body);
  return unwrap(data);
}

/**
 * Upload a file straight to S3 with a presigned PUT URL.
 *
 * Not an API call at all — that is the point. `baseURL` is cleared and the body
 * is passed through untransformed so axios does not JSON-encode the blob. Every
 * upload path in the app goes through here now, including the teacher's question
 * paper, which used to be multiparted through Express.
 */
export async function uploadToS3(
  uploadUrl: string,
  blob: Blob,
  contentType: string,
  onProgress?: (percent: number) => void,
): Promise<void> {
  await axios.put(uploadUrl, blob, {
    baseURL: '',
    withCredentials: false,
    headers: { 'Content-Type': contentType },
    transformRequest: [(data) => data],
    timeout: 120_000,
    onUploadProgress: onProgress
      ? (event) => {
          if (event.total) onProgress(Math.round((event.loaded / event.total) * 100));
        }
      : undefined,
  });
}
