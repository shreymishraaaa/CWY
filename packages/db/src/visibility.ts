/**
 * Content a workspace may see: CWY's shared rows, or its own.
 *
 * Defined here, below every app and `@cwy/core`, because the API's content
 * routes and the exam's similar-question picker must agree on it exactly. A
 * second copy is how a school's question gets served to another school.
 */
export const visibleTo = (tenantId: string) => ({
  OR: [{ visibility: 'GLOBAL' as const }, { ownerTenantId: tenantId }],
});
