import { z } from 'zod';
import { zBoard, zGrade } from './api';
import { passwordProblem } from './password';
import {
  LEVEL_CODE_RE,
  SIGNUP_POLICIES,
  isValidTenantSlug,
  isWellFormedTenantSlug,
  normalizeLoginIdentifier,
} from '../constants';

export const zTenantSlug = z.string().trim().toLowerCase().refine(isWellFormedTenantSlug, {
  message: 'Use 2–63 lowercase letters, numbers and single hyphens.',
});

export const zNewTenantSlug = z.string().trim().toLowerCase().refine(isValidTenantSlug, {
  message: 'Use 2–63 lowercase letters, numbers and single hyphens. Some names are reserved.',
});

export const zLoginIdentifier = z
  .string()
  .min(1)
  .max(128)
  .transform((raw) => normalizeLoginIdentifier(raw))
  .refine((value): value is string => value !== null, {
    message: 'Enter a valid ID.',
  });

export const zPassword = z
  .string()
  .max(200)
  .superRefine((password, ctx) => {
    const problem = passwordProblem(password);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

const zAdmissionNumber = z
  .string({ error: 'Enter the student’s admission number.' })
  .pipe(zLoginIdentifier);

export const tenantResolveQuery = z.object({
  slug: zTenantSlug,
});

const zSchoolBoards = z
  .array(zBoard, { error: 'Choose at least one board.' })
  .min(1, 'Choose at least one board.')
  .max(20)
  .transform((boards) => [...new Set(boards)]);

export const createTenantBody = z.object({
  name: z.string().trim().min(2).max(120),
  slug: zNewTenantSlug,
  signupPolicy: z.enum(SIGNUP_POLICIES).default('CLOSED'),

  boards: zSchoolBoards,

  adminEmail: z.string().trim().email().max(255),
  adminName: z.string().trim().min(1).max(120),
});
export type CreateTenantBody = z.infer<typeof createTenantBody>;

export const updateTenantBody = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  signupPolicy: z.enum(SIGNUP_POLICIES).optional(),
  teachersMayCreateStudents: z.boolean().optional(),
  teachersMayResetStudents: z.boolean().optional(),
  logoUrl: z.string().url().max(500).nullable().optional(),
  themeColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #2E4A1C.')
    .nullable()
    .optional(),
});
export type UpdateTenantBody = z.infer<typeof updateTenantBody>;

export const platformUpdateTenantBody = updateTenantBody.extend({
  boards: zSchoolBoards.optional(),
});
export type PlatformUpdateTenantBody = z.infer<typeof platformUpdateTenantBody>;

export const tenantStatusBody = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED', 'ARCHIVED']),
  reason: z.string().trim().max(500).optional(),
});
export type TenantStatusBody = z.infer<typeof tenantStatusBody>;

export const createPlatformAdminBody = z.object({
  email: z.string().trim().email().max(255),
  name: z.string().trim().min(1).max(120),
});
export type CreatePlatformAdminBody = z.infer<typeof createPlatformAdminBody>;

export const PLATFORM_STAFF_ROLES = ['PLATFORM_ADMIN', 'TEACHER'] as const;
export type PlatformStaffRole = (typeof PLATFORM_STAFF_ROLES)[number];

export const createPlatformStaffBody = z.object({
  email: z.string().trim().email().max(255),
  name: z.string().trim().min(1).max(120),
  role: z.enum(PLATFORM_STAFF_ROLES),
});
export type CreatePlatformStaffBody = z.infer<typeof createPlatformStaffBody>;

export const platformStaffStatusBody = z.object({
  enabled: z.boolean(),
});
export type PlatformStaffStatusBody = z.infer<typeof platformStaffStatusBody>;

export const TENANT_STAFF_ROLES = ['SCHOOL_ADMIN', 'TEACHER'] as const;
export type TenantStaffRole = (typeof TENANT_STAFF_ROLES)[number];

const zTenantStaffRole = z.enum(TENANT_STAFF_ROLES, {
  error: 'A staff member can be a school admin or a teacher.',
});

export const teacherAssignment = z.object({
  classroomId: z.string().min(1),
  subjectId: z.string().min(1),
  unitIds: z
    .array(z.string().min(1))
    .min(1, 'Choose at least one unit, or all units.')
    .max(50)
    .nullable(),
});
export type TeacherAssignment = z.infer<typeof teacherAssignment>;

export const teacherClassesBody = z.object({
  assignments: z.array(teacherAssignment).max(100).default([]),
  classTeacherOf: z.string().min(1).nullable().default(null),
});
export type TeacherClassesBody = z.infer<typeof teacherClassesBody>;

export const createStaffBody = z
  .object({
    email: z.string().trim().email().max(255),
    name: z.string().trim().min(1).max(120),
    role: zTenantStaffRole,
    assignments: z.array(teacherAssignment).max(100).optional(),
    classTeacherOf: z.string().min(1).nullable().optional(),
  })
  .refine(
    (body) => body.role === 'TEACHER' || (!body.assignments?.length && !body.classTeacherOf),
    { error: 'Only a teacher is given classes.', path: ['assignments'] },
  );
export type CreateStaffBody = z.infer<typeof createStaffBody>;

export const importStaffRow = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(255),
    role: zTenantStaffRole,
    classroomCode: z.string().trim().min(1).max(80).optional(),
    subjects: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
    classTeacher: z.boolean().default(false),
  })
  .refine(
    (row) =>
      row.role === 'TEACHER' || (!row.classroomCode && !row.subjects.length && !row.classTeacher),
    { error: 'Only a teacher is given classes.', path: ['classroomCode'] },
  )
  .refine((row) => Boolean(row.classroomCode) || (!row.subjects.length && !row.classTeacher), {
    error: 'Give the class code that the subjects or class teacher are for.',
    path: ['classroomCode'],
  });
export type ImportStaffRow = z.infer<typeof importStaffRow>;

export const bulkImportStaffBody = z.object({
  staff: z.array(importStaffRow).min(1).max(200),
});
export type BulkImportStaffBody = z.infer<typeof bulkImportStaffBody>;

export const updateMembershipBody = z.object({
  role: zTenantStaffRole.optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'LEFT']).optional(),
});
export type UpdateMembershipBody = z.infer<typeof updateMembershipBody>;

export const createStudentBody = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(255).optional(),
  admissionNumber: zAdmissionNumber,
  classroomId: z.string().min(1),
  rollNumber: z.string().trim().max(64).optional(),
  parentEmail: z.string().trim().email().max(255).optional(),
});
export type CreateStudentBody = z.infer<typeof createStudentBody>;

export const importStudentRow = z.object({
  name: z.string().trim().min(1).max(120),
  classroomCode: z.string().trim().min(1).max(80),
  admissionNumber: zAdmissionNumber,
  rollNumber: z
    .string()
    .trim()
    .max(64)
    .optional()
    .transform((value) => value || undefined),
});
export type ImportStudentRow = z.infer<typeof importStudentRow>;

export const bulkImportStudentsBody = z.object({
  students: z.array(importStudentRow).min(1).max(500),
});
export type BulkImportStudentsBody = z.infer<typeof bulkImportStudentsBody>;

export const updateStudentBody = z
  .object({
    rollNumber: z.string().trim().max(64).nullable().optional(),
    parentEmail: z.string().trim().email().max(255).nullable().optional(),
  })
  .strict();
export type UpdateStudentBody = z.infer<typeof updateStudentBody>;

export const moveStudentsBody = z.object({
  membershipIds: z.array(z.string().min(1).max(64)).min(1).max(200),
  classroomId: z.string().min(1).max(64),
});
export type MoveStudentsBody = z.infer<typeof moveStudentsBody>;

export const CLASS_MOVE_GRACE_SECONDS = 120;

export const pastRecordsQuery = z.object({
  q: z.string().trim().max(80).optional(),
  classroomId: z.string().max(64).optional(),
});
export type PastRecordsQuery = z.infer<typeof pastRecordsQuery>;

export const studentStatusBody = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']),
});
export type StudentStatusBody = z.infer<typeof studentStatusBody>;

export const createClassroomBody = z.object({
  board: zBoard,
  grade: zGrade,
  section: z.string().trim().max(20).optional(),
});
export type CreateClassroomBody = z.infer<typeof createClassroomBody>;

export const classroomTeacherScopeBody = z.object({
  scopes: z
    .array(
      z.object({
        membershipId: z.string().min(1),
        subjectId: z.string().min(1),
        unitId: z.string().min(1).nullable().default(null),
      }),
    )
    .max(200),
});
export type ClassroomTeacherScopeBody = z.infer<typeof classroomTeacherScopeBody>;

export const classTeacherBody = z.object({
  membershipId: z.string().min(1).nullable(),
});
export type ClassTeacherBody = z.infer<typeof classTeacherBody>;

export const classroomEnrollBody = z.object({
  membershipIds: z.array(z.string().min(1)).min(1).max(500),
});
export type ClassroomEnrollBody = z.infer<typeof classroomEnrollBody>;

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

export const resetStudentCredentialBody = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type ResetStudentCredentialBody = z.infer<typeof resetStudentCredentialBody>;

export const activateStudentBody = z.object({
  loginId: zLoginIdentifier,
  activationCode: z.string().trim().min(1).max(64),
  newPassword: zPassword,
});
export type ActivateStudentBody = z.infer<typeof activateStudentBody>;

export const convertCredentialBody = z.object({
  email: z.string().trim().email().max(255),
  newPassword: zPassword,
});
export type ConvertCredentialBody = z.infer<typeof convertCredentialBody>;

export const auditLogQuery = z.object({
  action: z.string().max(64).optional(),
  targetUserId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(64).optional(),
});
export type AuditLogQuery = z.infer<typeof auditLogQuery>;

export const tenantStudentsQuery = z.object({
  q: z.string().trim().max(120).optional(),
  classroomId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(64).optional(),
});
export type TenantStudentsQuery = z.infer<typeof tenantStudentsQuery>;

export const curriculumTreeQuery = z.object({
  board: zBoard.optional(),
  grade: zGrade.optional(),
  academicYearId: z.string().min(1).optional(),
});
export type CurriculumTreeQuery = z.infer<typeof curriculumTreeQuery>;

export const syllabusQuery = curriculumTreeQuery.required({ board: true, grade: true });

export const CURRICULUM_LEVELS = ['SUBJECT', 'UNIT', 'CHAPTER', 'SUBTOPIC'] as const;
export type CurriculumLevel = (typeof CURRICULUM_LEVELS)[number];

export const createCurriculumNodeBody = z.object({
  level: z.enum(CURRICULUM_LEVELS),
  parentId: z.string().min(1),
  name: z.string().trim().min(1).max(160),
  board: zBoard.optional(),
  grade: zGrade.optional(),
});
export type CreateCurriculumNodeBody = z.infer<typeof createCurriculumNodeBody>;

export const renameCurriculumNodeBody = z.object({
  level: z.enum(CURRICULUM_LEVELS),
  name: z.string().trim().min(1).max(160),
});
export type RenameCurriculumNodeBody = z.infer<typeof renameCurriculumNodeBody>;

export const CURRICULUM_LEVEL_KINDS = ['BOARD', 'GRADE'] as const;
export type CurriculumLevelKind = (typeof CURRICULUM_LEVEL_KINDS)[number];

export const createCurriculumLevelBody = z.object({
  kind: z.enum(CURRICULUM_LEVEL_KINDS),
  code: z
    .string()
    .trim()
    .transform((code) => code.toUpperCase())
    .pipe(
      z.string().regex(LEVEL_CODE_RE, {
        error:
          'Use capital letters, digits and underscores, starting with a letter — e.g. IB or G9.',
      }),
    ),
  label: z.string().trim().min(1).max(60),
});
export type CreateCurriculumLevelBody = z.infer<typeof createCurriculumLevelBody>;

export const renameCurriculumLevelBody = z.object({
  label: z.string().trim().min(1).max(60),
});

export const curriculumNodeLevelQuery = z.object({
  level: z.enum(CURRICULUM_LEVELS),
});

export const curriculumSelectionBody = z.object({
  grades: z.array(z.object({ board: zBoard, grade: zGrade })).max(40),
  chapterIds: z.array(z.string().min(1)).max(2000),
  excludedSubtopicIds: z.array(z.string().min(1)).max(10000).optional(),
});
export type CurriculumSelectionBody = z.infer<typeof curriculumSelectionBody>;

export const teacherYearQuery = z.object({
  year: z.string().min(1).max(64).optional(),
});
