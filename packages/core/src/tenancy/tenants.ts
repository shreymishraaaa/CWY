/**
 * Tenant lookup and the shape of a resolved request context.
 *
 * One implementation. The URL forms (`/`, `/school/:slug`, `:slug.domain.com`)
 * are aliases and MUST resolve to the same `Tenant.id` with the same
 * authorization — which they only do if they all funnel through here rather
 * than each parsing what it needs.
 */

import { prisma } from '@cwy/db';
import {
  FIRST_PARTY_TENANT_SLUG,
  type Board,
  type Grade,
  type MembershipRole,
  type MembershipStatus,
  type SignupPolicy,
  type TenantStatus,
  type TenantType,
} from '@cwy/config';

export interface ResolvedTenant {
  id: string;
  slug: string;
  name: string;
  type: TenantType;
  status: TenantStatus;
  signupPolicy: SignupPolicy;
  teachersMayCreateStudents: boolean;
  teachersMayResetStudents: boolean;
  studentsMayEditOwnName: boolean;
  logoUrl: string | null;
  themeColor: string | null;
  /**
   * The academic year this workspace is in — see `ownYearIdOf` in @cwy/db.
   * Carried on the resolved tenant so the curriculum where-fragments can scope
   * to it without another query per read.
   */
  currentAcademicYearId: string | null;
}

export interface ResolvedMembership {
  id: string;
  role: MembershipRole;
  status: MembershipStatus;
  board: Board | null;
  grade: Grade | null;
  /** Canonical `Subject.name`s. Empty for students and unassigned teachers. */
  subjects: string[];
}

const TENANT_SELECT = {
  id: true,
  slug: true,
  name: true,
  type: true,
  status: true,
  signupPolicy: true,
  teachersMayCreateStudents: true,
  teachersMayResetStudents: true,
  studentsMayEditOwnName: true,
  logoUrl: true,
  themeColor: true,
  currentAcademicYearId: true,
} as const;

/**
 * Find an ACTIVE tenant by slug.
 *
 * Suspended and archived tenants deliberately do not resolve. A suspended
 * school's URL has to stop working entirely rather than render a login page
 * that then rejects everyone — the second behaviour looks like an outage and
 * generates support load for a decision that was intentional.
 */
export async function findTenantBySlug(slug: string): Promise<ResolvedTenant | null> {
  const tenant = await prisma.tenant.findUnique({
    where: { slug },
    select: TENANT_SELECT,
  });
  if (!tenant || tenant.status !== 'ACTIVE') return null;
  return tenant;
}

/** Find an active tenant by a VERIFIED custom hostname. Unverified never resolves. */
export async function findTenantByHostname(hostname: string): Promise<ResolvedTenant | null> {
  const domain = await prisma.tenantDomain.findUnique({
    where: { hostname: hostname.toLowerCase() },
    select: { verifiedAt: true, tenant: { select: TENANT_SELECT } },
  });
  // An unverified hostname is one anybody could have pointed at us. Honouring it
  // would let whoever controls that DNS record serve a tenant's login page.
  if (!domain?.verifiedAt) return null;
  if (domain.tenant.status !== 'ACTIVE') return null;
  return domain.tenant;
}

/**
 * Create the first-party workspace if it is missing.
 *
 * Called at API startup, before the port binds, and by the development seed.
 * Idempotent, so every boot is safe.
 *
 * This exists because the first-party tenant is not optional: with no row, the
 * root domain resolves to no workspace and every request fails with "no
 * workspace selected" — a freshly migrated deployment would simply be down. It
 * used to be created only by `seed:users`, which deliberately refuses to run in
 * production, so production had no way to get one at all.
 *
 * `signupPolicy` is OPEN_APPROVAL because this workspace IS the public product;
 * anyone may sign themselves up here, which is the one place that is true.
 */
export async function ensureFirstPartyTenant(): Promise<ResolvedTenant> {
  const tenant = await prisma.tenant.upsert({
    where: { slug: FIRST_PARTY_TENANT_SLUG },
    create: {
      slug: FIRST_PARTY_TENANT_SLUG,
      name: 'Compete With Yourself',
      type: 'FIRST_PARTY',
      status: 'ACTIVE',
      signupPolicy: 'OPEN_APPROVAL',
    },
    // Never overwrite an existing row: its name and branding may have been
    // edited, and a partial unique index already guarantees there is only one.
    update: {},
    select: TENANT_SELECT,
  });
  return tenant;
}

/** CWY's own B2C workspace. Resolved by the one shared slug constant. */
export async function findFirstPartyTenant(): Promise<ResolvedTenant | null> {
  return findTenantBySlug(FIRST_PARTY_TENANT_SLUG);
}

/**
 * The caller's membership in one tenant, with the academic and subject scope
 * that membership carries.
 *
 * Returns the row whatever its status, so a caller can tell "suspended" from
 * "never a member" for logging. Authorization must still require ACTIVE — see
 * `can()` in ./capabilities, which refuses anything else.
 */
export async function findMembership(
  tenantId: string,
  userId: string,
): Promise<ResolvedMembership | null> {
  const membership = await prisma.tenantMembership.findUnique({
    where: { tenantId_userId: { tenantId, userId } },
    select: {
      id: true,
      role: true,
      status: true,
      studentProfile: { select: { board: true, grade: true } },
      // A teacher's subjects are the union of what they hold across their
      // classrooms. There is no school-wide subject list any more: 'teaches
      // Mathematics' was never enough to decide whose paper they may read, and
      // keeping a second, coarser copy of the answer is what let the two drift.
      classroomScope: { select: { subject: { select: { name: true } } } },
    },
  });
  if (!membership) return null;

  return {
    id: membership.id,
    role: membership.role,
    status: membership.status,
    board: membership.studentProfile?.board ?? null,
    grade: membership.studentProfile?.grade ?? null,
    subjects: [...new Set(membership.classroomScope.map((a) => a.subject.name))],
  };
}

/** Every workspace a person can switch into. Drives the membership chooser. */
export async function listMemberships(userId: string) {
  const rows = await prisma.tenantMembership.findMany({
    where: { userId, status: 'ACTIVE', tenant: { status: 'ACTIVE' } },
    select: {
      id: true,
      role: true,
      status: true,
      tenant: { select: { id: true, slug: true, name: true, type: true } },
      studentProfile: { select: { board: true, grade: true } },
    },
    orderBy: { joinedAt: 'asc' },
  });

  return rows.map((row) => ({
    membershipId: row.id,
    tenantId: row.tenant.id,
    tenantSlug: row.tenant.slug,
    tenantName: row.tenant.name,
    tenantType: row.tenant.type,
    role: row.role,
    status: row.status,
    board: row.studentProfile?.board ?? null,
    grade: row.studentProfile?.grade ?? null,
  }));
}

/**
 * The board+grade a student is currently in, WITHIN one tenant.
 *
 * Replaces the old `scopeOfStudent()`, which read `User.board`/`User.grade` and
 * so returned one answer for a person who might legitimately have two — a Grade
 * 12 student at their school and a Grade 10 student in the first-party tenant
 * would have had one silently overwrite the other.
 */
export async function scopeOfStudentInTenant(
  tenantId: string,
  studentUserId: string,
): Promise<{ board: Board; grade: Grade } | null> {
  const membership = await prisma.tenantMembership.findUnique({
    where: { tenantId_userId: { tenantId, userId: studentUserId } },
    select: { status: true, studentProfile: { select: { board: true, grade: true } } },
  });
  if (!membership || membership.status !== 'ACTIVE') return null;
  const profile = membership.studentProfile;
  return profile ? { board: profile.board, grade: profile.grade } : null;
}
