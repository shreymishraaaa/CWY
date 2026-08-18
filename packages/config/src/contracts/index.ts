export * from './domain';
export * from './jobs';
export * from './api';
export * from './tenancy';

/**
 * Browser-safe constants, re-exported for `@cwy/config/contracts`.
 *
 * The web app must never import `@cwy/config` directly — the root entry reads
 * `env` and would pull secrets and Node built-ins into the bundle. These live in
 * `constants.ts`, which imports nothing, so re-exporting them here is safe and
 * keeps the client and server sharing one definition rather than the client
 * hard-coding its own copy of a header name or a slug.
 */
export {
  BOARDS,
  GRADES,
  BIN_COLORS,
  PLATFORM_ROLES,
  MEMBERSHIP_ROLES,
  MEMBERSHIP_STATUSES,
  TENANT_TYPES,
  TENANT_STATUSES,
  CREDENTIAL_MODES,
  SIGNUP_POLICIES,
  LOGIN_IDENTIFIER_TYPES,
  LOGIN_SURFACES,
  SURFACE_ROLES,
  MEMBERSHIP_ROLE_LABEL,
  PLATFORM_ROLE_LABEL,
  FIRST_PARTY_TENANT_SLUG,
  RESERVED_TENANT_SLUGS,
  TENANT_HINT_HEADER,
  GRADE_LABEL,
  isValidTenantSlug,
  slugifyTenantName,
  normalizeLoginIdentifier,
  classifyLoginIdentifier,
  isInternalEmail,
  type PlatformRole,
  type MembershipRole,
  type MembershipStatus,
  type TenantType,
  type TenantStatus,
  type CredentialMode,
  type SignupPolicy,
  type LoginIdentifierType,
  type LoginSurface,
} from '../constants';
