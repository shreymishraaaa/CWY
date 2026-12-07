import type { PlatformRole, MembershipRole, TenantType } from '@cwy/config';

export type Capability =
  | 'manage:platform'
  | 'manage:tenants'
  | 'manage:platform-staff'
  | 'manage:curriculum'
  | 'select:curriculum'
  | 'manage:tenant-settings'
  | 'read:audit-log'
  | 'create:staff'
  | 'manage:memberships'
  | 'manage:classrooms'
  | 'create:student'
  | 'update:student'
  | 'reset:student-credential'
  | 'reset:staff-credential'
  | 'manage:class-roster'
  | 'author:content'
  | 'author:tenant-content'
  | 'publish:content'
  | 'create:paper'
  | 'publish:paper'
  | 'moderate:reports'
  | 'read:tenant-students'
  | 'read:assigned-students'
  | 'read:own-data'
  | 'submit:assessment';

type Grant = 'direct' | 'policy' | 'supportOnly';

const MEMBERSHIP_CAPABILITIES: Record<MembershipRole, Partial<Record<Capability, Grant>>> = {
  SCHOOL_ADMIN: {
    'manage:tenant-settings': 'direct',
    'select:curriculum': 'direct',
    'read:audit-log': 'direct',
    'create:staff': 'direct',
    'manage:memberships': 'direct',
    'manage:classrooms': 'direct',
    'create:student': 'direct',
    'update:student': 'direct',
    'reset:student-credential': 'direct',
    'reset:staff-credential': 'direct',
    'moderate:reports': 'direct',
    'read:tenant-students': 'direct',
    'read:own-data': 'direct',
  },
  TEACHER: {
    'create:student': 'policy',
    'update:student': 'policy',
    'reset:student-credential': 'policy',
    'manage:class-roster': 'direct',
    'create:paper': 'direct',
    'publish:paper': 'direct',
    'author:content': 'direct',
    'author:tenant-content': 'direct',
    'publish:content': 'direct',
    'moderate:reports': 'direct',
    'read:assigned-students': 'direct',
    'read:own-data': 'direct',
  },
  COUNSELLOR: {
    'read:assigned-students': 'direct',
    'read:own-data': 'direct',
  },
  STUDENT: {
    'read:own-data': 'direct',
    'submit:assessment': 'direct',
  },
};

const FIRST_PARTY_ONLY: ReadonlySet<Capability> = new Set(['author:content']);

const PLATFORM_CAPABILITIES: Record<PlatformRole, Partial<Record<Capability, Grant>>> = {
  USER: {},
  PLATFORM_ADMIN: {
    'manage:tenants': 'direct',
    'manage:curriculum': 'direct',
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
    'reset:staff-credential': 'supportOnly',
    'read:tenant-students': 'supportOnly',
  },
};

export interface CapabilityContext {
  platformRole: PlatformRole;
  membershipRole: MembershipRole | null;
  membershipActive: boolean;
  tenantType?: TenantType;
  tenantPolicy?: {
    teachersMayCreateStudents: boolean;
    teachersMayResetStudents: boolean;
  };
  supportAccess?: boolean;
}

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

export function can(ctx: CapabilityContext, capability: Capability): boolean {
  if (FIRST_PARTY_ONLY.has(capability) && ctx.tenantType !== 'FIRST_PARTY') return false;

  if (grantApplies(PLATFORM_CAPABILITIES[ctx.platformRole]?.[capability], capability, ctx)) {
    return true;
  }

  if (!ctx.membershipRole || !ctx.membershipActive) return false;

  return grantApplies(MEMBERSHIP_CAPABILITIES[ctx.membershipRole]?.[capability], capability, ctx);
}

export function capabilitiesFor(ctx: CapabilityContext): Capability[] {
  const all = new Set<Capability>([
    ...(Object.keys(PLATFORM_CAPABILITIES[ctx.platformRole] ?? {}) as Capability[]),
    ...(ctx.membershipRole
      ? (Object.keys(MEMBERSHIP_CAPABILITIES[ctx.membershipRole] ?? {}) as Capability[])
      : []),
  ]);
  return [...all].filter((capability) => can(ctx, capability));
}

export function isPlatformOperator(platformRole: PlatformRole): boolean {
  return platformRole === 'PLATFORM_ADMIN' || platformRole === 'PLATFORM_SUPER_ADMIN';
}
