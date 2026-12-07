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
  logoUrl: string | null;
  themeColor: string | null;
  currentAcademicYearId: string | null;
}

export interface ResolvedMembership {
  id: string;
  role: MembershipRole;
  status: MembershipStatus;
  board: Board | null;
  grade: Grade | null;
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
  logoUrl: true,
  themeColor: true,
  currentAcademicYearId: true,
} as const;

export async function findTenantBySlug(slug: string): Promise<ResolvedTenant | null> {
  const tenant = await prisma.tenant.findUnique({
    where: { slug },
    select: TENANT_SELECT,
  });
  if (!tenant || tenant.status !== 'ACTIVE') return null;
  return tenant;
}

export async function findTenantByHostname(hostname: string): Promise<ResolvedTenant | null> {
  const domain = await prisma.tenantDomain.findUnique({
    where: { hostname: hostname.toLowerCase() },
    select: { verifiedAt: true, tenant: { select: TENANT_SELECT } },
  });
  if (!domain?.verifiedAt) return null;
  if (domain.tenant.status !== 'ACTIVE') return null;
  return domain.tenant;
}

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
    update: {},
    select: TENANT_SELECT,
  });
  return tenant;
}

export async function findFirstPartyTenant(): Promise<ResolvedTenant | null> {
  return findTenantBySlug(FIRST_PARTY_TENANT_SLUG);
}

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
