import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter } from 'axios';
import { TUTOR_REQUEST_TIMEOUT_MS } from '@cwy/config/contracts';

vi.mock('@/lib/apiOrigin', () => ({ apiOrigin: 'http://localhost:4000' }));
vi.mock('@/lib/tenant', () => ({
  tenant: { slug: null, basename: '/' },
  supportSchoolSlug: () => null,
}));

import { api, apiPost } from './api';

const originalAdapter = api.defaults.adapter;
afterEach(() => {
  api.defaults.adapter = originalAdapter;
});

describe('API request timeouts', () => {
  it.each(['/tutor/topic', '/tutor/session'])(
    'allows %s to complete the server retry budget',
    async (path) => {
      const adapter = vi.fn<AxiosAdapter>(async (config) => ({
        config,
        status: 200,
        statusText: 'OK',
        headers: {},
        data: { success: true, data: { tutorMessage: 'What have you tried?' } },
      }));
      api.defaults.adapter = adapter;
      const result = await apiPost(path, {});
      expect(adapter.mock.calls[0]?.[0].timeout).toBe(TUTOR_REQUEST_TIMEOUT_MS);
      expect(result).toEqual({ tutorMessage: 'What have you tried?' });
    },
  );

  it('keeps the standard timeout for other requests', async () => {
    const adapter = vi.fn<AxiosAdapter>(async (config) => ({
      config,
      status: 200,
      statusText: 'OK',
      headers: {},
      data: { success: true, data: {} },
    }));
    api.defaults.adapter = adapter;
    await apiPost('/practice', {});
    expect(adapter.mock.calls[0]?.[0].timeout).toBe(20_000);
  });
});
