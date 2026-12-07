import { createAuthClient } from 'better-auth/react';
import { apiOrigin } from '@/lib/apiOrigin';

export const authClient = createAuthClient({
  baseURL: apiOrigin,
  basePath: '/api/auth',
});
