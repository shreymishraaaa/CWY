/**
 * What a caller may do — the single implementation of every role comparison.
 *
 * Routers ask `can(ctx, 'create:student')`. They do not compare roles
 * themselves. That is the whole design: the pre-tenancy code spread
 * `user.role === 'ADMIN'` across nine files, so "admin" meant something
 * slightly different in each, and five teacher endpoints shipped with no
 * ownership check at all because there was no one place that listed what a
 * check should be.
 *
 * Two rules this module encodes that are easy to get wrong:
 *
 *  1. A platform super admin is NOT a universal tenant admin. Being able to
 *     manage the platform does not grant a view of any school's student data;
 *     that requires an explicit, audited support action. Every capability here
 *     that a super admin can reach inside a tenant is marked `supportOnly`, and
 *     the caller has to have entered through that flow for it to apply.
 *
 *  2. A capability is necessary, never sufficient. `can()` answers "does this
 *     ROLE permit this kind of action". It says nothing about whether this
 *     particular student is on this teacher's roster — that is a separate
 *     relationship check, and both must pass. See `assertCapability` and the
 *     resource loaders that pair with it.
 */

import type { PlatformRole, MembershipRole, TenantType } from '@cwy/config';

/**
 * Every distinct thing a caller can be authorized to do.
 *
 * Named `verb:noun` and kept coarse. A capability per endpoint would be a
 * second copy of the router; a capability per *kind of consequence* is what
 * makes the table below readable as a policy document.
 */
export type Capability =
  // Platform
  | 'manage:platform'
  | 'manage:tenants'
  | 'manage:platform-staff'
  // The CWY-maintained curriculum tree. Platform-only: a school SELECTS from
  // the tree, which is a different verb and a different capability.
  | 'manage:curriculum'
  // Tenant administration
  | 'select:curriculum'
  | 'manage:tenant-settings'
  | 'read:audit-log'
  | 'create:staff'
  | 'manage:memberships'
  | 'manage:classrooms'
  // Roster
  | 'create:student'
  | 'update:student'
  | 'reset:student-credential'
  | 'reset:staff-credential'
  // A class teacher looking after their own class's roster: adding students to
  // it and resetting their passwords, whatever the school's teacher toggles
  // say. The relationship — class teacher of THIS room — is checked by the
  // route; the capability only says a teacher may hold that job at all.
  | 'manage:class-roster'
  // Content
  // CWY's shared bank (GLOBAL), first-party only.
  | 'author:content'
  // A workspace's OWN bank (TENANT, owned by that workspace) — where a school
  // teacher's authored questions go, visible inside that school alone.
  | 'author:tenant-content'
  | 'publish:content'
  | 'create:paper'
  | 'publish:paper'
  | 'moderate:reports'
  // Learning data
  | 'read:tenant-students'
  | 'read:assigned-students'
  | 'read:own-data'
  | 'submit:assessment';

/**
 * How a capability is reached.
 *
 * `direct`      — the role has it outright.
 * `policy`      — the role has it only if the tenant's settings enable it, AND
 *                 only within their own assigned classrooms.
 * `supportOnly` — reachable only through an explicit audited support action,
 *                 never merely because the caller is a platform operator.
 */
type Grant = 'direct' | 'policy' | 'supportOnly';

/** What a membership role may do inside its own tenant. */
const MEMBERSHIP_CAPABILITIES: Record<MembershipRole, Partial<Record<Capability, Grant>>> = {
  SCHOOL_ADMIN: {
    'manage:tenant-settings': 'direct',
    // Choosing which of CWY's boards, grades and chapters the school runs.
    // Everything else a school admin sees — classrooms, staff scope, the roster
    // import — reads that selection, so it is the first thing they do.
    'select:curriculum': 'direct',
    'read:audit-log': 'direct',
    'create:staff': 'direct',
    'manage:memberships': 'direct',
    'manage:classrooms': 'direct',
    'create:student': 'direct',
    'update:student': 'direct',
    'reset:student-credential': 'direct',
    // Only their TEACHERS and COUNSELLORS, never a fellow SCHOOL_ADMIN — the
    // relationship check in the route enforces that half. Admins are peers, and
    // resetting a peer's password is taking over an account with the same
    // authority you already hold, which is not administration.
    'reset:staff-credential': 'direct',
    'moderate:reports': 'direct',
    'read:tenant-students': 'direct',
    'read:own-data': 'direct',
  },
  TEACHER: {
    // Both gated on tenant policy AND classroom assignment. A school that has
    // not opted in gets the safe answer, and a teacher who has opted in still
    // only reaches their own classrooms.
    'create:student': 'policy',
    'update:student': 'policy',
    'reset:student-credential': 'policy',
    // Direct, not policy: the school made them class teacher of a room, and
    // looking after its roster is what that appointment is. Worthless without
    // the class-teacher relationship, which every route using it checks.
    'manage:class-roster': 'direct',
    'create:paper': 'direct',
    'publish:paper': 'direct',
    'author:content': 'direct',
    // Every teacher authors into their own workspace's bank; only CWY's own
    // teachers reach the shared one (FIRST_PARTY_ONLY below).
    'author:tenant-content': 'direct',
    'publish:content': 'direct',
    'moderate:reports': 'direct',
    'read:assigned-students': 'direct',
    'read:own-data': 'direct',
  },
  COUNSELLOR: {
    // Reads the same roster a teacher does, but authors nothing and cannot
    // touch credentials — a pastoral role, not an administrative one.
    'read:assigned-students': 'direct',
    'read:own-data': 'direct',
  },
  STUDENT: {
    'read:own-data': 'direct',
    'submit:assessment': 'direct',
  },
};

/** Question-bank authoring is CWY-owned content, not school-local paper entry. */
const FIRST_PARTY_ONLY: ReadonlySet<Capability> = new Set(['author:content']);

/** What a platform role may do, independent of any membership. */
const PLATFORM_CAPABILITIES: Record<PlatformRole, Partial<Record<Capability, Grant>>> = {
  USER: {},
  PLATFORM_ADMIN: {
    'manage:tenants': 'direct',
    'manage:curriculum': 'direct',
    // Everything INSIDE a tenant stays behind the support flow. A platform
    // admin who needs to see a school's data enters through it and is audited.
    'manage:tenant-settings': 'supportOnly',
    'read:audit-log': 'supportOnly',
    'create:staff': 'supportOnly',
    'manage:memberships': 'supportOnly',
    'read:tenant-students': 'supportOnly',
  },
  PLATFORM_SUPER_ADMIN: {
    'manage:platform': 'direct',
    'manage:tenants': 'direct',
    'manage:curriculum': 'direct',
    'manage:platform-staff': 'direct',
    'manage:tenant-settings': 'supportOnly',
    'read:audit-log': 'supportOnly',
    'create:staff': 'supportOnly',
    'manage:memberships': 'supportOnly',
    'manage:classrooms': 'supportOnly',
    'select:curriculum': 'supportOnly',
    'create:student': 'supportOnly',
    'update:student': 'supportOnly',
    'reset:student-credential': 'supportOnly',
    // The support path for a locked-out school admin, which is the one thing no
    // school can resolve for itself when its only administrator loses access.
    'reset:staff-credential': 'supportOnly',
    'read:tenant-students': 'supportOnly',
  },
};

/** The caller, reduced to only what an authorization decision depends on. */
export interface CapabilityContext {
  platformRole: PlatformRole;
  /** Null when the caller has no membership in the resolved tenant. */
  membershipRole: MembershipRole | null;
  /** False for INVITED, SUSPENDED or LEFT — only ACTIVE authorizes. */
  membershipActive: boolean;
  /** The resolved workspace type. Question-bank authoring is first-party only. */
  tenantType?: TenantType;
  /** The resolved tenant's policy flags. Absent on platform-only surfaces. */
  tenantPolicy?: {
    teachersMayCreateStudents: boolean;
    teachersMayResetStudents: boolean;
  };
  /** True only inside an explicit, audited platform support action. */
  supportAccess?: boolean;
}

/** Does the tenant's own policy enable this capability for a teacher? */
function policyAllows(capability: Capability, ctx: CapabilityContext): boolean {
  const policy = ctx.tenantPolicy;
  if (!policy) return false;
  switch (capability) {
    case 'create:student':
    case 'update:student':
      return policy.teachersMayCreateStudents;
    case 'reset:student-credential':
      return policy.teachersMayResetStudents;
    default:
      // A capability marked `policy` with no rule here is a policy nobody
      // defined. Denying is the only safe reading of that.
      return false;
  }
}

function grantApplies(
  grant: Grant | undefined,
  capability: Capability,
  ctx: CapabilityContext,
): boolean {
  switch (grant) {
    case 'direct':
      return true;
    case 'policy':
      return policyAllows(capability, ctx);
    case 'supportOnly':
      return ctx.supportAccess === true;
    default:
      return false;
  }
}

/**
 * May this caller perform this kind of action?
 *
 * NECESSARY, NOT SUFFICIENT. A true answer means the caller's role permits
 * actions of this kind in this tenant. It does not mean they may touch the
 * particular row they named — pair every call with the relationship check that
 * matches the resource (roster membership, subject assignment, ownership).
 */
export function can(ctx: CapabilityContext, capability: Capability): boolean {
  if (FIRST_PARTY_ONLY.has(capability) && ctx.tenantType !== 'FIRST_PARTY') return false;

  if (grantApplies(PLATFORM_CAPABILITIES[ctx.platformRole]?.[capability], capability, ctx)) {
    return true;
  }

  // A membership only authorizes while it is ACTIVE. A suspended teacher keeps
  // their row — and their history — but not their access.
  if (!ctx.membershipRole || !ctx.membershipActive) return false;

  return grantApplies(MEMBERSHIP_CAPABILITIES[ctx.membershipRole]?.[capability], capability, ctx);
}

/** Every capability this caller currently holds. For UI gating, never for authorization. */
export function capabilitiesFor(ctx: CapabilityContext): Capability[] {
  const all = new Set<Capability>([
    ...(Object.keys(PLATFORM_CAPABILITIES[ctx.platformRole] ?? {}) as Capability[]),
    ...(ctx.membershipRole
      ? (Object.keys(MEMBERSHIP_CAPABILITIES[ctx.membershipRole] ?? {}) as Capability[])
      : []),
  ]);
  return [...all].filter((capability) => can(ctx, capability));
}

/**
 * Is this platform role one that may reach the `/admin` platform surface?
 *
 * Separate from `can()` because it gates a whole surface rather than an action,
 * and because a school admin reaching it must fail identically to a stranger —
 * a different error would confirm that the surface exists.
 */
export function isPlatformOperator(platformRole: PlatformRole): boolean {
  return platformRole === 'PLATFORM_ADMIN' || platformRole === 'PLATFORM_SUPER_ADMIN';
}
