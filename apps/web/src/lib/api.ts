import axios from 'axios';
import {
  HANDWRITING_REQUEST_TIMEOUT_MS,
  MARKING_SCHEME_REQUEST_TIMEOUT_MS,
  TENANT_HINT_HEADER,
  TUTOR_REQUEST_TIMEOUT_MS,
  type ApiEnvelope,
} from '@cwy/config/contracts';
import { apiOrigin } from '@/lib/apiOrigin';
import { errorText, FALLBACK_ERROR_TEXT } from '@/lib/httpErrors';
import { LOGIN_PATH, supportSchoolSlug, surfaceForPath, tenant, tenantPath } from '@/lib/tenant';

export const api = axios.create({
  baseURL: `${apiOrigin}/api/v1`,
  timeout: 20_000,
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  if (config.url?.startsWith('/tutor/')) config.timeout = TUTOR_REQUEST_TIMEOUT_MS;
  if (config.url === '/platform/handwriting/read') config.timeout = HANDWRITING_REQUEST_TIMEOUT_MS;
  if (config.url?.endsWith('/marking-schemes')) config.timeout = MARKING_SCHEME_REQUEST_TIMEOUT_MS;
  const support = config.url?.startsWith('/tenant-admin') ? supportSchoolSlug() : null;
  const slug = tenant.slug ?? support;
  if (slug) {
    config.headers.set(TENANT_HINT_HEADER, slug);
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    const status = error.response?.status;
    const withinTenant =
      tenant.basename === '/'
        ? window.location.pathname
        : window.location.pathname.slice(tenant.basename.length) || '/';
    const onAuthScreen = ['/login', '/staff', '/signup', '/', '/verify-email'].includes(
      withinTenant,
    );
    if (status === 401 && !onAuthScreen) {
      window.location.assign(tenantPath(LOGIN_PATH[surfaceForPath(withinTenant)]));
    }
    if (axios.isAxiosError(error) && error.code !== 'ERR_CANCELED') {
      error.message = errorText(error);
    }
    return Promise.reject(error);
  },
);

export function unwrap<T>(envelope: ApiEnvelope<T>): T {
  if (!envelope.success || envelope.data === undefined) {
    throw new Error(envelope.error ?? FALLBACK_ERROR_TEXT);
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

export async function apiDelete<T>(url: string): Promise<T> {
  const { data } = await api.delete<ApiEnvelope<T>>(url);
  return unwrap(data);
}

export function apiErrorMessage(err: unknown): string {
  return errorText(err);
}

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
