import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AccountDTO, UserProfileDTO } from '@cwy/config/contracts';
import { apiGet } from '@/lib/api';
import { authClient } from '@/lib/authClient';
import { queryClient } from '@/lib/queryClient';
import { claimsFromAccount, type Claims } from '@/lib/auth';

export const ACCOUNT_KEY = ['me'] as const;
export const PROFILE_KEY = ['me', 'profile'] as const;

export function useSession() {
  return authClient.useSession();
}

export function useAccount(enabled: boolean) {
  return useQuery<AccountDTO>({
    queryKey: ACCOUNT_KEY,
    queryFn: () => apiGet<AccountDTO>('/me'),
    enabled,
    staleTime: 60_000,
    retry: 1,
  });
}

export function useMyProfile(enabled: boolean) {
  return useQuery<UserProfileDTO>({
    queryKey: PROFILE_KEY,
    queryFn: () => apiGet<UserProfileDTO>('/me/profile'),
    enabled,
    staleTime: 60_000,
    retry: 1,
  });
}

export function resetIdentityQueries(): void {
  queryClient.removeQueries({ queryKey: ACCOUNT_KEY });
  queryClient.removeQueries({ queryKey: PROFILE_KEY });
}

export function invalidateAccount(): void {
  void queryClient.invalidateQueries({ queryKey: ACCOUNT_KEY });
}

export function invalidateProfile(): void {
  void queryClient.invalidateQueries({ queryKey: PROFILE_KEY });
}

export function useClaims(): Claims | null {
  const { data: session } = useSession();
  const account = useAccount(Boolean(session?.user));
  return useMemo(() => claimsFromAccount(account.data ?? null), [account.data]);
}
