import { Router } from 'express';
import { academicYearOfTenant, prisma, type Prisma } from '@cwy/db';
import { logger, normalizeClassroomCode } from '@cwy/config';
import {
  auditLogQuery,
  bulkImportStaffBody,
  bulkImportStudentsBody,
  classTeacherBody,
  classroomEnrollBody,
  classroomTeacherScopeBody,
  createClassroomBody,
  curriculumSelectionBody,
  createStaffBody,
  createStudentBody,
  moveStudentsBody,
  resetStudentCredentialBody,
  studentStatusBody,
  teacherClassesBody,
  tenantStudentsQuery,
  updateMembershipBody,
  updateStudentBody,
  updateTenantBody,
} from '@cwy/config/contracts';
import type {
  ClassroomOptionDTO,
  ClassroomStudentDTO,
  CreatedStudentDTO,
  MoveStudentsResultDTO,
  CurriculumSelectionDTO,
  RosterImportResultDTO,
  StaffImportResultDTO,
  TenantStaffMemberDTO,
} from '@cwy/config/contracts';
import {
  ARCHIVED_CLASS,
  ClassroomError,
  assertTeachable,
  boardsOfSchool,
  can,
  classTeacherClassroomIds,
  createClassroom,
  cancelClassMoveHold,
  holdClassMove,
  isClassTeacherOfStudent,
  liveSittingInClasses,
  placeStudentInClassroom,
  listClassrooms,
  mayTenantResetCredential,
  replaceClassroomTeacherScope,
  resolveTeacherClasses,
  setClassTeacher,
  staffTeachesStudent,
  studentTemporaryPassword,
  writeAudit,
  writeTeacherClasses,
} from '@cwy/core';
import {
  capabilityContext,
  requireAuth,
  requireCapability,
  requireTenantContextOrSupport,
} from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { importStudent } from '../lib/importStudent';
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

export const tenantAdminRouter: Router = Router();

tenantAdminRouter.use(requireAuth, requireTenantContextOrSupport);

function actorOf(req: Parameters<typeof requireAuth>[0]): ActorContext {
  return {
    userId: req.user!.id,
    membershipId: req.membership?.id ?? null,
    requestId: (req.headers['x-request-id'] as string | undefined) ?? null,
  };
}

type Req = Parameters<typeof requireAuth>[0];

function actsSchoolWide(req: Req): boolean {
  return can(capabilityContext(req), 'manage:classrooms');
}

const PROTECTED_BY_CWY =
  'This account was added by CWY, so only CWY can suspend, remove, re-role or reset it. Contact CWY support.';

function protectedFromCaller(req: Req, target: { provisionedByPlatform: boolean }): boolean {
  return target.provisionedByPlatform && req.supportAccess !== true;
}

async function rosterableClassrooms(req: Req): Promise<'all' | Set<string> | null> {
  const ctx = capabilityContext(req);
  const viaPolicy = can(ctx, 'create:student');
  const viaClassTeacher = can(ctx, 'manage:class-roster');
  if (!viaPolicy && !viaClassTeacher) return null;
  if (viaPolicy && actsSchoolWide(req)) return 'all';

  const tenantId = req.tenant!.id;
  const membershipId = req.membership?.id;
  if (!membershipId) return null;

  const rooms = new Set<string>();
  if (viaPolicy) {
    const onClass = await prisma.classroom.findMany({
      where: {
        tenantId,
        archivedAt: null,
        OR: [
          { teacherScope: { some: { tenantId, membershipId } } },
          { classTeacherMembershipId: membershipId },
        ],
      },
      select: { id: true },
    });
    for (const room of onClass) rooms.add(room.id);
  }
  if (viaClassTeacher) {
    for (const id of await classTeacherClassroomIds(tenantId, membershipId)) rooms.add(id);
  }
  return rooms;
}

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
      logoUrl: tenant.logoUrl,
      themeColor: tenant.themeColor,
    });
  }),
);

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
        logoUrl: true,
        themeColor: true,
      },
    });

    await writeAudit({
      action: 'TENANT_UPDATED',
      tenantId: req.tenant!.id,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership?.id ?? null,
      metadata: { fields: Object.keys(parsed.data) },
    });

    ok(res, updated);
  }),
);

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
        provisionedByPlatform: true,
        user: { select: { id: true, name: true, email: true, mustChangePassword: true } },
        classroomScope: {
          where: { classroom: { archivedAt: null } },
          orderBy: [{ classroom: { code: 'asc' } }, { subject: { name: 'asc' } }],
          select: {
            classroomId: true,
            classroom: { select: { name: true } },
            subject: { select: { id: true, name: true } },
            unit: { select: { id: true, name: true } },
          },
        },
        classTeacherOf: {
          where: { archivedAt: null },
          select: { id: true, name: true },
          orderBy: { code: 'asc' },
        },
      },
    });

    ok(
      res,
      staff.map((member): TenantStaffMemberDTO => ({
        membershipId: member.id,
        userId: member.user.id,
        name: member.user.name,
        email: member.user.email,
        role: member.role,
        status: member.status,
        joinedAt: member.joinedAt.toISOString(),
        pendingPasswordChange: member.user.mustChangePassword,
        subjects: [...new Set(member.classroomScope.map((a) => a.subject.name))],
        classroomCount: new Set(member.classroomScope.map((a) => a.classroomId)).size,
        provisionedByPlatform: member.provisionedByPlatform,
        manageable: member.user.id !== req.user!.id && !protectedFromCaller(req, member),
        classTeacherOf: member.classTeacherOf,
        assignments: member.classroomScope.map((a) => ({
          classroomId: a.classroomId,
          classroomName: a.classroom.name,
          subjectId: a.subject.id,
          subjectName: a.subject.name,
          unitId: a.unit?.id ?? null,
          unitName: a.unit?.name ?? null,
        })),
      })),
    );
  }),
);

tenantAdminRouter.post(
  '/staff',
  requireCapability('create:staff'),
  rateLimit({ windowMs: 60_000, max: 20, label: 'create-staff', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = createStaffBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid staff details.');
    }

    const { assignments, classTeacherOf, ...staff } = parsed.data;
    try {
      const created = await createStaff({
        tenantId: req.tenant!.id,
        actor: actorOf(req),
        ...staff,
        provisionedByPlatform: req.supportAccess === true,
        classes:
          assignments?.length || classTeacherOf
            ? { assignments: assignments ?? [], classTeacherOf: classTeacherOf ?? undefined }
            : undefined,
      });
      ok(res, created, 201);
    } catch (err) {
      if (err instanceof ProvisioningError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

const subjectNameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

tenantAdminRouter.post(
  '/staff/import',
  requireCapability('create:staff'),
  rateLimit({ windowMs: 60 * 60_000, max: 10, label: 'import-staff', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = bulkImportStaffBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid import.');
    }
    const tenantId = req.tenant!.id;
    const year = await academicYearOfTenant(prisma, tenantId);

    const codes = [
      ...new Set(
        parsed.data.staff.flatMap((row) =>
          row.classroomCode ? [normalizeClassroomCode(row.classroomCode)] : [],
        ),
      ),
    ];
    const classrooms = await prisma.classroom.findMany({
      where: { tenantId, academicYearId: year.id, code: { in: codes }, archivedAt: null },
      select: { id: true, code: true, name: true, board: true, grade: true, academicYearId: true },
    });
    const byCode = new Map(classrooms.map((room) => [room.code, room]));
    const cohorts = [...new Map(classrooms.map((r) => [`${r.board}:${r.grade}`, r])).values()];
    const subjects = cohorts.length
      ? await prisma.subject.findMany({
          where: {
            academicYearId: year.id,
            OR: cohorts.map((room) => ({ board: room.board, grade: room.grade })),
            AND: [{ OR: [{ ownerTenantId: null }, { ownerTenantId: tenantId }] }],
          },
          select: { id: true, name: true, board: true, grade: true },
        })
      : [];
    const subjectIn = new Map(
      subjects.map((subject) => [
        `${subject.board}:${subject.grade}:${subjectNameKey(subject.name)}`,
        subject.id,
      ]),
    );

    const people = new Map<string, { rows: number[]; lines: typeof parsed.data.staff }>();
    for (const [index, row] of parsed.data.staff.entries()) {
      const key = row.email.trim().toLowerCase();
      const person = people.get(key) ?? { rows: [], lines: [] };
      person.rows.push(index + 1);
      person.lines.push(row);
      people.set(key, person);
    }

    const created: StaffImportResultDTO['created'] = [];
    const failed: StaffImportResultDTO['failed'] = [];

    for (const [email, { rows, lines }] of people) {
      const first = lines[0]!;
      const who = { rows, name: first.name, email };
      const refuse = (error: string) => failed.push({ ...who, error });

      if (new Set(lines.map((line) => line.role)).size > 1) {
        refuse('These rows give the same person two different roles.');
        continue;
      }

      const assignments = new Map<string, { classroomId: string; subjectId: string }>();
      const classTeacherRooms = new Set<string>();
      let problem: string | null = null;
      for (const line of lines) {
        if (!line.classroomCode) continue;
        const room = byCode.get(normalizeClassroomCode(line.classroomCode));
        if (!room) {
          problem = `No class with the code “${line.classroomCode}”.`;
          break;
        }
        for (const name of line.subjects) {
          const subjectId = subjectIn.get(`${room.board}:${room.grade}:${subjectNameKey(name)}`);
          if (!subjectId) {
            problem = `“${name}” is not a subject taught in ${room.name}.`;
            break;
          }
          assignments.set(`${room.id}:${subjectId}`, { classroomId: room.id, subjectId });
        }
        if (problem) break;
        if (line.classTeacher) classTeacherRooms.add(room.id);
      }
      if (problem) {
        refuse(problem);
        continue;
      }
      if (classTeacherRooms.size > 1) {
        refuse('A teacher can be class teacher of one class only.');
        continue;
      }
      const classTeacherOf = [...classTeacherRooms][0] ?? null;

      try {
        const result = await createStaff({
          tenantId,
          actor: actorOf(req),
          name: first.name,
          email,
          role: first.role,
          provisionedByPlatform: req.supportAccess === true,
          classes:
            assignments.size || classTeacherOf
              ? {
                  assignments: [...assignments.values()].map((a) => ({ ...a, unitIds: null })),
                  classTeacherOf: classTeacherOf ?? undefined,
                }
              : undefined,
        });
        created.push({
          ...who,
          role: first.role,
          temporaryPassword: result.temporaryPassword,
          scopeCount: assignments.size,
          classTeacherOf: classTeacherOf
            ? (classrooms.find((room) => room.id === classTeacherOf)?.name ?? null)
            : null,
        });
      } catch (err) {
        refuse(err instanceof ProvisioningError ? err.message : 'Could not add this person.');
      }
    }

    logger.info('Staff import complete', {
      tenantId,
      rows: parsed.data.staff.length,
      created: created.length,
      failed: failed.length,
    });
    ok(res, { created, failed } satisfies StaffImportResultDTO, 201);
  }),
);

tenantAdminRouter.patch(
  '/staff/:membershipId',
  requireCapability('manage:memberships'),
  asyncHandler(async (req, res) => {
    const parsed = updateMembershipBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid change.');
    }

    const membershipId = param(req, 'membershipId');
    const target = await prisma.tenantMembership.findFirst({
      where: {
        id: membershipId,
        tenantId: req.tenant!.id,
        role: { in: ['SCHOOL_ADMIN', 'TEACHER', 'COUNSELLOR'] },
      },
      select: { id: true, role: true, userId: true, provisionedByPlatform: true },
    });
    if (!target) return fail(res, 404, 'Not found');

    if (target.userId === req.user!.id) {
      return fail(res, 400, 'You cannot change your own role or status.');
    }
    if (protectedFromCaller(req, target)) return fail(res, 403, PROTECTED_BY_CWY);

    const updated = await prisma.tenantMembership.update({
      where: { id: membershipId },
      data: {
        ...(parsed.data.role ? { role: parsed.data.role } : {}),
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        ...(parsed.data.status === 'LEFT' ? { leftAt: new Date() } : {}),
      },
      select: { id: true, role: true, status: true },
    });

    if (parsed.data.status && parsed.data.status !== 'ACTIVE') {
      await prisma.session.deleteMany({ where: { userId: target.userId } });
    }

    await writeAudit({
      action: parsed.data.role ? 'MEMBERSHIP_ROLE_CHANGED' : 'MEMBERSHIP_STATUS_CHANGED',
      tenantId: req.tenant!.id,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership?.id ?? null,
      targetUserId: target.userId,
      targetMembershipId: membershipId,
      metadata: { from: target.role, ...parsed.data },
    });

    ok(res, updated);
  }),
);

tenantAdminRouter.put(
  '/staff/:membershipId/classes',
  requireCapability('manage:classrooms'),
  asyncHandler(async (req, res) => {
    const parsed = teacherClassesBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid classes.');
    }
    const tenantId = req.tenant!.id;
    const membershipId = param(req, 'membershipId');

    try {
      await assertTeachable(prisma, tenantId, membershipId, {
        asClassTeacher: parsed.data.classTeacherOf !== null,
      });
      const resolved = await resolveTeacherClasses(prisma, tenantId, parsed.data);
      const written = await prisma.$transaction((tx) =>
        writeTeacherClasses(tx, { tenantId, membershipId, resolved, mode: 'replace' }),
      );

      await writeAudit({
        action: 'CLASSROOM_ASSIGNED',
        tenantId,
        actorUserId: req.user!.id,
        actorMembershipId: req.membership?.id ?? null,
        targetMembershipId: membershipId,
        metadata: {
          scopeCount: written.scopeCount,
          classTeacherOf: written.classTeacherOf ?? null,
        },
      });

      ok(res, { scopeCount: written.scopeCount, classTeacherOf: written.classTeacherOf ?? null });
    } catch (err) {
      if (err instanceof ClassroomError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

tenantAdminRouter.get(
  '/students',
  asyncHandler(async (req, res) => {
    const ctx = capabilityContext(req);
    const tenantId = req.tenant!.id;

    const query = tenantStudentsQuery.safeParse(req.query);
    if (!query.success) return fail(res, 400, 'Invalid filter.');
    const { q, classroomId, limit, cursor } = query.data;

    let membershipFilter: Prisma.TenantMembershipWhereInput;
    if (can(ctx, 'read:tenant-students')) {
      membershipFilter = {};
    } else if (can(ctx, 'read:assigned-students')) {
      membershipFilter = {
        classroomEnrollment: {
          some: {
            tenantId,
            leftAt: null,
            classroom: {
              OR: [
                { teacherScope: { some: { membershipId: req.membership!.id } } },
                { classTeacherMembershipId: req.membership!.id },
              ],
            },
          },
        },
      };
    } else {
      return fail(res, 403, 'Forbidden');
    }

    const filters: Prisma.TenantMembershipWhereInput[] = [membershipFilter];
    if (classroomId) {
      filters.push({ classroomEnrollment: { some: { tenantId, classroomId, leftAt: null } } });
    }
    if (q) {
      filters.push({
        user: {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            {
              loginIdentifiers: {
                some: {
                  tenantId,
                  active: true,
                  displayIdentifier: { contains: q, mode: 'insensitive' },
                },
              },
            },
          ],
        },
      });
    }

    const rows = await prisma.tenantMembership.findMany({
      where: { tenantId, role: 'STUDENT', AND: filters },
      orderBy: [{ joinedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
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
        classMoveHold: {
          select: { appliedAt: true, effectiveAt: true, toClassroom: { select: { name: true } } },
        },
      },
    });
    const students = rows.slice(0, limit);
    const nextCursor = rows.length > limit ? (students[students.length - 1]?.id ?? null) : null;

    const identifiers = await prisma.tenantLoginIdentifier.findMany({
      where: { tenantId, active: true, userId: { in: students.map((s) => s.user.id) } },
      select: { userId: true, displayIdentifier: true },
    });
    const loginIdByUser = new Map(identifiers.map((i) => [i.userId, i.displayIdentifier]));

    ok(res, {
      nextCursor,
      students: students.map((student) => ({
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
        pendingMove:
          student.classMoveHold && !student.classMoveHold.appliedAt
            ? {
                classroomName: student.classMoveHold.toClassroom.name,
                effectiveAt: student.classMoveHold.effectiveAt?.toISOString() ?? null,
              }
            : null,
      })),
    });
  }),
);

tenantAdminRouter.post(
  '/students',
  rateLimit({ windowMs: 60_000, max: 60, label: 'create-student', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const rosterable = await rosterableClassrooms(req);
    if (!rosterable) return fail(res, 403, 'Forbidden');

    const parsed = createStudentBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid student details.');
    }

    const classroom = await prisma.classroom.findFirst({
      where: { id: parsed.data.classroomId, tenantId: req.tenant!.id, archivedAt: null },
      select: { id: true, board: true, grade: true, section: true },
    });
    if (!classroom) return fail(res, 404, 'Not found');

    if (rosterable !== 'all' && !rosterable.has(classroom.id)) {
      return fail(res, 403, 'You can only add students to your own classes.');
    }

    try {
      const { admissionNumber, ...details } = parsed.data;
      const created = await createStudent({
        tenantId: req.tenant!.id,
        actor: actorOf(req),
        ...details,
        loginId: admissionNumber,
        admissionNumber,
        board: classroom.board,
        grade: classroom.grade,
        section: classroom.section ?? undefined,
      });
      ok(res, created satisfies CreatedStudentDTO, 201);
    } catch (err) {
      if (err instanceof ProvisioningError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

tenantAdminRouter.post(
  '/students/import',
  rateLimit({ windowMs: 60 * 60_000, max: 10, label: 'import-students', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const rosterable = await rosterableClassrooms(req);
    if (!rosterable) return fail(res, 403, 'Forbidden');

    const parsed = bulkImportStudentsBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid import.');
    }

    const tenantId = req.tenant!.id;
    const year = await academicYearOfTenant(prisma, tenantId);

    const codes = [
      ...new Set(parsed.data.students.map((row) => normalizeClassroomCode(row.classroomCode))),
    ];
    const classrooms = await prisma.classroom.findMany({
      where: { tenantId, academicYearId: year.id, code: { in: codes }, archivedAt: null },
      select: { id: true, code: true, board: true, grade: true, section: true },
    });
    const byCode = new Map(classrooms.map((classroom) => [classroom.code, classroom]));

    const created: RosterImportResultDTO['created'] = [];
    const failed: RosterImportResultDTO['failed'] = [];

    for (const [index, student] of parsed.data.students.entries()) {
      const row = index + 1;
      const who = { row, name: student.name, loginId: student.admissionNumber };
      const classroom = byCode.get(normalizeClassroomCode(student.classroomCode));
      if (!classroom) {
        failed.push({ ...who, error: 'No class with that code.' });
        continue;
      }
      if (rosterable !== 'all' && !rosterable.has(classroom.id)) {
        failed.push({ ...who, error: 'Not one of your classes.' });
        continue;
      }

      try {
        const result = await importStudent(
          {
            tenantId,
            actor: actorOf(req),
            name: student.name,
            loginId: student.admissionNumber,
            admissionNumber: student.admissionNumber,
            rollNumber: student.rollNumber,
            board: classroom.board,
            grade: classroom.grade,
            section: classroom.section ?? undefined,
            classroomId: classroom.id,
          },
          actsSchoolWide(req),
        );
        created.push({
          ...who,
          loginId: result.loginId,
          classroomCode: classroom.code,
          existing: result.existing,
        });
      } catch (err) {
        failed.push({
          ...who,
          error: err instanceof ProvisioningError ? err.message : 'Could not create this student.',
        });
      }
    }

    const existing = created.filter((student) => student.existing).length;
    await writeAudit({
      action: 'STUDENT_BULK_IMPORTED',
      tenantId,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership?.id ?? null,
      metadata: {
        attempted: parsed.data.students.length,
        created: created.length - existing,
        existing,
        failed: failed.length,
      },
    });

    logger.info('Roster import complete', {
      tenantId,
      created: created.length - existing,
      existing,
      failed: failed.length,
    });
    ok(res, { created, failed } satisfies RosterImportResultDTO, 201);
  }),
);

async function mayManageStudent(
  req: Req,
  studentUserId: string,
  via: { policy: boolean; classTeacher: boolean },
): Promise<boolean> {
  if (via.policy && actsSchoolWide(req)) return true;
  const tenantId = req.tenant!.id;
  const staffId = req.membership?.id;
  if (!staffId) return false;
  return (
    (via.policy && (await staffTeachesStudent(tenantId, staffId, studentUserId))) ||
    (via.classTeacher && (await isClassTeacherOfStudent(tenantId, staffId, studentUserId)))
  );
}

tenantAdminRouter.patch(
  '/students/:membershipId',
  rateLimit({ windowMs: 60_000, max: 60, label: 'update-student', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const ctx = capabilityContext(req);
    const via = {
      policy: can(ctx, 'update:student'),
      classTeacher: can(ctx, 'manage:class-roster'),
    };
    if (!via.policy && !via.classTeacher) return fail(res, 403, 'Forbidden');

    const parsed = updateStudentBody.safeParse(req.body);
    if (!parsed.success) {
      const fixedField = parsed.error.issues.some((issue) => issue.code === 'unrecognized_keys');
      return fail(
        res,
        400,
        fixedField
          ? 'A student’s name and admission number cannot be changed. To change their class or section, move them to another class.'
          : (parsed.error.issues[0]?.message ?? 'Invalid student details.'),
      );
    }

    const membershipId = param(req, 'membershipId');
    const target = await prisma.tenantMembership.findFirst({
      where: { id: membershipId, tenantId: req.tenant!.id, role: 'STUDENT' },
      select: { id: true, userId: true },
    });
    if (!target) return fail(res, 404, 'Not found');
    if (!(await mayManageStudent(req, target.userId, via))) {
      return fail(res, 403, 'You can only edit students in your own classes.');
    }

    const { rollNumber, parentEmail } = parsed.data;
    await prisma.$transaction(async (tx) => {
      if (rollNumber !== undefined) {
        await tx.studentMembershipProfile.update({
          where: { membershipId },
          data: { rollNumber: rollNumber || null },
        });
      }
      if (parentEmail !== undefined) {
        await tx.user.update({
          where: { id: target.userId },
          data: { parentEmail: parentEmail ? parentEmail.toLowerCase() : null },
        });
      }
    });

    await writeAudit({
      action: 'MEMBERSHIP_ROLE_CHANGED',
      tenantId: req.tenant!.id,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership?.id ?? null,
      targetUserId: target.userId,
      targetMembershipId: membershipId,
      metadata: { fields: Object.keys(parsed.data) },
    });

    ok(res, { updated: true });
  }),
);

tenantAdminRouter.post(
  '/students/move',
  rateLimit({ windowMs: 60_000, max: 20, label: 'move-students', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const ctx = capabilityContext(req);
    const via = {
      policy: can(ctx, 'manage:classrooms'),
      classTeacher: can(ctx, 'manage:class-roster'),
    };
    if (!via.policy && !via.classTeacher) return fail(res, 403, 'Forbidden');

    const parsed = moveStudentsBody.safeParse(req.body);
    if (!parsed.success)
      return fail(res, 400, 'Choose the students and the class to move them to.');

    const tenantId = req.tenant!.id;
    const year = await academicYearOfTenant(prisma, tenantId);
    const classroom = await prisma.classroom.findFirst({
      where: { id: parsed.data.classroomId, tenantId, academicYearId: year.id, archivedAt: null },
      select: { id: true, name: true, board: true, grade: true, section: true },
    });
    if (!classroom) return fail(res, 404, 'That class is not one of this year’s.');

    const students = await prisma.tenantMembership.findMany({
      where: { id: { in: parsed.data.membershipIds }, tenantId, role: 'STUDENT' },
      select: { id: true, userId: true, status: true, user: { select: { name: true } } },
    });
    const byId = new Map(students.map((student) => [student.id, student]));

    const result: MoveStudentsResultDTO = { moved: 0, unchanged: 0, waiting: [], failed: [] };
    for (const membershipId of new Set(parsed.data.membershipIds)) {
      const student = byId.get(membershipId);
      if (!student) {
        result.failed.push({ membershipId, name: null, error: 'Not a student of this school.' });
        continue;
      }
      const name = student.user.name;
      if (student.status !== 'ACTIVE') {
        result.failed.push({ membershipId, name, error: 'Restore their access first.' });
        continue;
      }
      if (!(await mayManageStudent(req, student.userId, via))) {
        result.failed.push({ membershipId, name, error: 'Not in your class.' });
        continue;
      }
      const leaving = await prisma.classroomEnrollment.findMany({
        where: {
          tenantId,
          membershipId,
          leftAt: null,
          classroom: { archivedAt: null },
          classroomId: { not: classroom.id },
        },
        select: { classroomId: true },
      });
      const inTest = await liveSittingInClasses(prisma, {
        tenantId,
        studentUserId: student.userId,
        classroomIds: leaving.map((place) => place.classroomId),
        now: new Date(),
      });
      if (inTest) {
        await prisma.$transaction((tx) =>
          holdClassMove(tx, {
            tenantId,
            membershipId,
            toClassroomId: classroom.id,
            studentPaperId: inTest.id,
            requestedByUserId: req.user!.id,
          }),
        );
        result.waiting.push({ membershipId, name, paperTitle: inTest.paperTitle });
        continue;
      }

      const placement = await prisma.$transaction(async (tx) => {
        await cancelClassMoveHold(tx, membershipId);
        return placeStudentInClassroom(tx, { tenantId, membershipId, classroom });
      });
      if (!placement.changed) {
        result.unchanged += 1;
        continue;
      }
      result.moved += 1;
      await writeAudit({
        action: 'CLASSROOM_ENROLLED',
        tenantId,
        actorUserId: req.user!.id,
        actorMembershipId: req.membership?.id ?? null,
        targetUserId: student.userId,
        targetMembershipId: membershipId,
        targetResourceId: classroom.id,
        metadata: {
          source: 'MOVE',
          from: placement.leftClassroomIds,
          scopeChanged: placement.scopeChanged,
        },
      });
    }

    logger.info('Students moved', {
      tenantId,
      classroomId: classroom.id,
      moved: result.moved,
      unchanged: result.unchanged,
      waiting: result.waiting.length,
      failed: result.failed.length,
    });
    ok(res, result);
  }),
);

tenantAdminRouter.patch(
  '/students/:membershipId/status',
  requireCapability('update:student'),
  asyncHandler(async (req, res) => {
    const parsed = studentStatusBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid status.');

    const membershipId = param(req, 'membershipId');
    const target = await prisma.tenantMembership.findFirst({
      where: { id: membershipId, tenantId: req.tenant!.id, role: 'STUDENT' },
      select: { id: true, userId: true, status: true },
    });
    if (!target) return fail(res, 404, 'Not found');

    if (
      !actsSchoolWide(req) &&
      !(await staffTeachesStudent(req.tenant!.id, req.membership!.id, target.userId))
    ) {
      return fail(res, 403, 'You can only change students in your own classes.');
    }

    const { status } = parsed.data;
    await prisma.tenantMembership.update({
      where: { id: membershipId },
      data: { status, leftAt: null },
    });
    if (status === 'SUSPENDED') {
      await prisma.session.deleteMany({ where: { userId: target.userId } });
    }

    await writeAudit({
      action: 'MEMBERSHIP_STATUS_CHANGED',
      tenantId: req.tenant!.id,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership?.id ?? null,
      targetUserId: target.userId,
      targetMembershipId: membershipId,
      metadata: { from: target.status, status },
    });

    ok(res, { status });
  }),
);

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
        role: {
          in: req.supportAccess
            ? ['SCHOOL_ADMIN', 'TEACHER', 'COUNSELLOR']
            : ['TEACHER', 'COUNSELLOR'],
        },
      },
      select: {
        id: true,
        userId: true,
        role: true,
        provisionedByPlatform: true,
        user: { select: { platformRole: true } },
      },
    });
    if (!membership) return fail(res, 404, 'Not found');
    if (protectedFromCaller(req, membership)) return fail(res, 403, PROTECTED_BY_CWY);

    if (membership.user.platformRole !== 'USER') return fail(res, 403, 'Not permitted.');
    if (membership.userId === req.user!.id) {
      return fail(res, 400, 'Change your own password from settings instead.');
    }
    if (!req.supportAccess) {
      const elsewhere = await prisma.tenantMembership.count({
        where: { userId: membership.userId, tenantId: { not: req.tenant!.id } },
      });
      if (elsewhere > 0) {
        return fail(
          res,
          403,
          'This person also belongs to another workspace. They can reset their password from the sign-in page, or contact CWY support.',
        );
      }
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

tenantAdminRouter.post(
  '/students/:membershipId/reset-password',
  rateLimit({ windowMs: 60_000, max: 20, label: 'reset-student', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const ctx = capabilityContext(req);
    const viaPolicy = can(ctx, 'reset:student-credential');
    const viaClassTeacher = can(ctx, 'manage:class-roster');
    if (!viaPolicy && !viaClassTeacher) return fail(res, 403, 'Forbidden');

    const parsed = resetStudentCredentialBody.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 'Invalid request.');

    const tenantId = req.tenant!.id;
    const membershipId = param(req, 'membershipId');
    const target = await prisma.tenantMembership.findFirst({
      where: { id: membershipId, tenantId, role: 'STUDENT' },
      select: { id: true, userId: true },
    });
    if (!target) return fail(res, 404, 'Not found');
    const signIn = await prisma.tenantLoginIdentifier.findFirst({
      where: { tenantId, userId: target.userId, active: true },
      orderBy: { createdAt: 'asc' },
      select: { displayIdentifier: true },
    });

    if (!(viaPolicy && actsSchoolWide(req))) {
      const staffId = req.membership?.id;
      const mine =
        !!staffId &&
        ((viaPolicy && (await staffTeachesStudent(tenantId, staffId, target.userId))) ||
          (viaClassTeacher && (await isClassTeacherOfStudent(tenantId, staffId, target.userId))));
      if (!mine) {
        return fail(res, 403, 'You can only reset passwords for students in your own classes.');
      }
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
      temporaryPassword: signIn
        ? (studentTemporaryPassword(signIn.displayIdentifier) ?? undefined)
        : undefined,
    });

    ok(res, result);
  }),
);

tenantAdminRouter.get(
  '/curriculum',
  asyncHandler(async (req, res) => {
    const tenantId = req.tenant!.id;
    const year = await academicYearOfTenant(prisma, tenantId);

    const [boards, grades, chapters, excluded] = await Promise.all([
      prisma.tenantBoard.findMany({
        where: { tenantId },
        select: { board: true },
        orderBy: { board: 'asc' },
      }),
      prisma.tenantGradeOffering.findMany({
        where: { tenantId, academicYearId: year.id },
        select: { board: true, grade: true },
        orderBy: [{ board: 'asc' }, { grade: 'asc' }],
      }),
      prisma.tenantChapterOffering.findMany({
        where: { tenantId, topic: { subject: { academicYearId: year.id } } },
        select: { topicId: true },
      }),
      prisma.tenantSubTopicExclusion.findMany({
        where: { tenantId, subtopic: { topic: { subject: { academicYearId: year.id } } } },
        select: { subtopicId: true },
      }),
    ]);

    ok(res, {
      academicYear: year,
      boards: boards.map((row) => row.board),
      grades,
      chapterIds: chapters.map((chapter) => chapter.topicId),
      excludedSubtopicIds: excluded.map((row) => row.subtopicId),
    } satisfies CurriculumSelectionDTO);
  }),
);

tenantAdminRouter.put(
  '/curriculum',
  requireCapability('select:curriculum'),
  asyncHandler(async (req, res) => {
    const parsed = curriculumSelectionBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid curriculum selection.');

    const tenantId = req.tenant!.id;
    const year = await academicYearOfTenant(prisma, tenantId);

    const schoolBoards = await boardsOfSchool(prisma, tenantId);
    const foreignBoard = (board: string) => schoolBoards !== null && !schoolBoards.has(board);
    const notTaught = (board: string) =>
      `Your school does not teach ${board}. Boards are set by CWY — contact CWY support to add one.`;
    const foreignCohort = parsed.data.grades.find((entry) => foreignBoard(entry.board));
    if (foreignCohort) return fail(res, 400, notTaught(foreignCohort.board));

    const chapters = await prisma.topic.findMany({
      where: {
        id: { in: parsed.data.chapterIds },
        subject: { academicYearId: year.id },
      },
      select: { id: true, subject: { select: { board: true, grade: true } } },
    });
    const foreignChapter = chapters.find((chapter) => foreignBoard(chapter.subject.board));
    if (foreignChapter) return fail(res, 400, notTaught(foreignChapter.subject.board));

    const offeredCohorts = new Set(
      parsed.data.grades.map((entry) => `${entry.board}:${entry.grade}`),
    );
    const keptChapters = chapters.filter((chapter) =>
      offeredCohorts.has(`${chapter.subject.board}:${chapter.subject.grade}`),
    );

    const skippedSubtopics = parsed.data.excludedSubtopicIds
      ? await prisma.subTopic.findMany({
          where: {
            id: { in: parsed.data.excludedSubtopicIds },
            topicId: { in: keptChapters.map((chapter) => chapter.id) },
          },
          select: { id: true },
        })
      : null;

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

      if (skippedSubtopics) {
        await tx.tenantSubTopicExclusion.deleteMany({
          where: { tenantId, subtopic: { topic: { subject: { academicYearId: year.id } } } },
        });
        if (skippedSubtopics.length > 0) {
          await tx.tenantSubTopicExclusion.createMany({
            data: skippedSubtopics.map((row) => ({ tenantId, subtopicId: row.id })),
            skipDuplicates: true,
          });
        }
      }
    });

    await writeAudit({
      action: 'TENANT_UPDATED',
      tenantId,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership?.id ?? null,
      metadata: {
        academicYear: year.label,
        gradeCount: parsed.data.grades.length,
        chapterCount: keptChapters.length,
        skippedSubtopicCount: skippedSubtopics?.length ?? null,
      },
    });

    ok(res, {
      gradeCount: parsed.data.grades.length,
      chapterCount: keptChapters.length,
      skippedSubtopicCount: skippedSubtopics?.length ?? null,
    });
  }),
);

tenantAdminRouter.get(
  '/classrooms',
  asyncHandler(async (req, res) => {
    const admin = can(capabilityContext(req), 'manage:classrooms');
    ok(
      res,
      await listClassrooms({
        tenantId: req.tenant!.id,
        membershipId: admin ? null : req.membership!.id,
      }),
    );
  }),
);

tenantAdminRouter.post(
  '/classrooms',
  requireCapability('manage:classrooms'),
  asyncHandler(async (req, res) => {
    const parsed = createClassroomBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid class details.');
    }

    try {
      const classroom = await createClassroom({
        tenantId: req.tenant!.id,
        board: parsed.data.board,
        grade: parsed.data.grade,
        section: parsed.data.section ?? null,
      });

      await writeAudit({
        action: 'CLASSROOM_CREATED',
        tenantId: req.tenant!.id,
        actorUserId: req.user!.id,
        actorMembershipId: req.membership?.id ?? null,
        targetResourceId: classroom.id,
        metadata: { code: classroom.code, board: classroom.board, grade: classroom.grade },
      });

      ok(res, classroom, 201);
    } catch (err) {
      if (err instanceof ClassroomError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

tenantAdminRouter.put(
  '/classrooms/:classroomId/teachers',
  requireCapability('manage:classrooms'),
  asyncHandler(async (req, res) => {
    const parsed = classroomTeacherScopeBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid assignment.');

    const classroomId = param(req, 'classroomId');
    const tenantId = req.tenant!.id;

    try {
      const result = await replaceClassroomTeacherScope({
        tenantId,
        classroomId,
        scopes: parsed.data.scopes,
      });

      await writeAudit({
        action: 'CLASSROOM_ASSIGNED',
        tenantId,
        actorUserId: req.user!.id,
        actorMembershipId: req.membership?.id ?? null,
        targetResourceId: classroomId,
        metadata: result,
      });

      ok(res, { scopeCount: result.scopeCount, rejected: result.rejected });
    } catch (err) {
      if (err instanceof ClassroomError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

tenantAdminRouter.put(
  '/classrooms/:classroomId/class-teacher',
  requireCapability('manage:classrooms'),
  asyncHandler(async (req, res) => {
    const parsed = classTeacherBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose a teacher, or none.');

    try {
      const result = await setClassTeacher({
        tenantId: req.tenant!.id,
        classroomId: param(req, 'classroomId'),
        membershipId: parsed.data.membershipId,
      });

      await writeAudit({
        action: 'CLASSROOM_ASSIGNED',
        tenantId: req.tenant!.id,
        actorUserId: req.user!.id,
        actorMembershipId: req.membership?.id ?? null,
        targetResourceId: result.classroomId,
        targetMembershipId: result.membershipId,
        metadata: { classTeacher: result.membershipId },
      });

      ok(res, result);
    } catch (err) {
      if (err instanceof ClassroomError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

tenantAdminRouter.get(
  '/classrooms/move-targets',
  asyncHandler(async (req, res) => {
    const ctx = capabilityContext(req);
    if (!can(ctx, 'manage:classrooms') && !can(ctx, 'manage:class-roster')) {
      return fail(res, 403, 'Forbidden');
    }
    const tenantId = req.tenant!.id;
    const year = await academicYearOfTenant(prisma, tenantId);
    const rooms = await prisma.classroom.findMany({
      where: { tenantId, academicYearId: year.id, archivedAt: null },
      orderBy: [{ grade: 'asc' }, { section: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, code: true, board: true, grade: true, section: true },
    });
    ok(res, rooms satisfies ClassroomOptionDTO[]);
  }),
);

tenantAdminRouter.post(
  '/classrooms/:classroomId/enroll',
  requireCapability('manage:classrooms'),
  asyncHandler(async (req, res) => {
    const parsed = classroomEnrollBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid enrolment.');

    const classroomId = param(req, 'classroomId');
    const classroom = await prisma.classroom.findFirst({
      where: { id: classroomId, tenantId: req.tenant!.id },
      select: { id: true, archivedAt: true },
    });
    if (!classroom) return fail(res, 404, 'Not found');
    if (classroom.archivedAt) return fail(res, 409, ARCHIVED_CLASS);

    const students = await prisma.tenantMembership.findMany({
      where: {
        id: { in: parsed.data.membershipIds },
        tenantId: req.tenant!.id,
        role: 'STUDENT',
        status: 'ACTIVE',
      },
      select: { id: true },
    });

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
      actorMembershipId: req.membership?.id ?? null,
      targetResourceId: classroomId,
      metadata: { studentCount: students.length },
    });

    ok(res, { enrolled: students.length });
  }),
);

tenantAdminRouter.get(
  '/classrooms/:classroomId/students',
  asyncHandler(async (req, res) => {
    const ctx = capabilityContext(req);
    const tenantId = req.tenant!.id;
    const membershipId = req.membership?.id;

    let relation: Prisma.ClassroomWhereInput;
    if (can(ctx, 'read:tenant-students')) {
      relation = {};
    } else if (can(ctx, 'read:assigned-students') && membershipId) {
      relation = {
        OR: [
          { teacherScope: { some: { tenantId, membershipId } } },
          { classTeacherMembershipId: membershipId },
        ],
      };
    } else {
      return fail(res, 403, 'Forbidden');
    }

    const classroom = await prisma.classroom.findFirst({
      where: { id: param(req, 'classroomId'), tenantId, ...relation },
      select: { id: true },
    });
    if (!classroom) return fail(res, 404, 'Not found');

    const enrolments = await prisma.classroomEnrollment.findMany({
      where: {
        tenantId,
        classroomId: classroom.id,
        leftAt: null,
        membership: { tenantId, role: 'STUDENT' },
      },
      select: {
        membership: {
          select: {
            id: true,
            status: true,
            user: { select: { id: true, name: true } },
            studentProfile: { select: { rollNumber: true } },
          },
        },
      },
    });

    const identifiers = await prisma.tenantLoginIdentifier.findMany({
      where: {
        tenantId,
        active: true,
        userId: { in: enrolments.map((e) => e.membership.user.id) },
      },
      select: { userId: true, displayIdentifier: true },
    });
    const loginIdByUser = new Map(identifiers.map((i) => [i.userId, i.displayIdentifier]));

    const students: ClassroomStudentDTO[] = enrolments
      .map(({ membership }) => ({
        membershipId: membership.id,
        name: membership.user.name,
        rollNumber: membership.studentProfile?.rollNumber ?? null,
        loginId: loginIdByUser.get(membership.user.id) ?? null,
        status: membership.status,
      }))
      .sort(
        (a, b) =>
          (a.rollNumber ?? '￿').localeCompare(b.rollNumber ?? '￿', 'en', {
            numeric: true,
          }) || a.name.localeCompare(b.name),
      );

    ok(res, students);
  }),
);

tenantAdminRouter.get(
  '/audit',
  requireCapability('read:audit-log'),
  asyncHandler(async (req, res) => {
    const parsed = auditLogQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid filter.');

    const { limit, cursor, action, targetUserId } = parsed.data;

    const rows = await prisma.tenantAuditLog.findMany({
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
