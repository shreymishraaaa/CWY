export * from './domain';
export * from './jobs';
export * from './api';
export * from './tenancy';
export * from './reports';
export * from './theory';
export * from './authoring';
export * from './platformPapers';

/**
 * Browser-safe constants, re-exported for `@cwy/config/contracts`.
 *
 * The web app must never import `@cwy/config` directly — the root entry reads
 * `env` and would pull secrets and Node built-ins into the bundle. These live in
 * `constants.ts`, which imports nothing, so re-exporting them here is safe and
 * keeps the client and server sharing one definition rather than the client
 * hard-coding its own copy of a header name or a slug.
 *
 * Deliberately only what the browser actually imports. The role and status
 * ARRAYS stay server-side: the browser wants the string-union TYPES they define
 * and the label maps, not the arrays themselves.
 */
// Curriculum addressing is entirely browser-safe (it imports only constants)
// and the client needs it to render a classroom code the same way the server
// derives one.
export * from '../curriculum';

export {
  LEVEL_CODE_RE,
  SEED_BOARDS,
  SEED_GRADES,
  gradeLabel,
  SIGNUP_POLICIES,
  PASSWORD_MIN_LENGTH,
  MEMBERSHIP_ROLES,
  MEMBERSHIP_ROLE_LABEL,
  PLATFORM_ROLE_LABEL,
  FIRST_PARTY_TENANT_SLUG,
  TENANT_HINT_HEADER,
  isValidTenantSlug,
  isWellFormedTenantSlug,
  tenantSlugFromHostname,
  slugifyTenantName,
  type PlatformRole,
  type MembershipRole,
  type MembershipStatus,
  type TenantType,
  type SignupPolicy,
  type LoginSurface,
} from '../constants';
