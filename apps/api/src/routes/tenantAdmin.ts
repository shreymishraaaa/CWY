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

// The one router that admits platform support: a super admin managing a school
// from the platform console reaches these handlers with no membership, audited.
// See requireTenantContextOrSupport for why nothing else mounts it.
tenantAdminRouter.use(requireAuth, requireTenantContextOrSupport);

function actorOf(req: Parameters<typeof requireAuth>[0]): ActorContext {
  return {
    userId: req.user!.id,
    // Absent under platform support, which acts with no membership of its own.
    membershipId: req.membership?.id ?? null,
    requestId: (req.headers['x-request-id'] as string | undefined) ?? null,
  };
}

type Req = Parameters<typeof requireAuth>[0];

/**
 * Does the caller act across the whole school — every class, every student?
 *
 * A capability, not a role name (AGENTS.md rule 2): a school admin holds
 * `manage:classrooms` directly and CWY support through the audited support
 * flow. Everyone else is narrowed to their own classes by a relationship check.
 */
function actsSchoolWide(req: Req): boolean {
  return can(capabilityContext(req), 'manage:classrooms');
}

/**
 * Accounts CWY put into a school — its first admin, or one CWY added since —
 * belong to CWY to change. Inside the school nobody can suspend, remove,
 * re-role or reset one; CWY support (`req.supportAccess`) and the platform
 * console can. Without this, the first teacher a principal promoted to admin
 * could lock the principal out of their own school.
 */
const PROTECTED_BY_CWY =
  'This account was added by CWY, so only CWY can suspend, remove, re-role or reset it. Contact CWY support.';

function protectedFromCaller(req: Req, target: { provisionedByPlatform: boolean }): boolean {
  return target.provisionedByPlatform && req.supportAccess !== true;
}

/**
 * The classrooms this caller may add students to: 'all', a set, or null for
 * none at all.
 *
 * Two independent ways in, and a teacher may hold either or both:
 *   - `create:student` (the school's teacher toggle) — into any class they are
 *     on, as a subject teacher or as its class teacher;
 *   - `manage:class-roster` — into the class they are class teacher OF,
 *     whatever the toggle says. The school appointed them to look after it.
 * Either way the capability only says "this kind of thing"; the set is the
 * relationship that says "into which room".
 */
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
        provisionedByPlatform: true,
        user: { select: { id: true, name: true, email: true, mustChangePassword: true } },
        // What a staff member teaches is the union of their classroom scope —
        // live classes only; an archived class's rows are history.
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
        // Distinct CLASSES, not scope rows: a teacher taking two subjects in
        // 10-A is in one classroom, not two.
        classroomCount: new Set(member.classroomScope.map((a) => a.classroomId)).size,
        provisionedByPlatform: member.provisionedByPlatform,
        // The server's answer, so the console never offers a button the API
        // would refuse: not your own row, and not a CWY-added one from inside.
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

    const { assignments, classTeacherOf, ...staff } = parsed.data;
    try {
      const created = await createStaff({
        tenantId: req.tenant!.id,
        actor: actorOf(req),
        ...staff,
        // Read from the request, never the body: only CWY support creates an
        // account the school cannot remove.
        provisionedByPlatform: req.supportAccess === true,
        classes:
          assignments?.length || classTeacherOf
            ? { assignments: assignments ?? [], classTeacherOf: classTeacherOf ?? undefined }
            : undefined,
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

/** A subject name as typed in a spreadsheet: case and spacing are not meaning. */
const subjectNameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * POST /api/v1/tenant-admin/staff/import — add many staff from a CSV.
 *
 * Every person goes through the same `createStaff` as the single form, so an
 * import is held to every rule that form is: an existing CWY account is
 * attached rather than duplicated, a CWY-added account cannot be changed from
 * inside, and a teacher's classes are checked by `resolveTeacherClasses`.
 * Re-running the same file is safe — the people are already there, nobody's
 * password changes, and classes merge rather than duplicate.
 *
 * Rows are grouped by email first, so a teacher who takes three classes is
 * three rows and one person. A class code resolves in THIS school's current
 * year, and a subject name in that class's own board, grade and year — a code
 * or subject copied from another school's sheet resolves to nothing.
 *
 * A failing person never fails the file: the result lists who was added and
 * why anyone was not, so the admin fixes those rows and imports again.
 */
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

    // One person per email, in the order they first appear.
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
          // As on the single form: only CWY support makes an account the
          // school cannot remove.
          provisionedByPlatform: req.supportAccess === true,
          classes:
            assignments.size || classTeacherOf
              ? {
                  assignments: [...assignments.values()].map((a) => ({ ...a, unitIds: null })),
                  // Undefined, not null: a re-import must not take away a class
                  // teacher role this file simply does not mention.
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
    // Unlike the student import, passwords come back: a staff password is
    // generated, not chosen by the school, so this response is the only place
    // the admin can learn it — exactly as the single form shows one once.
    ok(res, { created, failed } satisfies StaffImportResultDTO, 201);
  }),
);

/** PATCH /api/v1/tenant-admin/staff/:membershipId */
tenantAdminRouter.patch(
  '/staff/:membershipId',
  requireCapability('manage:memberships'),
  asyncHandler(async (req, res) => {
    // The contract admits only the roles a school can give (TENANT_STAFF_ROLES):
    // never STUDENT, which needs a profile, scope period and identifier this
    // route does not create, and never COUNSELLOR, which nobody can create.
    const parsed = updateMembershipBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid change.');
    }

    const membershipId = param(req, 'membershipId');
    // Loaded WITH the tenant filter: a membership id from another school must
    // not be found at all, let alone modified. Staff only — a student's status
    // is the roster's, with its own ownership rules.
    const target = await prisma.tenantMembership.findFirst({
      where: {
        id: membershipId,
        tenantId: req.tenant!.id,
        role: { in: ['SCHOOL_ADMIN', 'TEACHER', 'COUNSELLOR'] },
      },
      select: { id: true, role: true, userId: true, provisionedByPlatform: true },
    });
    if (!target) return fail(res, 404, 'Not found');

    // An admin removing their own access would leave the school potentially
    // unadministered, and they cannot undo it afterwards.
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

    // Losing access has to take effect immediately, not at session expiry.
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

/**
 * PUT /api/v1/tenant-admin/staff/:membershipId/classes
 *
 * One teacher's classes, edited from the staff page: every classroom · subject
 * · units they take, and the one class they are class teacher of. The body is
 * the complete answer (replace), like the classroom card's — the two editors
 * write the same ClassroomTeacherScope rows through the same normalization,
 * and only the direction they read them in differs.
 */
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
      // Re-loaded WITH the tenant: an id from another school is not found.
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

// ── Students ────────────────────────────────────────────────────────────────

/**
 * GET /api/v1/tenant-admin/students
 *
 * A school admin sees the whole roster; a teacher sees only their own
 * classrooms. Both go through the same route, and the difference is which
 * capability resolves — never a role comparison here.
 *
 * Searched (`q`: name or sign-in ID), filtered (`classroomId`) and paged
 * (`cursor`, `limit`) on the server, so a school larger than one page is still
 * searchable as a whole — the list once stopped silently at 500.
 */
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
      // A school admin: the whole roster, still bounded by tenantId below.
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
      // A candidate, read through the enrolment WITH this tenant: a class id
      // from another school matches nobody rather than being looked up.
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
      // The id breaks joinedAt ties (an import lands hundreds in one instant),
      // which a cursor needs to be a total order.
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

    // Their login ID, resolved separately — a student may have several
    // identifiers over time and only the active one is shown.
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

/**
 * POST /api/v1/tenant-admin/students
 *
 * Name, class, the login ID and the school's password in. Who may: a school admin into any class; a teacher into their own
 * classes when the school allows it; a class teacher into THEIR class always.
 */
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

    // Tenant is part of the lookup: a classroom id from another school is not
    // found, rather than found and then rejected.
    const classroom = await prisma.classroom.findFirst({
      where: { id: parsed.data.classroomId, tenantId: req.tenant!.id, archivedAt: null },
      select: { id: true, board: true, grade: true, section: true },
    });
    if (!classroom) return fail(res, 404, 'Not found');

    // The capability said "this kind of thing"; this says "into this room".
    // Without it, an opted-in school's teachers could roster into any class.
    if (rosterable !== 'all' && !rosterable.has(classroom.id)) {
      return fail(res, 403, 'You can only add students to your own classes.');
    }

    try {
      const { admissionNumber, ...details } = parsed.data;
      const created = await createStudent({
        tenantId: req.tenant!.id,
        actor: actorOf(req),
        ...details,
        // The admission number is the sign-in ID, and the first password.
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

/**
 * POST /api/v1/tenant-admin/students/import — bulk roster import.
 *
 * Per-row results, not all-or-nothing: a 400-row paste with three duplicate IDs
 * should create 397 students and tell the admin about the three, rather
 * than reject the lot and make them find the problems by bisection.
 *
 * New IDs use the same createStudent as single creation. Existing IDs retain
 * their account and password when a school admin re-enrols them after rollover.
 */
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
    // The school's own year: after a rollover, next year's classes carry last
    // year's codes, and this is what makes `cbse-grade-10_a` mean the new one.
    const year = await academicYearOfTenant(prisma, tenantId);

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
      // "Into this room" — the same relationship a single create checks.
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
            // The admission number: the sign-in ID, and a new student's first
            // password (`createStudent`).
            loginId: student.admissionNumber,
            admissionNumber: student.admissionNumber,
            rollNumber: student.rollNumber,
            // Read from the classroom, never from the row. The classroom is the
            // one place a student's cohort is stated, so it is the only place it
            // can be wrong.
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
        // Row failures leave successful imports available for an idempotent retry.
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
    // Deliberately no passwords in the response: the admin chose them and
    // already has them. Echoing them back would put every credential in the
    // school into a browser tab and a response log.
    ok(res, { created, failed } satisfies RosterImportResultDTO, 201);
  }),
);

/**
 * Who may edit or move this student: a school admin (or a teacher the school
 * lets edit students) for their own classes' students, and a class teacher for
 * their own class's — the same two ways a student can be added.
 */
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

/**
 * PATCH /api/v1/tenant-admin/students/:membershipId — roll number and parent
 * email only. Name and admission number are fixed once entered, and class and
 * section change by moving the student (`POST /students/move`).
 */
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
      // A parent's address belongs to the person, not to one school's profile.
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

/**
 * POST /api/v1/tenant-admin/students/move — move students to another class.
 *
 * A section change, or a whole class up a grade at the end of the year: each
 * student's place in their current class ends and the new one begins, with
 * board, grade and section taken from the new class (`placeStudentInClassroom`).
 * Nothing is deleted: the old class's sittings stay with its teachers (Past
 * records), and the student starts afresh in the new one.
 *
 * A student sitting a test of a class they are leaving is not moved now — it
 * would lock them out of the test half-way. Their move is held
 * (`ClassMoveHold`) and applied two minutes after they submit, while their
 * report screen counts it down; everyone else moves at once.
 *
 * Who may: a school admin, any student into any current class; a class
 * teacher, the students of their own class — into any current class, because
 * promoting their class means sending it to next year's room.
 * Per-student results, so one student who cannot move does not stop the class.
 */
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
    // A current class of this school: a class from another school, or one in a
    // year that is over, is not found rather than moved into.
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
      // In a test of a class they are leaving? Then the move waits for it.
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

      // Moved now: any move still waiting for them is superseded.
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

/**
 * PATCH /api/v1/tenant-admin/students/:membershipId/status — suspend or restore.
 *
 * Suspension keeps the account, the roster row and every result; it removes
 * access. `requireTenantContext` refuses a non-ACTIVE membership on every
 * tenant route, so this one flag is the whole lock, and revoking sessions makes
 * it take effect now rather than when the cookie expires.
 */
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
 *      roster route, which has its own ownership rules), not a platform
 *      operator, and not an account CWY added (`provisionedByPlatform`) —
 *      that one is CWY's to reset;
 *   3. the membership is re-loaded WITH `tenantId`, so a leaked id from another
 *      school is never found at all;
 *   4. every reset writes an audit event naming actor and target.
 *
 * A locked-out school admin is NOT resolvable here by the school, by design.
 * That is the one case a school cannot fix for itself, and it goes to the
 * platform support path — which is this same route under `req.supportAccess`,
 * where a SCHOOL_ADMIN target is admitted.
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

    // A platform operator's credential is never a school's to reset, whatever
    // membership they happen to hold here.
    if (membership.user.platformRole !== 'USER') return fail(res, 403, 'Not permitted.');
    if (membership.userId === req.user!.id) {
      return fail(res, 400, 'Change your own password from settings instead.');
    }
    // A staff account is ONE identity across every workspace it belongs to.
    // Creating staff attaches an existing account, so without this a school
    // could add another school's admin as a teacher here, reset the password,
    // and sign in as them there. Only an account that lives solely in this
    // school is this school's to reset.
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

/**
 * POST /api/v1/tenant-admin/students/:membershipId/reset-password
 *
 * Four independent checks, and all four have to pass:
 *   1. capability — this role may reset credentials in this tenant at all:
 *      `reset:student-credential` (an admin, or a teacher where the school
 *      allows it), or `manage:class-roster` (a class teacher, always);
 *   2. roster — a teacher may only reset their own students, and a class
 *      teacher acting on that capability alone, only their own CLASS's;
 *   3. credential ownership — the target is TENANT_MANAGED by THIS tenant, is a
 *      student, and is not staff or a platform operator;
 *   4. rate limit.
 */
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
    // Their sign-in ID here — the admission number — which a reset makes their
    // password again, exactly as when they were added.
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

    // Returned once: the admission number for a school student, so staff can
    // say what it is; never stored in plaintext beyond the hash.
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

/**
 * PUT /api/v1/tenant-admin/curriculum — replace the selection.
 *
 * Replace-in-full, like every other "the form knows the whole answer" write
 * here. Scoped to the school's own year on both sides, so submitting this year's
 * selection cannot clear last year's record of what the school taught.
 */
tenantAdminRouter.put(
  '/curriculum',
  requireCapability('select:curriculum'),
  asyncHandler(async (req, res) => {
    const parsed = curriculumSelectionBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid curriculum selection.');

    const tenantId = req.tenant!.id;
    const year = await academicYearOfTenant(prisma, tenantId);

    // A school chooses WHAT it teaches under its boards, never which boards:
    // those are CWY's (TenantBoard). Refused out loud rather than filtered, so a
    // tampered or stale form learns why its ICSE tick did not stick.
    const schoolBoards = await boardsOfSchool(prisma, tenantId);
    const foreignBoard = (board: string) => schoolBoards !== null && !schoolBoards.has(board);
    const notTaught = (board: string) =>
      `Your school does not teach ${board}. Boards are set by CWY — contact CWY support to add one.`;
    const foreignCohort = parsed.data.grades.find((entry) => foreignBoard(entry.board));
    if (foreignCohort) return fail(res, 400, notTaught(foreignCohort.board));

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
    const foreignChapter = chapters.find((chapter) => foreignBoard(chapter.subject.board));
    if (foreignChapter) return fail(res, 400, notTaught(foreignChapter.subject.board));

    // A chapter can only be offered inside a board·grade the school also
    // offers. Otherwise unticking a grade would leave its chapters selected and
    // silently reachable through a query that only joins on the chapter.
    const offeredCohorts = new Set(
      parsed.data.grades.map((entry) => `${entry.board}:${entry.grade}`),
    );
    const keptChapters = chapters.filter((chapter) =>
      offeredCohorts.has(`${chapter.subject.board}:${chapter.subject.grade}`),
    );

    // Skips are kept only inside chapters that are still offered. A skip under
    // an unticked chapter would say nothing today and then silently hide that
    // sub-topic the day the chapter was ticked again.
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

      // Replaced only when the caller sent the list, so a client that has
      // never seen sub-topics cannot clear skips it did not know about.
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

// ── Classrooms ──────────────────────────────────────────────────────────────

/** GET /api/v1/tenant-admin/classrooms */
tenantAdminRouter.get(
  '/classrooms',
  asyncHandler(async (req, res) => {
    // A teacher sees the classes they teach; an admin sees all of them.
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

/** POST /api/v1/tenant-admin/classrooms */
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

/**
 * PUT /api/v1/tenant-admin/classrooms/:classroomId/teachers
 *
 * Who teaches this class, and WHAT. The rules — staff must be in this tenant,
 * the subject in this classroom's cohort, a unit under its own subject, and
 * "all of Mathematics" absorbing "Algebra" — live in `replaceClassroomTeacherScope`
 * so the platform console enforces exactly the same ones.
 */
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

/**
 * PUT /api/v1/tenant-admin/classrooms/:classroomId/class-teacher
 *
 * Who looks after this class — one active teacher of this school, or nobody.
 * The appointment is what lets them read every subject in the room and manage
 * its roster, so it is audited like any other assignment.
 */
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

/**
 * GET /api/v1/tenant-admin/classrooms/move-targets — every current class a
 * student can be moved into. Every class, not only the caller's: a class
 * teacher promoting their class sends it to a room someone else looks after.
 * Names and codes only.
 */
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
      actorMembershipId: req.membership?.id ?? null,
      targetResourceId: classroomId,
      metadata: { studentCount: students.length },
    });

    ok(res, { enrolled: students.length });
  }),
);

/**
 * GET /api/v1/tenant-admin/classrooms/:classroomId/students
 *
 * Who is in this class now — enrolled and not left. A school admin (or CWY
 * support) reads any class in the school; a teacher only a class they teach in
 * or look after, the same relationship the roster list applies. The classroom
 * is re-loaded with the tenant, and one the caller may not read is "not found".
 */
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
      // Register order: by roll number as written, numerically where it is a
      // number ("2" before "10"), then by name for anyone without one.
      .sort(
        (a, b) =>
          (a.rollNumber ?? '￿').localeCompare(b.rollNumber ?? '￿', 'en', {
            numeric: true,
          }) || a.name.localeCompare(b.name),
      );

    ok(res, students);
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
