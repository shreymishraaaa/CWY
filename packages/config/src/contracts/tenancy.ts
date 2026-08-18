/**
 * Zod request schemas for tenant, membership and provisioning endpoints.
 *
 * Kept in its own file rather than appended to `api.ts` because these are the
 * schemas that decide who exists and what they may do — the ones worth being
 * able to read end to end without scrolling past exam and tutor payloads.
 *
 * A recurring shape here: none of these accept `tenantId`, `role`, `board`,
 * `grade` or `school` as authority. Where an id appears it selects a CANDIDATE
 * the server then re-loads and re-authorizes against the resolved request
 * context. A body that could name its own tenant would make the tenant header a
 * suggestion rather than a boundary.
 */

import { z } from 'zod';
import {
  BOARDS,
  GRADES,
  MEMBERSHIP_ROLES,
  SIGNUP_POLICIES,
  isValidTenantSlug,
  normalizeLoginIdentifier,
} from '../constants';

const zBoard = z.enum(BOARDS);
const zGrade = z.enum(GRADES);

/**
 * A tenant slug, validated with the same predicate the resolver uses.
 *
 * Bounded to DNS label rules because the slug must work identically as
 * `/school/:slug` and as `:slug.domain.com` — a value legal in one form and not
 * the other would resolve through one URL and 404 through its alias.
 */
export const zTenantSlug = z
  .string()
  .trim()
  .toLowerCase()
  .refine(isValidTenantSlug, {
    message:
      'Use 2–63 lowercase letters, numbers and single hyphens. Some names are reserved.',
  });

/**
 * A school-local login identifier, normalized at the boundary.
 *
 * Normalizing here — inside the schema, not in the route — is what guarantees
 * creation and login agree. If one path normalized and the other did not, a
 * student provisioned as "  1234 " could never sign in by typing "1234", and
 * the failure would present as a wrong password.
 */
export const zLoginIdentifier = z
  .string()
  .min(1)
  .max(128)
  .transform((raw) => normalizeLoginIdentifier(raw))
  .refine((value): value is string => value !== null, {
    message: 'Enter a valid ID.',
  });

/**
 * A password chosen by a person.
 *
 * Length only. Composition rules (an uppercase, a digit, a symbol) push people
 * toward shorter passwords that satisfy a checklist, and a school student
 * typing on a shared machine is exactly who they hurt most.
 */
export const zPassword = z.string().min(10).max(200);

// ── Public tenant resolution ────────────────────────────────────────────────

export const tenantResolveQuery = z.object({
  slug: zTenantSlug,
});

// ── Platform: tenant management ─────────────────────────────────────────────

export const createTenantBody = z.object({
  name: z.string().trim().min(2).max(120),
  slug: zTenantSlug,
  signupPolicy: z.enum(SIGNUP_POLICIES).default('CLOSED'),

  // The first school admin, created in the same transaction as the tenant. A
  // school with no admin is a tenant nobody can administer without a platform
  // operator, so provisioning them together removes a state that has no owner.
  adminEmail: z.string().trim().email().max(255),
  adminName: z.string().trim().min(1).max(120),
});
export type CreateTenantBody = z.infer<typeof createTenantBody>;

export const updateTenantBody = z.object({
  // `slug` is deliberately absent. Renaming one would hand an old school's
  // bookmarks, audit trail and subdomain to whoever claimed the name next.
  name: z.string().trim().min(2).max(120).optional(),
  signupPolicy: z.enum(SIGNUP_POLICIES).optional(),
  teachersMayCreateStudents: z.boolean().optional(),
  teachersMayResetStudents: z.boolean().optional(),
  studentsMayEditOwnName: z.boolean().optional(),
  logoUrl: z.string().url().max(500).nullable().optional(),
  themeColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #2E4A1C.')
    .nullable()
    .optional(),
});
export type UpdateTenantBody = z.infer<typeof updateTenantBody>;

export const tenantStatusBody = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED', 'ARCHIVED']),
  reason: z.string().trim().max(500).optional(),
});
export type TenantStatusBody = z.infer<typeof tenantStatusBody>;

/** Platform staff. Never creates a PLATFORM_SUPER_ADMIN — see the env bootstrap. */
export const createPlatformAdminBody = z.object({
  email: z.string().trim().email().max(255),
  name: z.string().trim().min(1).max(120),
});
export type CreatePlatformAdminBody = z.infer<typeof createPlatformAdminBody>;

// ── Tenant: staff ───────────────────────────────────────────────────────────

export const createStaffBody = z.object({
  email: z.string().trim().email().max(255),
  name: z.string().trim().min(1).max(120),
  // STUDENT is excluded: a student is created through the roster endpoint,
  // which also builds their profile, identifier and scope period. Allowing it
  // here would produce a student membership with no academic identity.
  role: z.enum(['SCHOOL_ADMIN', 'TEACHER', 'COUNSELLOR']),
  subjectIds: z.array(z.string().min(1)).max(12).default([]),
});
export type CreateStaffBody = z.infer<typeof createStaffBody>;

export const updateMembershipBody = z.object({
  role: z.enum(MEMBERSHIP_ROLES).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'LEFT']).optional(),
});
export type UpdateMembershipBody = z.infer<typeof updateMembershipBody>;

export const assignSubjectsBody = z.object({
  subjectIds: z.array(z.string().min(1)).max(12),
});
export type AssignSubjectsBody = z.infer<typeof assignSubjectsBody>;

// ── Tenant: students ────────────────────────────────────────────────────────

/**
 * One rostered student.
 *
 * `email` is optional and that is the substantive difference from B2C signup: a
 * school student may have no address at all, and their identity is the
 * tenant-local ID below. When absent the credential adapter mints a reserved
 * `.invalid` address that is never displayed and never delivered to.
 */
export const createStudentBody = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(255).optional(),
  loginId: zLoginIdentifier,
  board: zBoard,
  grade: zGrade,
  section: z.string().trim().max(20).optional(),
  admissionNumber: z.string().trim().max(64).optional(),
  rollNumber: z.string().trim().max(64).optional(),
  classroomId: z.string().min(1).optional(),
  parentEmail: z.string().trim().email().max(255).optional(),
});
export type CreateStudentBody = z.infer<typeof createStudentBody>;

/**
 * Bulk roster import.
 *
 * Runs each row through the SAME domain service as single creation rather than
 * a faster bulk path — a second implementation is how the two drift until an
 * imported student differs from a created one in some field nobody compares.
 * Capped so one request cannot hold a transaction open indefinitely.
 */
export const bulkImportStudentsBody = z.object({
  students: z.array(createStudentBody).min(1).max(500),
  classroomId: z.string().min(1).optional(),
});
export type BulkImportStudentsBody = z.infer<typeof bulkImportStudentsBody>;

export const updateStudentBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  board: zBoard.optional(),
  grade: zGrade.optional(),
  section: z.string().trim().max(20).nullable().optional(),
  admissionNumber: z.string().trim().max(64).nullable().optional(),
  rollNumber: z.string().trim().max(64).nullable().optional(),
  parentEmail: z.string().trim().email().max(255).nullable().optional(),
});
export type UpdateStudentBody = z.infer<typeof updateStudentBody>;

// ── Tenant: classrooms ──────────────────────────────────────────────────────

export const createClassroomBody = z.object({
  name: z.string().trim().min(1).max(80),
  board: zBoard,
  grade: zGrade,
  section: z.string().trim().max(20).optional(),
  academicYear: z.string().trim().max(20).optional(),
});
export type CreateClassroomBody = z.infer<typeof createClassroomBody>;

export const classroomTeachersBody = z.object({
  membershipIds: z.array(z.string().min(1)).max(50),
  assignmentType: z.enum(['CLASS_TEACHER', 'SUBJECT_TEACHER', 'COUNSELLOR']).default(
    'SUBJECT_TEACHER',
  ),
});
export type ClassroomTeachersBody = z.infer<typeof classroomTeachersBody>;

export const classroomEnrollBody = z.object({
  membershipIds: z.array(z.string().min(1)).min(1).max(500),
});
export type ClassroomEnrollBody = z.infer<typeof classroomEnrollBody>;

// ── Authentication ──────────────────────────────────────────────────────────

/**
 * School sign-in.
 *
 * Carries no tenant field: the tenant comes from the resolved request context
 * (the `/school/:slug` path or the tenant header), never from the body. If the
 * body could name its own tenant, `1234` + a guessed slug would be a login
 * attempt against every school at once.
 */
export const schoolLoginBody = z.object({
  loginId: zLoginIdentifier,
  password: z.string().min(1).max(200),
});
export type SchoolLoginBody = z.infer<typeof schoolLoginBody>;

export const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: zPassword,
});
export type ChangePasswordBody = z.infer<typeof changePasswordBody>;

/**
 * Staff issuing a new temporary password for a tenant-managed student.
 *
 * Deliberately has no `password` field. Letting staff choose means a whole
 * school gets `school@123`, and the point of a temporary credential is that it
 * is random, shown once and forced to change. The server generates it.
 */
export const resetStudentCredentialBody = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type ResetStudentCredentialBody = z.infer<typeof resetStudentCredentialBody>;

/** Roster activation: a student claims their account with the issued code. */
export const activateStudentBody = z.object({
  loginId: zLoginIdentifier,
  activationCode: z.string().trim().min(6).max(64),
  newPassword: zPassword,
});
export type ActivateStudentBody = z.infer<typeof activateStudentBody>;

/**
 * Converting a school-managed credential to a self-managed one.
 *
 * One-way and deliberately explicit: after this the school can no longer reset
 * the password, so it cannot be a side effect of an ordinary profile save.
 */
export const convertCredentialBody = z.object({
  email: z.string().trim().email().max(255),
  newPassword: zPassword,
});
export type ConvertCredentialBody = z.infer<typeof convertCredentialBody>;

// ── Audit ───────────────────────────────────────────────────────────────────

export const auditLogQuery = z.object({
  action: z.string().max(64).optional(),
  targetUserId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(64).optional(),
});
export type AuditLogQuery = z.infer<typeof auditLogQuery>;
