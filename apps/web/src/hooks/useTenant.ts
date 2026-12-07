import { useQuery } from '@tanstack/react-query';
import type { TenantPublicDTO } from '@cwy/config/contracts';
import { apiGet } from '@/lib/api';
import { tenant } from '@/lib/tenant';

export function useTenantInfo() {
  return useQuery<TenantPublicDTO | null>({
    queryKey: ['tenant', tenant.slug],
    enabled: Boolean(tenant.slug),
    queryFn: () => apiGet<TenantPublicDTO>(`/tenant?slug=${encodeURIComponent(tenant.slug!)}`),
    staleTime: 5 * 60_000,
    retry: false,
  });
}
