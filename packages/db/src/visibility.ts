export const visibleTo = (tenantId: string) => ({
  OR: [{ visibility: 'GLOBAL' as const }, { ownerTenantId: tenantId }],
});
