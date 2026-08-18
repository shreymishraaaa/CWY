import { Router } from 'express';
import { getActiveAcademicYear, prisma } from '@cwy/db';
import { classroomCode, classroomName, logger, normalizeClassroomCode } from '@cwy/config';
import {
  auditLogQuery,
  bulkImportStudentsBody,
  classroomEnrollBody,
  classroomTeacherScopeBody,
  createClassroomBody,
  curriculumSelectionBody,
  createStaffBody,
  createStudentBody,
  resetStudentCredentialBody,
  updateMembershipBody,
  updateStudentBody,
  updateTenantBody,
} from '@cwy/config/contracts';
import {
  can,
  mayTenantResetCredential,
  staffOwnsClassroom,
  staffTeachesStudent,
  writeAudit,
} from '@cwy/core';
import {
  capabilityContext,
  requireAuth,
  requireCapability,
  requireTenantContext,
} from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';
import {
  ProvisioningError,
  createStaff,
  createStudent,
  resetCredential,
  type ActorContext,
} from '../lib/provisioning';

/**
 * School administration — `/school/:slug/admin`.
 *
 * Every route is tenant-scoped and capability-gated. The pattern throughout:
 * `requireCapability` answers "may this ROLE do this kind of thing", and the
 * handler then re-loads the target row WITH `tenantId` in the query. Both are
 * required, and the second is the one that stops a leaked id from another
 * school being acted on.
 */
export const tenantAdminRouter: Router = Router();

tenantAdminRouter.use(requireAuth, requireTenantContext);

function actorOf(req: Parameters<typeof requireAuth>[0]): ActorContext {
  return {
    userId: req.user!.id,
    membershipId: req.membership!.id,
    requestId: (req.headers['x-request-id'] as string | undefined) ?? null,
  };
}

// ── Settings ────────────────────────────────────────────────────────────────

/** GET /api/v1/tenant-admin/settings */
tenantAdminRouter.get(
  '/settings',
  requireCapability('manage:tenant-settings'),
  asyncHandler(async (req, res) => {
    const tenant = req.tenant!;
    ok(res, {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      type: tenant.type,
      signupPolicy: tenant.signupPolicy,
      teachersMayCreateStudents: tenant.teachersMayCreateStudents,
      teachersMayResetStudents: tenant.teachersMayResetStudents,
      studentsMayEditOwnName: tenant.studentsMayEditOwnName,
      logoUrl: tenant.logoUrl,
      themeColor: tenant.themeColor,
    });
  }),
);

/** PATCH /api/v1/tenant-admin/settings */
tenantAdminRouter.patch(
  '/settings',
  requireCapability('manage:tenant-settings'),
  asyncHandler(async (req, res) => {
    const parsed = updateTenantBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid settings.');

    const updated = await prisma.tenant.update({
      where: { id: req.tenant!.id },
      data: parsed.data,
      select: {
        name: true,
        signupPolicy: true,
        teachersMayCreateStudents: true,
        teachersMayResetStudents: true,
        studentsMayEditOwnName: true,
        logoUrl: true,
        themeColor: true,
      },
    });

    await writeAudit({
      action: 'TENANT_UPDATED',
      tenantId: req.tenant!.id,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership!.id,
      metadata: { fields: Object.keys(parsed.data) },
    });

    ok(res, updated);
  }),
);

// ── Staff ───────────────────────────────────────────────────────────────────

/** GET /api/v1/tenant-admin/staff */
tenantAdminRouter.get(
  '/staff',
  requireCapability('create:staff'),
  asyncHandler(async (req, res) => {
    const staff = await prisma.tenantMembership.findMany({
      where: {
        tenantId: req.tenant!.id,
        role: { in: ['SCHOOL_ADMIN', 'TEACHER', 'COUNSELLOR'] },
      },
      orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
      select: {
        id: true,
        role: true,
        status: true,
        joinedAt: true,
        user: { select: { id: true, name: true, email: true, mustChangePassword: true } },
        // What a staff member teaches is the union of their classroom scope.
        // Creation no longer takes subjects at all — they are chosen on the
        // classroom, where they decide who may read whose results.
        classroomScope: { select: { subject: { select: { id: true, name: true } } } },
        _count: { select: { classroomTeaching: true } },
      },
    });

    ok(
      res,
      staff.map((member) => ({
        membershipId: member.id,
        userId: member.user.id,
        name: member.user.name,
        email: member.user.email,
        role: member.role,
        status: member.status,
        joinedAt: member.joinedAt,
        pendingPasswordChange: member.user.mustChangePassword,
        subjects: [...new Set(member.classroomScope.map((a) => a.subject.name))],
        classroomCount: member._count.classroomTeaching,
      })),
    );
  }),
);

/** POST /api/v1/tenant-admin/staff */
tenantAdminRouter.post(
  '/staff',
  requireCapability('create:staff'),
  rateLimit({ windowMs: 60_000, max: 20, label: 'create-staff', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = createStaffBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid staff details.');
    }

    try {
      const created = await createStaff({
        tenantId: req.tenant!.id,
        actor: actorOf(req),
        ...parsed.data,
      });
      // `temporaryPassword` is null when an existing CWY account was attached —
      // that person already has a password, and issuing a new one would reset a
      // credential this school has no authority over.
      ok(res, created, 201);
    } catch (err) {
      if (err instanceof ProvisioningError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

/** PATCH /api/v1/tenant-admin/staff/:membershipId */
tenantAdminRouter.patch(
  '/staff/:membershipId',
  requireCapability('manage:memberships'),
  asyncHandler(async (req, res) => {
    const parsed = updateMembershipBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid change.');

    const membershipId = param(req, 'membershipId');
    // Loaded WITH the tenant filter: a membership id from another school must
    // not be found at all, let alone modified.
    const target = await prisma.tenantMembership.findFirst({
      where: { id: membershipId, tenantId: req.tenant!.id },
      select: { id: true, role: true, userId: true },
    });
    if (!target) return fail(res, 404, 'Not found');

    // An admin removing their own access would leave the school potentially
    // unadministered, and they cannot undo it afterwards.
    if (target.userId === req.user!.id) {
      return fail(res, 400, 'You cannot change your own role or status.');
    }
    // STUDENT is not reachable here: a student membership needs a profile, a
    // scope period and a login identifier, none of which this route creates.
    if (parsed.data.role === 'STUDENT') {
      return fail(res, 400, 'Use the roster to manage students.');
    }

    const updated = await prisma.tenantMembership.update({
      where: { id: membershipId },
      data: {
        ...(parsed.data.role ? { role: parsed.data.role } : {}),
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        ...(parsed.data.status === 'LEFT' ? { leftAt: new Date() } : {}),
      },
      select: { id: true, role: true, status: true },
    });

    // Losing access has to take effect immediately, not at session expiry.
    if (parsed.data.status && parsed.data.status !== 'ACTIVE') {
      await prisma.session.deleteMany({ where: { userId: target.userId } });
    }

    await writeAudit({
      action: parsed.data.role ? 'MEMBERSHIP_ROLE_CHANGED' : 'MEMBERSHIP_STATUS_CHANGED',
      tenantId: req.tenant!.id,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership!.id,
      targetUserId: target.userId,
      targetMembershipId: membershipId,
      metadata: { from: target.role, ...parsed.data },
    });

    ok(res, updated);
  }),
);

// ── Students ────────────────────────────────────────────────────────────────

/**
 * GET /api/v1/tenant-admin/students
 *
 * A school admin sees the whole roster; a teacher sees only their own
 * classrooms. Both go through the same route, and the difference is which
 * capability resolves — never a role comparison here.
 */
tenantAdminRouter.get(
  '/students',
  asyncHandler(async (req, res) => {
    const ctx = capabilityContext(req);
    const tenantId = req.tenant!.id;

    let membershipFilter: Record<string, unknown>;
    if (can(ctx, 'read:tenant-students')) {
      // A school admin: the whole roster, still bounded by tenantId below.
      membershipFilter = {};
    } else if (can(ctx, 'read:assigned-students')) {
      membershipFilter = {
        classroomEnrollment: {
          some: {
            tenantId,
            leftAt: null,
            classroom: { teachers: { some: { membershipId: req.membership!.id } } },
          },
        },
      };
    } else {
      return fail(res, 403, 'Forbidden');
    }

    const students = await prisma.tenantMembership.findMany({
      where: { tenantId, role: 'STUDENT', ...membershipFilter },
      orderBy: { joinedAt: 'desc' },
      take: 500,
      select: {
        id: true,
        status: true,
        joinedAt: true,
        user: {
          select: { id: true, name: true, mustChangePassword: true, credentialMode: true },
        },
        studentProfile: {
          select: {
            board: true,
            grade: true,
            section: true,
            admissionNumber: true,
            rollNumber: true,
            activatedAt: true,
          },
        },
        classroomEnrollment: {
          where: { leftAt: null },
          select: { classroom: { select: { id: true, name: true } } },
        },
      },
    });

    // Their login ID, resolved separately — a student may have several
    // identifiers over time and only the active one is shown.
    const identifiers = await prisma.tenantLoginIdentifier.findMany({
      where: { tenantId, active: true, userId: { in: students.map((s) => s.user.id) } },
      select: { userId: true, displayIdentifier: true },
    });
    const loginIdByUser = new Map(identifiers.map((i) => [i.userId, i.displayIdentifier]));

    ok(
      res,
      students.map((student) => ({
        membershipId: student.id,
        userId: student.user.id,
        name: student.user.name,
        status: student.status,
        joinedAt: student.joinedAt,
        loginId: loginIdByUser.get(student.user.id) ?? null,
        credentialMode: student.user.credentialMode,
        pendingPasswordChange: student.user.mustChangePassword,
        board: student.studentProfile?.board ?? null,
        grade: student.studentProfile?.grade ?? null,
        section: student.studentProfile?.section ?? null,
        admissionNumber: student.studentProfile?.admissionNumber ?? null,
        rollNumber: student.studentProfile?.rollNumber ?? null,
        activatedAt: student.studentProfile?.activatedAt ?? null,
        classrooms: student.classroomEnrollment.map((e) => e.classroom),
      })),
    );
  }),
);

/** POST /api/v1/tenant-admin/students */
tenantAdminRouter.post(
  '/students',
  requireCapability('create:student'),
  rateLimit({ windowMs: 60_000, max: 60, label: 'create-student', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = createStudentBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid student details.');
    }

    // A teacher may only create INTO a classroom they teach. The capability said
    // "teachers here may create students"; this says "and only in your own
    // class". Without it, an opted-in school's teachers could roster into any
    // class in the school.
    if (
      req.membership!.role === 'TEACHER' &&
      !(await staffOwnsClassroom(req.tenant!.id, req.membership!.id, parsed.data.classroomId))
    ) {
      return fail(res, 403, 'You can only add students to your own classes.');
    }

    // Tenant is part of the lookup: a classroom id from another school is not
    // found, rather than found and then rejected.
    const classroom = await prisma.classroom.findFirst({
      where: { id: parsed.data.classroomId, tenantId: req.tenant!.id, archivedAt: null },
      select: { id: true, board: true, grade: true, section: true },
    });
    if (!classroom) return fail(res, 404, 'Not found');

    try {
      const created = await createStudent({
        tenantId: req.tenant!.id,
        actor: actorOf(req),
        ...parsed.data,
        board: classroom.board,
        grade: classroom.grade,
        section: classroom.section ?? undefined,
      });
      ok(res, created, 201);
    } catch (err) {
      if (err instanceof ProvisioningError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

/**
 * POST /api/v1/tenant-admin/students/import — bulk roster import.
 *
 * Per-row results, not all-or-nothing: a 400-row paste with three duplicate roll
 * numbers should create 397 students and tell the admin about the three, rather
 * than reject the lot and make them find the problems by bisection.
 *
 * Each row goes through the SAME createStudent as a single create, so an
 * imported student is identical to a created one in every field.
 */
tenantAdminRouter.post(
  '/students/import',
  requireCapability('create:student'),
  rateLimit({ windowMs: 60 * 60_000, max: 10, label: 'import-students', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = bulkImportStudentsBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid import.');
    }

    const tenantId = req.tenant!.id;
    const year = await getActiveAcademicYear(prisma);

    // Every classroom the import names, resolved once. The code is matched
    // case-insensitively because it was retyped from a spreadsheet, and the
    // lookup is scoped to this tenant and year, so a code copied from another
    // school's sheet resolves to nothing rather than to their class.
    const codes = [
      ...new Set(parsed.data.students.map((row) => normalizeClassroomCode(row.classroomCode))),
    ];
    const classrooms = await prisma.classroom.findMany({
      where: { tenantId, academicYearId: year.id, code: { in: codes }, archivedAt: null },
      select: { id: true, code: true, board: true, grade: true, section: true },
    });
    const byCode = new Map(classrooms.map((classroom) => [classroom.code, classroom]));

    // A teacher may import only into their own classes. The capability said
    // "teachers here may create students"; this says "and only in your class".
    const teacherOwned =
      req.membership!.role === 'TEACHER'
        ? new Set(
            (
              await prisma.classroomTeacher.findMany({
                where: { tenantId, membershipId: req.membership!.id },
                select: { classroomId: true },
              })
            ).map((row) => row.classroomId),
          )
        : null;

    const created: { row: number; name: string; loginId: string; classroomCode: string }[] = [];
    const failed: { row: number; loginId: string; error: string }[] = [];

    for (const [index, student] of parsed.data.students.entries()) {
      const row = index + 1;
      const classroom = byCode.get(normalizeClassroomCode(student.classroomCode));
      if (!classroom) {
        failed.push({ row, loginId: student.loginId, error: 'No class with that code.' });
        continue;
      }
      if (teacherOwned && !teacherOwned.has(classroom.id)) {
        failed.push({ row, loginId: student.loginId, error: 'Not one of your classes.' });
        continue;
      }

      try {
        await createStudent({
          tenantId,
          actor: actorOf(req),
          name: student.name,
          loginId: student.loginId,
          password: student.password,
          // Read from the classroom, never from the row. The classroom is the
          // one place a student's cohort is stated, so it is the only place it
          // can be wrong.
          board: classroom.board,
          grade: classroom.grade,
          section: classroom.section ?? undefined,
          rollNumber: student.loginId,
          classroomId: classroom.id,
        });
        created.push({
          row,
          name: student.name,
          loginId: student.loginId,
          classroomCode: classroom.code,
        });
      } catch (err) {
        // Idempotent in effect: re-running an import after fixing three rows
        // re-reports the already-created ones as duplicates rather than
        // producing a second copy of each.
        failed.push({
          row,
          loginId: student.loginId,
          error: err instanceof ProvisioningError ? err.message : 'Could not create this student.',
        });
      }
    }

    await writeAudit({
      action: 'STUDENT_BULK_IMPORTED',
      tenantId,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership!.id,
      metadata: {
        attempted: parsed.data.students.length,
        created: created.length,
        failed: failed.length,
      },
    });

    logger.info('Roster import complete', {
      tenantId,
      created: created.length,
      failed: failed.length,
    });
    // Deliberately no passwords in the response: the admin chose them and
    // already has them. Echoing them back would put every credential in the
    // school into a browser tab and a response log.
    ok(res, { created, failed }, 201);
  }),
);

/** PATCH /api/v1/tenant-admin/students/:membershipId */
tenantAdminRouter.patch(
  '/students/:membershipId',
  requireCapability('update:student'),
  asyncHandler(async (req, res) => {
    const parsed = updateStudentBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid student details.');

    const membershipId = param(req, 'membershipId');
    const target = await prisma.tenantMembership.findFirst({
      where: { id: membershipId, tenantId: req.tenant!.id, role: 'STUDENT' },
      select: { id: true, userId: true, studentProfile: { select: { board: true, grade: true } } },
    });
    if (!target) return fail(res, 404, 'Not found');

    if (
      req.membership!.role === 'TEACHER' &&
      !(await staffTeachesStudent(req.tenant!.id, req.membership!.id, target.userId))
    ) {
      return fail(res, 403, 'You can only edit students in your own classes.');
    }

    const { name, board, grade, ...profile } = parsed.data;

    await prisma.$transaction(async (tx) => {
      if (name) await tx.user.update({ where: { id: target.userId }, data: { name } });

      const changingScope =
        (board && board !== target.studentProfile?.board) ||
        (grade && grade !== target.studentProfile?.grade);

      await tx.studentMembershipProfile.update({
        where: { membershipId },
        data: {
          ...profile,
          ...(board ? { board } : {}),
          ...(grade ? { grade } : {}),
        },
      });

      // A staff-driven promotion closes the old period and opens a new one, the
      // same way a student's own scope change does — otherwise the student's
      // academic history would show a single period that silently changed grade.
      if (changingScope && board && grade) {
        await tx.studentScopePeriod.updateMany({
          where: { membershipId, endedAt: null },
          data: { endedAt: new Date() },
        });
        await tx.studentScopePeriod.create({
          data: {
            tenantId: req.tenant!.id,
            membershipId,
            board,
            grade,
            reason: 'PROGRESSION',
          },
        });
      }
    });

    await writeAudit({
      action: 'MEMBERSHIP_ROLE_CHANGED',
      tenantId: req.tenant!.id,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership!.id,
      targetUserId: target.userId,
      targetMembershipId: membershipId,
      metadata: { fields: Object.keys(parsed.data) },
    });

    ok(res, { updated: true });
  }),
);

/**
 * POST /api/v1/tenant-admin/staff/:membershipId/reset-password
 *
 * A school admin issuing a new temporary password to one of their own teachers or
 * counsellors.
 *
 * This deliberately reverses an earlier decision, and the reason it was made is
 * still true: staff credentials are SELF_MANAGED, and an admin who can reset a
 * colleague's password can take over an account with authority over student data.
 * `mayTenantResetCredential()` still refuses every self-managed account, which is
 * why this route does not call it — the check would always fail. What makes the
 * trade acceptable is the narrowness enforced below, not the capability alone:
 *
 *   1. capability — SCHOOL_ADMIN only, never a teacher;
 *   2. the target is a TEACHER or COUNSELLOR in THIS tenant. Not a fellow
 *      SCHOOL_ADMIN (a peer, not a subordinate), not a student (that is the
 *      roster route, which has its own ownership rules), and not a platform
 *      operator;
 *   3. the membership is re-loaded WITH `tenantId`, so a leaked id from another
 *      school is never found at all;
 *   4. every reset writes an audit event naming actor and target.
 *
 * A locked-out school admin is NOT resolvable here by design. That is the one case
 * a school cannot fix for itself, and it goes to the platform support path.
 */
tenantAdminRouter.post(
  '/staff/:membershipId/reset-password',
  requireCapability('reset:staff-credential'),
  rateLimit({ windowMs: 60_000, max: 10, label: 'reset-staff', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = resetStudentCredentialBody.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 'Invalid request.');

    const membership = await prisma.tenantMembership.findFirst({
      where: {
        id: param(req, 'membershipId'),
        tenantId: req.tenant!.id,
        role: { in: ['TEACHER', 'COUNSELLOR'] },
      },
      select: { id: true, userId: true, role: true, user: { select: { platformRole: true } } },
    });
    if (!membership) return fail(res, 404, 'Not found');

    // A platform operator's credential is never a school's to reset, whatever
    // membership they happen to hold here.
    if (membership.user.platformRole !== 'USER') return fail(res, 403, 'Not permitted.');
    if (membership.userId === req.user!.id) {
      return fail(res, 400, 'Change your own password from settings instead.');
    }

    const result = await resetCredential({
      tenantId: req.tenant!.id,
      actor: actorOf(req),
      targetUserId: membership.userId,
      reason: parsed.data.reason,
    });

    ok(res, { temporaryPassword: result.temporaryPassword });
  }),
);

/**
 * POST /api/v1/tenant-admin/students/:membershipId/reset-password
 *
 * Four independent checks, and all four have to pass:
 *   1. capability — this role may reset credentials in this tenant at all;
 *   2. roster — a teacher may only reset their own students;
 *   3. credential ownership — the target is TENANT_MANAGED by THIS tenant, is a
 *      student, and is not staff or a platform operator;
 *   4. rate limit.
 */
tenantAdminRouter.post(
  '/students/:membershipId/reset-password',
  requireCapability('reset:student-credential'),
  rateLimit({ windowMs: 60_000, max: 20, label: 'reset-student', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = resetStudentCredentialBody.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 'Invalid request.');

    const membershipId = param(req, 'membershipId');
    const target = await prisma.tenantMembership.findFirst({
      where: { id: membershipId, tenantId: req.tenant!.id, role: 'STUDENT' },
      select: { id: true, userId: true },
    });
    if (!target) return fail(res, 404, 'Not found');

    if (
      req.membership!.role === 'TEACHER' &&
      !(await staffTeachesStudent(req.tenant!.id, req.membership!.id, target.userId))
    ) {
      return fail(res, 403, 'You can only reset passwords for students in your own classes.');
    }

    const allowed = await mayTenantResetCredential(req.tenant!.id, target.userId);
    if (!allowed.allowed) {
      logger.warn('Credential reset refused', {
        tenantId: req.tenant!.id,
        targetUserId: target.userId,
        reason: allowed.reason,
      });
      return fail(
        res,
        403,
        allowed.reason === 'self_managed'
          ? 'This student manages their own password. Ask them to use “Forgot password”.'
          : 'This account’s password cannot be reset from here.',
      );
    }

    const result = await resetCredential({
      tenantId: req.tenant!.id,
      actor: actorOf(req),
      targetUserId: target.userId,
      reason: parsed.data.reason,
    });

    // Returned once. Never stored in plaintext, never re-readable.
    ok(res, result);
  }),
);

// ── Curriculum selection ────────────────────────────────────────────────────
//
// A school does not author curriculum, it selects from CWY's. These two routes
// are what every other tenant-facing dropdown reads: a board·grade the school
// has not selected cannot be given a classroom, a teacher or a student, and the
// absence propagates instead of being re-checked on each screen.

/** GET /api/v1/tenant-admin/curriculum — what this school currently runs. */
tenantAdminRouter.get(
  '/curriculum',
  asyncHandler(async (req, res) => {
    const tenantId = req.tenant!.id;
    const year = await getActiveAcademicYear(prisma);

    const [grades, chapters] = await Promise.all([
      prisma.tenantGradeOffering.findMany({
        where: { tenantId, academicYearId: year.id },
        select: { board: true, grade: true },
        orderBy: [{ board: 'asc' }, { grade: 'asc' }],
      }),
      prisma.tenantChapterOffering.findMany({
        where: { tenantId, topic: { subject: { academicYearId: year.id } } },
        select: { topicId: true },
      }),
    ]);

    ok(res, {
      academicYear: year,
      grades,
      chapterIds: chapters.map((chapter) => chapter.topicId),
    });
  }),
);

/**
 * PUT /api/v1/tenant-admin/curriculum — replace the selection.
 *
 * Replace-in-full, like every other "the form knows the whole answer" write
 * here. Scoped to the active year on both sides, so submitting this year's
 * selection cannot clear last year's record of what the school taught.
 */
tenantAdminRouter.put(
  '/curriculum',
  requireCapability('select:curriculum'),
  asyncHandler(async (req, res) => {
    const parsed = curriculumSelectionBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid curriculum selection.');

    const tenantId = req.tenant!.id;
    const year = await getActiveAcademicYear(prisma);

    // Chapters are filtered to ones that actually exist in this year's tree. An
    // unfiltered createMany would fail the whole request on a single stale id
    // from a form left open across a syllabus edit.
    const chapters = await prisma.topic.findMany({
      where: {
        id: { in: parsed.data.chapterIds },
        subject: { academicYearId: year.id },
      },
      select: { id: true, subject: { select: { board: true, grade: true } } },
    });

    // A chapter can only be offered inside a board·grade the school also
    // offers. Otherwise unticking a grade would leave its chapters selected and
    // silently reachable through a query that only joins on the chapter.
    const offeredCohorts = new Set(
      parsed.data.grades.map((entry) => `${entry.board}:${entry.grade}`),
    );
    const keptChapters = chapters.filter((chapter) =>
      offeredCohorts.has(`${chapter.subject.board}:${chapter.subject.grade}`),
    );

    await prisma.$transaction(async (tx) => {
      await tx.tenantGradeOffering.deleteMany({ where: { tenantId, academicYearId: year.id } });
      if (parsed.data.grades.length > 0) {
        await tx.tenantGradeOffering.createMany({
          data: parsed.data.grades.map((entry) => ({
            tenantId,
            academicYearId: year.id,
            board: entry.board,
            grade: entry.grade,
          })),
          skipDuplicates: true,
        });
      }

      await tx.tenantChapterOffering.deleteMany({
        where: { tenantId, topic: { subject: { academicYearId: year.id } } },
      });
      if (keptChapters.length > 0) {
        await tx.tenantChapterOffering.createMany({
          data: keptChapters.map((chapter) => ({ tenantId, topicId: chapter.id })),
          skipDuplicates: true,
        });
      }
    });

    await writeAudit({
      action: 'TENANT_UPDATED',
      tenantId,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership!.id,
      metadata: {
        academicYear: year.label,
        gradeCount: parsed.data.grades.length,
        chapterCount: keptChapters.length,
      },
    });

    ok(res, { gradeCount: parsed.data.grades.length, chapterCount: keptChapters.length });
  }),
);

// ── Classrooms ──────────────────────────────────────────────────────────────

/** GET /api/v1/tenant-admin/classrooms */
tenantAdminRouter.get(
  '/classrooms',
  asyncHandler(async (req, res) => {
    const ctx = capabilityContext(req);
    const tenantId = req.tenant!.id;

    // A teacher sees the classes they teach; an admin sees all of them.
    const scope = can(ctx, 'manage:classrooms')
      ? {}
      : { teachers: { some: { membershipId: req.membership!.id } } };

    const classrooms = await prisma.classroom.findMany({
      where: { tenantId, archivedAt: null, ...scope },
      orderBy: [{ grade: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        board: true,
        grade: true,
        section: true,
        academicYear: { select: { id: true, label: true } },
        _count: { select: { enrollments: true } },
        // The scope rows ARE the teacher list: a teacher is on this class
        // because they hold a subject in it, not as a separate fact.
        teacherScope: {
          select: {
            membershipId: true,
            subjectId: true,
            unitId: true,
            subject: { select: { name: true } },
            unit: { select: { name: true } },
            membership: { select: { user: { select: { name: true } } } },
          },
        },
      },
    });

    ok(
      res,
      classrooms.map((classroom) => ({
        id: classroom.id,
        code: classroom.code,
        name: classroom.name,
        board: classroom.board,
        grade: classroom.grade,
        section: classroom.section,
        academicYear: classroom.academicYear,
        studentCount: classroom._count.enrollments,
        teacherCount: new Set(classroom.teacherScope.map((s) => s.membershipId)).size,
        scope: classroom.teacherScope.map((s) => ({
          membershipId: s.membershipId,
          teacherName: s.membership.user.name,
          subjectId: s.subjectId,
          subjectName: s.subject.name,
          unitId: s.unitId,
          // Null unit is the whole subject — the UI says so rather than
          // showing a blank cell.
          unitName: s.unit?.name ?? null,
        })),
      })),
    );
  }),
);

/** POST /api/v1/tenant-admin/classrooms */
tenantAdminRouter.post(
  '/classrooms',
  requireCapability('manage:classrooms'),
  asyncHandler(async (req, res) => {
    const parsed = createClassroomBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid class details.');
    }

    const { board, grade, section } = parsed.data;

    // A class can only exist in a board·grade the school actually offers. The
    // absence propagates from the curriculum selection instead of being
    // re-litigated on every screen that shows a grade.
    const year = await getActiveAcademicYear(prisma);
    const offered = await prisma.tenantGradeOffering.findUnique({
      where: {
        tenantId_academicYearId_board_grade: {
          tenantId: req.tenant!.id,
          academicYearId: year.id,
          board,
          grade,
        },
      },
      select: { id: true },
    });
    if (!offered) {
      return fail(res, 400, 'Add that board and grade to your curriculum before creating a class.');
    }

    const code = classroomCode(board, grade, section);
    const existing = await prisma.classroom.findUnique({
      where: {
        tenantId_academicYearId_code: {
          tenantId: req.tenant!.id,
          academicYearId: year.id,
          code,
        },
      },
      select: { id: true },
    });
    if (existing) return fail(res, 409, 'That class already exists this year.');

    const classroom = await prisma.classroom.create({
      data: {
        tenantId: req.tenant!.id,
        academicYearId: year.id,
        code,
        name: classroomName(board, grade, section),
        board,
        grade,
        section: section ?? null,
      },
      select: { id: true, code: true, name: true, board: true, grade: true, section: true },
    });

    await writeAudit({
      action: 'CLASSROOM_CREATED',
      tenantId: req.tenant!.id,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership!.id,
      targetResourceId: classroom.id,
      metadata: { code: classroom.code, board: classroom.board, grade: classroom.grade },
    });

    ok(res, classroom, 201);
  }),
);

/**
 * PUT /api/v1/tenant-admin/classrooms/:classroomId/teachers
 *
 * Who teaches this class, and WHAT. One row per (teacher, subject, unit); a null
 * unit means the whole subject, which is not the same as listing every unit —
 * "all of Mathematics" has to keep meaning all of it when next year's syllabus
 * adds one.
 *
 * Replace-in-full rather than diff: the form submits the complete intended set,
 * and a diff would need the client's view of current state to be fresh, which on
 * a page someone left open it is not.
 */
tenantAdminRouter.put(
  '/classrooms/:classroomId/teachers',
  requireCapability('manage:classrooms'),
  asyncHandler(async (req, res) => {
    const parsed = classroomTeacherScopeBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid assignment.');

    const classroomId = param(req, 'classroomId');
    const tenantId = req.tenant!.id;
    // Tenant is part of the lookup, not a check afterwards: a classroom id from
    // another school is never found at all.
    const classroom = await prisma.classroom.findFirst({
      where: { id: classroomId, tenantId },
      select: { id: true, board: true, grade: true, academicYearId: true },
    });
    if (!classroom) return fail(res, 404, 'Not found');

    // Every membership must be staff IN THIS TENANT. Filtering rather than
    // trusting the ids is what stops a crafted request assigning a teacher from
    // another school — which would hand them this school's entire roster.
    const staff = await prisma.tenantMembership.findMany({
      where: {
        id: { in: parsed.data.scopes.map((scope) => scope.membershipId) },
        tenantId,
        role: { in: ['TEACHER', 'COUNSELLOR'] },
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    const staffIds = new Set(staff.map((member) => member.id));

    // A subject must belong to this classroom's own cohort and year. Without
    // this a teacher could be scoped to Class 12 Mathematics inside a Class 10
    // classroom, and every downstream "may they read this paper" check would
    // agree with it.
    const subjects = await prisma.subject.findMany({
      where: {
        id: { in: parsed.data.scopes.map((scope) => scope.subjectId) },
        academicYearId: classroom.academicYearId,
        board: classroom.board,
        grade: classroom.grade,
      },
      select: { id: true },
    });
    const subjectIds = new Set(subjects.map((subject) => subject.id));

    // A unit must sit under the subject it is paired with, for the same reason.
    const unitIds = parsed.data.scopes
      .map((scope) => scope.unitId)
      .filter((unitId): unitId is string => Boolean(unitId));
    const units = await prisma.unit.findMany({
      where: { id: { in: unitIds }, subjectId: { in: [...subjectIds] } },
      select: { id: true, subjectId: true },
    });
    const unitSubject = new Map(units.map((unit) => [unit.id, unit.subjectId]));

    const valid = parsed.data.scopes.filter(
      (scope) =>
        staffIds.has(scope.membershipId) &&
        subjectIds.has(scope.subjectId) &&
        (scope.unitId === null || unitSubject.get(scope.unitId) === scope.subjectId),
    );

    // "All of Mathematics" absorbs "Algebra". Holding both says nothing the
    // first does not, and the pair reads as a narrower scope than it is — the
    // unit rows look like the answer to "which parts", when the null row has
    // already answered "all of them". Normalized here rather than in the form,
    // because the API is what the next client will call too.
    const wholeSubject = new Set(
      valid
        .filter((scope) => scope.unitId === null)
        .map((scope) => `${scope.membershipId}:${scope.subjectId}`),
    );
    // Deduplicated here as well, and not by `skipDuplicates`: the unique index
    // does not constrain the whole-subject rows at all, because Postgres treats
    // their NULL unit as distinct from every other NULL. Two identical
    // "all of Mathematics" rows would both insert and both render.
    const rows = [
      ...new Map(
        valid
          .filter(
            (scope) =>
              scope.unitId === null ||
              !wholeSubject.has(`${scope.membershipId}:${scope.subjectId}`),
          )
          .map((scope) => [
            `${scope.membershipId}:${scope.subjectId}:${scope.unitId ?? 'ALL'}`,
            scope,
          ]),
      ).values(),
    ];

    await prisma.$transaction(async (tx) => {
      await tx.classroomTeacherScope.deleteMany({ where: { classroomId } });
      if (rows.length > 0) {
        await tx.classroomTeacherScope.createMany({
          data: rows.map((scope) => ({
            tenantId,
            classroomId,
            membershipId: scope.membershipId,
            subjectId: scope.subjectId,
            unitId: scope.unitId,
          })),
          skipDuplicates: true,
        });
      }

      // ClassroomTeacher is the coarse "is on this class at all" row that
      // roster reads join through. It is DERIVED from the scope above rather
      // than sent separately, so the two cannot disagree about who teaches here.
      const assigned = [...new Set(rows.map((scope) => scope.membershipId))];
      await tx.classroomTeacher.deleteMany({
        where: { classroomId, membershipId: { notIn: assigned.length > 0 ? assigned : [''] } },
      });
      if (assigned.length > 0) {
        await tx.classroomTeacher.createMany({
          data: assigned.map((membershipId) => ({ classroomId, membershipId, tenantId })),
          skipDuplicates: true,
        });
      }
    });

    await writeAudit({
      action: 'CLASSROOM_ASSIGNED',
      tenantId,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership!.id,
      targetResourceId: classroomId,
      metadata: {
        teacherCount: new Set(rows.map((scope) => scope.membershipId)).size,
        scopeCount: rows.length,
        rejected: parsed.data.scopes.length - valid.length,
        absorbed: valid.length - rows.length,
      },
    });

    ok(res, { scopeCount: rows.length, rejected: parsed.data.scopes.length - valid.length });
  }),
);

/** POST /api/v1/tenant-admin/classrooms/:classroomId/enroll */
tenantAdminRouter.post(
  '/classrooms/:classroomId/enroll',
  requireCapability('manage:classrooms'),
  asyncHandler(async (req, res) => {
    const parsed = classroomEnrollBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid enrolment.');

    const classroomId = param(req, 'classroomId');
    const classroom = await prisma.classroom.findFirst({
      where: { id: classroomId, tenantId: req.tenant!.id },
      select: { id: true },
    });
    if (!classroom) return fail(res, 404, 'Not found');

    const students = await prisma.tenantMembership.findMany({
      where: {
        id: { in: parsed.data.membershipIds },
        tenantId: req.tenant!.id,
        role: 'STUDENT',
        status: 'ACTIVE',
      },
      select: { id: true },
    });

    // Idempotent: re-submitting the same list re-enrols nobody twice.
    await prisma.classroomEnrollment.createMany({
      data: students.map((student) => ({
        classroomId,
        membershipId: student.id,
        tenantId: req.tenant!.id,
      })),
      skipDuplicates: true,
    });

    await writeAudit({
      action: 'CLASSROOM_ENROLLED',
      tenantId: req.tenant!.id,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership!.id,
      targetResourceId: classroomId,
      metadata: { studentCount: students.length },
    });

    ok(res, { enrolled: students.length });
  }),
);

// ── Audit ───────────────────────────────────────────────────────────────────

/** GET /api/v1/tenant-admin/audit */
tenantAdminRouter.get(
  '/audit',
  requireCapability('read:audit-log'),
  asyncHandler(async (req, res) => {
    const parsed = auditLogQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid filter.');

    const { limit, cursor, action, targetUserId } = parsed.data;

    const rows = await prisma.tenantAuditLog.findMany({
      // Bounded to this tenant. An audit log is a record of who did what to
      // whom, so an unscoped read here would be one of the most revealing
      // possible leaks.
      where: {
        tenantId: req.tenant!.id,
        ...(action ? { action: action as never } : {}),
        ...(targetUserId ? { targetUserId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        action: true,
        createdAt: true,
        metadata: true,
        actorUser: { select: { id: true, name: true } },
        targetUser: { select: { id: true, name: true } },
      },
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    ok(res, {
      entries: page,
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
    });
  }),
);
