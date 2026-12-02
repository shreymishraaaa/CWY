import { Router } from 'express';
import { z } from 'zod';
import {
  academicYearOfTenant,
  ensureUploadChapter,
  type Prisma,
  prisma,
  questionsUnderWhere,
  subtopicConcepts,
  visibleTo,
} from '@cwy/db';
import { BIN_COLORS, logger, normalizeLoginIdentifier } from '@cwy/config';
import {
  ENABLED_QUESTION_TYPES,
  paperSeconds,
  pastRecordsQuery,
  teacherPaperCreateBody,
  teacherPaperEditBody,
  teacherPaperGenerateBody,
  paperMarkingSchemeBody,
  teacherPaperSimilarBody,
  teacherPaperTagBody,
  teacherPaperUploadBody,
  teacherPaperVideosBody,
  teacherYearQuery,
  zBoard,
  zGrade,
} from '@cwy/config/contracts';
import type {
  CustomPaperItem,
  PastRecordStudentDTO,
  PastRecordsDTO,
  TeacherClassroomDTO,
  TeacherPaperListItem,
  TeacherYearsDTO,
} from '@cwy/config/contracts';
import {
  ARCHIVED_CLASS,
  SIMILAR_QUESTION_TAG,
  computeOverview,
  questionTypeFor,
  resolveStudentNames,
  staffClassroomsWhere,
  tagConcept,
} from '@cwy/core';
import {
  enqueueCustomPaperExtract,
  getOrSetTeacherOverview,
  isKeyOwnedBy,
  presignGet,
  recordJobQueued,
} from '@cwy/utilities';
import type { BinColor, Board, Grade } from '@cwy/config';
import {
  requireAuth,
  requireTenantContext,
  requireCapability,
  requireVerified,
} from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';
import {
  pictureTenants,
  rowWithForeignPicture,
  startFigureSearch,
  withStoredPictures,
} from '../lib/questionImages';
import {
  aiFailure,
  conceptsForSubject,
  draftRowSchemes,
  draftRowSimilar,
  draftRowTeam,
  editorItems,
  findRowVideos,
  placeOf,
  publishRowWithSimilar,
  publishableItems,
  withDraftedSchemes,
} from '../lib/paperAuthoring';
import {
  classroomsOfYear,
  readsWholeTenant,
  teacherYear,
  type TeacherYear,
} from '../lib/teacherScope';
import { teacherReportsRouter } from './teacherReports';
import { teacherAuthoringRouter } from './teacherAuthoring';
import { answerReviewsRouter } from './answerReviews';
import { teacherPaperRemovalRouter } from './teacherPaperRemoval';

/**
 * Teacher surfaces: custom-paper upload and publish, class overview, roster,
 * peer pairing, homework and PTM reports.
 *
 * Two changes from the pre-migration router worth calling out:
 *
 * 1. **Uploads are presigned.** The old route took the PDF through `multer` — or
 *    base64 inside a JSON body, because the API gateway mangled binary multipart
 *    — parsed it in-process, and stored nothing. Now the client PUTs to S3 and
 *    the worker fetches, parses and solves. `multer` and `pdf-parse` leave this
 *    process entirely, and the content-hash dedupe moves into the worker, which
 *    is the first place the extracted text exists.
 * 2. **Ownership guards were missing on several endpoints.** A `paperId` was
 *    taken straight from the path with no check that the caller owned that
 *    paper — so any teacher could read another teacher's class data. Every
 *    per-paper route here runs `loadTeacherPaper`.
 *
 * Peer pairing, homework and the term report live in `teacherReports.ts`, read
 * per (paper × classroom) like the action plans they come from.
 */
export const teacherRouter: Router = Router();
teacherRouter.use(requireAuth);
// Teacher surfaces read student learning data, so the gate is the roster
// capability rather than a role name. A counsellor reaches the same reads; a
// school admin reaches them through 'read:tenant-students' on the individual
// routes that allow it.
teacherRouter.use(requireTenantContext);
teacherRouter.use(requireCapability('read:assigned-students'));
// Action plans, strugglers, pairing, helplines and the term report.
teacherRouter.use(teacherReportsRouter);
// Concepts, tagging, TEAM drafts, the question bank, content → questions, and
// authoring into the bank.
teacherRouter.use(teacherAuthoringRouter);
teacherRouter.use(answerReviewsRouter);
// TEMPORARY — My papers' Remove; see teacherPaperRemoval.ts.
teacherRouter.use(teacherPaperRemovalRouter);

/** Drafts and extracted papers that are safe for a teacher to edit or publish. */
const REVIEWABLE = ['draft', 'review', 'done'] as const;

const NO_SUBJECT_MSG =
  'You are not assigned that subject in this class. Ask your school admin to assign it.';

/**
 * The subjects this staff member may work in.
 *
 * A list, not a single name: a teacher can legitimately hold Physics and
 * Chemistry, which the old single `teacherSubject` string could not express.
 *
 * A school admin is unscoped WITHIN THEIR OWN TENANT — which is a much narrower
 * statement than the ADMIN branch this replaces, where "unscoped" meant every
 * school on the platform. Tenant scoping is applied separately and always.
 */
function assignedSubjects(req: Parameters<typeof requireAuth>[0]): string[] | null {
  if (req.membership?.role === 'SCHOOL_ADMIN') return null;
  const subjects = req.membership?.subjects ?? [];
  return subjects.length > 0 ? subjects : null;
}

/**
 * Does this staff member hold this subject in this classroom?
 *
 * The unit half of the scope deliberately does not participate: a teacher who
 * takes only Algebra in 10-A still teaches 10-A Mathematics, and splitting a
 * paper's audience by unit would mean a class whose two teachers can each see
 * half of one exam's results.
 */
async function holdsSubjectInClassroom(
  tenantId: string,
  membershipId: string,
  classroomId: string,
  subjectId: string,
): Promise<boolean> {
  const scope = await prisma.classroomTeacherScope.findFirst({
    where: { tenantId, membershipId, classroomId, subjectId },
    select: { id: true },
  });
  return Boolean(scope);
}

type PaperAudience =
  | { kind: 'not-found' }
  | { kind: 'archived' }
  | { kind: 'invalid-subject' }
  | { kind: 'forbidden' }
  | {
      kind: 'ok';
      classroom: {
        id: string;
        name: string;
        board: Board;
        grade: Grade;
      };
      subject: { id: string; name: string };
    };

/** Resolve and authorize the classroom + subject pair once for every paper flow. */
async function loadPaperAudience(
  req: Parameters<typeof requireAuth>[0],
  classroomId: string,
  subjectId: string,
): Promise<PaperAudience> {
  const classroom = await prisma.classroom.findFirst({
    where: { id: classroomId, tenantId: req.tenant!.id },
    select: {
      id: true,
      name: true,
      board: true,
      grade: true,
      academicYearId: true,
      archivedAt: true,
    },
  });
  if (!classroom) return { kind: 'not-found' };
  // A previous year's class is read-only: its papers can be opened and
  // printed, never added to.
  if (classroom.archivedAt) return { kind: 'archived' };

  const subject = await prisma.subject.findFirst({
    where: {
      id: subjectId,
      academicYearId: classroom.academicYearId,
      board: classroom.board,
      grade: classroom.grade,
    },
    select: { id: true, name: true },
  });
  if (!subject) return { kind: 'invalid-subject' };

  if (
    req.membership!.role !== 'SCHOOL_ADMIN' &&
    !(await holdsSubjectInClassroom(req.tenant!.id, req.membership!.id, classroom.id, subject.id))
  ) {
    return { kind: 'forbidden' };
  }

  return {
    kind: 'ok',
    classroom: {
      id: classroom.id,
      name: classroom.name,
      board: classroom.board,
      grade: classroom.grade,
    },
    subject,
  };
}

function isReviewable(status: string): boolean {
  return REVIEWABLE.includes(status as (typeof REVIEWABLE)[number]);
}

/**
 * Is this paper's class a previous year's? Then the paper is history: it can
 * be opened, printed and downloaded, and nothing about it changes — the
 * server says so, because a form left open across the rollover will still try.
 */
async function inPreviousYear(tenantId: string, classroomId: string | null): Promise<boolean> {
  if (!classroomId) return false;
  const room = await prisma.classroom.findFirst({
    where: { id: classroomId, tenantId },
    select: { archivedAt: true },
  });
  return Boolean(room?.archivedAt);
}

/**
 * Papers of one academic year: those set for that year's classes and, in the
 * current year, the few with no class at all (uploads that predate choosing
 * one), which have no other year to be listed under.
 */
function papersOfYear(year: TeacherYear) {
  return year.current
    ? { OR: [{ classroom: { academicYearId: year.id } }, { classroomId: null }] }
    : { classroom: { academicYearId: year.id } };
}

/**
 * Load a paper only if this staff member may see its class data.
 *
 * Conditions, all required:
 *   1. the paper belongs to this tenant (or is GLOBAL seeded content);
 *   2. the caller is a school admin, OR created it, OR holds the paper's
 *      subject in the classroom it was set for, OR is that classroom's class
 *      teacher.
 *
 * (2)'s third branch is what makes a co-teacher work: a section split between
 * two Mathematics teachers, or a colleague covering while one is on leave, both
 * see the paper — and a Physics teacher in the same classroom does not, because
 * the subject is part of the check rather than just the class.
 *
 * The old version required the caller to have CREATED the paper and treated
 * ADMIN as "sees every paper anywhere". Returns null → the caller 403s.
 */
async function loadTeacherPaper(
  req: Parameters<typeof requireAuth>[0],
  paperId: string,
): Promise<{ id: string; title: string; questionIds: string[] } | null> {
  const tenantId = req.tenant!.id;
  const paper = await prisma.paper.findFirst({
    where: {
      id: paperId,
      OR: [{ visibility: 'GLOBAL' }, { ownerTenantId: tenantId }],
    },
    select: {
      id: true,
      title: true,
      questionIds: true,
      createdBy: true,
      classroomId: true,
      subjectId: true,
      subject: { select: { name: true } },
    },
  });
  if (!paper) return null;

  if (req.membership!.role === 'SCHOOL_ADMIN') return paper;
  if (paper.createdBy === req.user!.id) return paper;

  if (
    paper.classroomId &&
    (await holdsSubjectInClassroom(
      tenantId,
      req.membership!.id,
      paper.classroomId,
      paper.subjectId,
    ))
  ) {
    return paper;
  }

  // The class teacher reads every subject's work in their own room — a
  // relationship to the room, as in teacherScope's read rules. Reading only:
  // setting a paper still needs the subject (`loadPaperAudience`).
  if (paper.classroomId) {
    const theirRoom = await prisma.classroom.findFirst({
      where: { id: paper.classroomId, tenantId, classTeacherMembershipId: req.membership!.id },
      select: { id: true },
    });
    if (theirRoom) return paper;
  }

  // Seeded GLOBAL content has no classroom to hold a subject in, so it falls
  // back to the subject scope the caller holds anywhere in this school.
  const subjects = assignedSubjects(req);
  if (!paper.classroomId && subjects && subjects.includes(paper.subject.name)) return paper;

  return null;
}

/**
 * GET /api/v1/teacher/classrooms?year=
 *
 * The caller's own classes, each with the subjects THEY hold in it — not the
 * classroom's full scope, which would tell a Mathematics teacher exactly what
 * their colleagues take. It is also the list a paper upload picks from, so the
 * shape is "what may I set a paper for", answered once on the server.
 *
 * A class teacher sees their room even holding no subject in it (`subjects`
 * empty, `isClassTeacher` set): they read its work, but setting a paper is for
 * whoever teaches the subject. A school admin holds no scope rows and would
 * see nothing, so they get every classroom in their own tenant with the
 * subjects that classroom's cohort offers — "unscoped within your own school".
 *
 * One academic year: the school's current one by default. A previous year's
 * classes come back `readOnly` — listed to open last year's papers, never to
 * set a new one (the create routes refuse them with 409 regardless).
 */
/** Former students listed at once; a search narrows past it. */
const PAST_RECORDS_LIMIT = 50;

/**
 * GET /api/v1/teacher/past-records?q=&classroomId=
 *
 * The caller's former students: everyone whose place in one of the caller's
 * classes has ended — moved to another class or section, or the class's year
 * is over — with what they sat there. A class's papers are its record and its
 * teachers keep them after the students move on, while the students start
 * afresh in their new class (`canAccessPaper` holds both halves).
 *
 * Only that class's sittings: whatever a student sits in their new class
 * belongs to that class's teachers. Searched by name or admission number.
 */
teacherRouter.get(
  '/past-records',
  rateLimit({ windowMs: 60_000, max: 60, label: 'past-records', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = pastRecordsQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid search.');
    const { q, classroomId } = parsed.data;
    const tenantId = req.tenant!.id;
    const staffId = req.membership!.id;

    // A place that has ended: the student left, or the class's year is over.
    const ended = {
      OR: [{ leftAt: { not: null } }, { classroom: { archivedAt: { not: null } } }],
    } satisfies Prisma.ClassroomEnrollmentWhereInput;

    const rooms = await prisma.classroom.findMany({
      where: {
        ...staffClassroomsWhere(tenantId, staffId),
        enrollments: { some: { tenantId, ...ended } },
      },
      orderBy: [{ archivedAt: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, archivedAt: true, academicYear: { select: { label: true } } },
    });
    const classrooms = rooms.map((room) => ({
      id: room.id,
      name: room.name,
      yearLabel: room.academicYear?.label ?? null,
      archived: room.archivedAt !== null,
    }));
    const roomIds = rooms.map((room) => room.id).filter((id) => !classroomId || id === classroomId);
    if (roomIds.length === 0) {
      return ok(res, { students: [], classrooms, truncated: false } satisfies PastRecordsDTO);
    }

    const needle = q?.trim() || null;
    const asId = needle ? normalizeLoginIdentifier(needle) : null;
    const places = await prisma.classroomEnrollment.findMany({
      where: {
        tenantId,
        classroomId: { in: roomIds },
        ...ended,
        membership: {
          tenantId,
          role: 'STUDENT',
          ...(needle
            ? {
                OR: [
                  { user: { name: { contains: needle, mode: 'insensitive' as const } } },
                  ...(asId
                    ? [
                        {
                          studentProfile: {
                            admissionNumber: { contains: asId, mode: 'insensitive' as const },
                          },
                        },
                        {
                          user: {
                            loginIdentifiers: {
                              some: { tenantId, identifierNormalized: { contains: asId } },
                            },
                          },
                        },
                      ]
                    : []),
                ],
              }
            : {}),
        },
      },
      orderBy: [{ leftAt: 'desc' }, { enrolledAt: 'desc' }],
      take: PAST_RECORDS_LIMIT * 4,
      select: {
        classroomId: true,
        enrolledAt: true,
        leftAt: true,
        membership: {
          select: {
            user: {
              select: {
                id: true,
                name: true,
                loginIdentifiers: {
                  where: { tenantId, active: true },
                  orderBy: { createdAt: 'asc' },
                  take: 1,
                  select: { displayIdentifier: true },
                },
              },
            },
            studentProfile: { select: { admissionNumber: true } },
          },
        },
      },
    });

    const roomById = new Map(classrooms.map((room) => [room.id, room]));
    const students = new Map<string, PastRecordStudentDTO>();
    let truncated = false;
    for (const place of places) {
      const user = place.membership.user;
      let student = students.get(user.id);
      if (!student) {
        if (students.size >= PAST_RECORDS_LIMIT) {
          truncated = true;
          continue;
        }
        student = {
          userId: user.id,
          name: user.name,
          admissionNumber:
            place.membership.studentProfile?.admissionNumber ??
            user.loginIdentifiers[0]?.displayIdentifier ??
            null,
          classes: [],
        };
        students.set(user.id, student);
      }
      const room = roomById.get(place.classroomId)!;
      student.classes.push({
        classroomId: room.id,
        classroomName: room.name,
        yearLabel: room.yearLabel,
        archived: room.archived,
        enrolledAt: place.enrolledAt.toISOString(),
        leftAt: place.leftAt?.toISOString() ?? null,
        sittings: [],
      });
    }

    // What they sat in those classes: the papers set for them, and nothing else.
    const sittings = await prisma.studentPaper.findMany({
      where: {
        tenantId,
        studentId: { in: [...students.keys()] },
        paper: { classroomId: { in: roomIds } },
      },
      orderBy: { startedAt: 'desc' },
      select: {
        id: true,
        studentId: true,
        status: true,
        submittedAt: true,
        paper: { select: { title: true, totalMarks: true, classroomId: true } },
        questionResults: { select: { finalBin: true, earnedMarks: true } },
      },
    });
    for (const sitting of sittings) {
      const place = students
        .get(sitting.studentId)
        ?.classes.find((c) => c.classroomId === sitting.paper.classroomId);
      if (!place) continue;
      const bins = Object.fromEntries(BIN_COLORS.map((bin) => [bin, 0])) as Record<
        (typeof BIN_COLORS)[number],
        number
      >;
      for (const result of sitting.questionResults) bins[result.finalBin] += 1;
      place.sittings.push({
        studentPaperId: sitting.id,
        paperTitle: sitting.paper.title,
        status: sitting.status,
        submittedAt: sitting.submittedAt?.toISOString() ?? null,
        earnedMarks: sitting.questionResults.reduce((sum, result) => sum + result.earnedMarks, 0),
        totalMarks: sitting.paper.totalMarks,
        bins,
      });
    }

    ok(res, { students: [...students.values()], classrooms, truncated } satisfies PastRecordsDTO);
  }),
);

teacherRouter.get(
  '/classrooms',
  asyncHandler(async (req, res) => {
    const parsed = teacherYearQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid academic year.');
    const year = await teacherYear(req, parsed.data);
    if (!year) return fail(res, 404, 'No such academic year.');

    const tenantId = req.tenant!.id;
    const membershipId = req.membership!.id;
    const isAdmin = req.membership!.role === 'SCHOOL_ADMIN';

    const classrooms = await prisma.classroom.findMany({
      where: {
        tenantId,
        ...classroomsOfYear(year),
        ...(isAdmin
          ? {}
          : {
              OR: [
                { teacherScope: { some: { tenantId, membershipId } } },
                { classTeacherMembershipId: membershipId },
              ],
            }),
      },
      orderBy: [{ grade: 'asc' }, { code: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        board: true,
        grade: true,
        academicYearId: true,
        archivedAt: true,
        classTeacherMembershipId: true,
        // Who is IN the class: open enrolments now, every enrolment for a
        // year that has closed (they all ended at the rollover).
        _count: {
          select: { enrollments: year.current ? { where: { leftAt: null } } : true },
        },
        teacherScope: {
          where: isAdmin ? {} : { membershipId },
          select: {
            subjectId: true,
            unitId: true,
            subject: { select: { name: true } },
            unit: { select: { name: true } },
          },
        },
      },
    });

    // An admin's classrooms carry no scope rows of their own, so their subject
    // list comes from the cohort instead.
    const adminSubjects =
      isAdmin && classrooms.length > 0
        ? await prisma.subject.findMany({
            where: {
              OR: classrooms.map((classroom) => ({
                academicYearId: classroom.academicYearId,
                board: classroom.board,
                grade: classroom.grade,
              })),
            },
            select: { id: true, name: true, board: true, grade: true, academicYearId: true },
          })
        : [];

    ok(
      res,
      classrooms.map((classroom) => ({
        id: classroom.id,
        code: classroom.code,
        name: classroom.name,
        board: classroom.board,
        grade: classroom.grade,
        studentCount: classroom._count.enrollments,
        isClassTeacher: classroom.classTeacherMembershipId === membershipId,
        readOnly: Boolean(classroom.archivedAt),
        subjects: isAdmin
          ? adminSubjects
              .filter(
                (subject) =>
                  subject.board === classroom.board &&
                  subject.grade === classroom.grade &&
                  subject.academicYearId === classroom.academicYearId,
              )
              .map((subject) => ({ id: subject.id, name: subject.name, units: null }))
          : [
              ...new Map(
                classroom.teacherScope.map((scope) => [
                  scope.subjectId,
                  {
                    id: scope.subjectId,
                    name: scope.subject.name,
                    // Null anywhere in the list means the whole subject.
                    units: classroom.teacherScope
                      .filter((each) => each.subjectId === scope.subjectId)
                      .map((each) => each.unit?.name ?? null),
                  },
                ]),
              ).values(),
            ],
      })) satisfies TeacherClassroomDTO[],
    );
  }),
);

/**
 * GET /api/v1/teacher/years — the console's year switcher.
 *
 * The school's current year, then every earlier year this caller had a class
 * in (as a subject teacher or a class teacher; a whole-school reader, every
 * year the school had classes). A year they never taught in is not offered:
 * it would only ever open onto an empty list.
 */
teacherRouter.get(
  '/years',
  asyncHandler(async (req, res) => {
    const tenantId = req.tenant!.id;
    const membershipId = req.membership!.id;
    const current = await academicYearOfTenant(prisma, tenantId);
    const mine = readsWholeTenant(req)
      ? {}
      : {
          OR: [
            { teacherScope: { some: { tenantId, membershipId } } },
            { classTeacherMembershipId: membershipId },
          ],
        };
    const [taught, classTeacherOf] = await Promise.all([
      prisma.classroom.findMany({
        where: { tenantId, ...mine },
        select: { academicYear: { select: { id: true, label: true, slug: true } } },
        distinct: ['academicYearId'],
      }),
      prisma.classroom.findMany({
        where: {
          tenantId,
          academicYearId: current.id,
          archivedAt: null,
          classTeacherMembershipId: membershipId,
        },
        orderBy: { code: 'asc' },
        select: { id: true, name: true },
      }),
    ]);
    const earlier = taught
      .map((row) => row.academicYear)
      .filter((year) => year.id !== current.id && year.slug.localeCompare(current.slug) < 0)
      .sort((a, b) => b.slug.localeCompare(a.slug));
    ok(res, {
      current: { id: current.id, label: current.label },
      years: [
        { id: current.id, label: current.label, current: true },
        ...earlier.map((year) => ({ id: year.id, label: year.label, current: false })),
      ],
      classTeacherOf,
    } satisfies TeacherYearsDTO);
  }),
);

// ────────────────── Custom papers (PDF → AI solve) ──────────────────

/**
 * POST /api/v1/teacher/custom-papers — start a paper draft: blank, or holding
 * the questions a teacher ticked from her own material ("From your content"),
 * which lands ready to review like an upload.
 */
teacherRouter.post(
  '/custom-papers',
  requireCapability('create:paper'),
  requireVerified,
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperCreateBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const audience = await loadPaperAudience(req, parsed.data.classroomId, parsed.data.subjectId);
    if (audience.kind === 'not-found') return fail(res, 404, 'Classroom not found.');
    if (audience.kind === 'archived') return fail(res, 409, ARCHIVED_CLASS);
    if (audience.kind === 'invalid-subject') {
      return fail(res, 400, 'That subject is not taught in this class.');
    }
    if (audience.kind === 'forbidden') return fail(res, 403, NO_SUBJECT_MSG);

    // Renumbered from 1 whatever the client sent: every per-row call finds
    // its row by `index`.
    const items = (parsed.data.items ?? []).map((item, i) => ({ ...item, index: i + 1 }));
    const paper = await prisma.customPaper.create({
      data: {
        tenantId: req.tenant!.id,
        teacherId: req.user!.id,
        classroomId: audience.classroom.id,
        board: audience.classroom.board,
        grade: audience.classroom.grade,
        title: parsed.data.title,
        fileName: items.length ? 'From your content' : 'Manual entry',
        status: items.length ? 'review' : 'draft',
        s3Key: null,
        subjectId: audience.subject.id,
        items: items as unknown as Prisma.InputJsonValue,
      },
    });

    ok(
      res,
      customPaperDetail({
        ...paper,
        classroom: { id: audience.classroom.id, name: audience.classroom.name },
        subjectName: audience.subject.name,
      }),
      201,
    );
  }),
);

/**
 * POST /api/v1/teacher/custom-upload
 *
 * Registers a PDF the teacher has already uploaded to S3 via
 * `POST /uploads/paper-presign`, then queues extraction and solving.
 */
teacherRouter.post(
  '/custom-upload',
  requireCapability('create:paper'),
  requireVerified,
  // Every upload is a paid AI solve, so throttle per teacher rather than per IP —
  // staff rooms share a NAT.
  rateLimit({ windowMs: 60_000, max: 5, label: 'custom-upload', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperUploadBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const { s3Key, fileName, title, classroomId, subjectId } = parsed.data;

    // Ownership: the object must live under this teacher's own prefix.
    if (!isKeyOwnedBy(s3Key, req.tenant!.id, req.user!.id, 'papers')) {
      return fail(res, 403, 'Upload does not belong to you.');
    }

    const audience = await loadPaperAudience(req, classroomId, subjectId);
    if (audience.kind === 'not-found') return fail(res, 404, 'Classroom not found.');
    if (audience.kind === 'archived') return fail(res, 409, ARCHIVED_CLASS);
    if (audience.kind === 'invalid-subject') {
      return fail(res, 400, 'That subject is not taught in this class.');
    }
    if (audience.kind === 'forbidden') return fail(res, 403, NO_SUBJECT_MSG);

    const paper = await prisma.customPaper.create({
      data: {
        tenantId: req.tenant!.id,
        teacherId: req.user!.id,
        classroomId: audience.classroom.id,
        board: audience.classroom.board,
        grade: audience.classroom.grade,
        title,
        fileName,
        status: 'processing',
        s3Key,
        subjectId: audience.subject.id,
      },
    });

    await enqueueCustomPaperExtract({ tenantId: paper.tenantId, customPaperId: paper.id });
    await recordJobQueued({
      id: paper.id,
      type: 'CUSTOM_PAPER_EXTRACT',
      tenantId: req.tenant!.id,
      studentId: req.user!.id,
    });

    ok(res, { customPaperId: paper.id, status: paper.status }, 202);
  }),
);

/** GET /api/v1/teacher/custom-papers?year= — this caller's drafts and uploads, one year at a time. */
teacherRouter.get(
  '/custom-papers',
  asyncHandler(async (req, res) => {
    const parsed = teacherYearQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid academic year.');
    const year = await teacherYear(req, parsed.data);
    if (!year) return fail(res, 404, 'No such academic year.');
    const papers = await prisma.customPaper.findMany({
      where: { tenantId: req.tenant!.id, teacherId: req.user!.id, ...papersOfYear(year) },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        fileName: true,
        s3Key: true,
        board: true,
        grade: true,
        status: true,
        error: true,
        items: true,
        classroomId: true,
        classroom: { select: { id: true, name: true, archivedAt: true } },
        subjectId: true,
        publishedPaperId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    const subjectNames = await subjectNameMap(papers.map((paper) => paper.subjectId));
    ok(
      res,
      papers.map((paper) =>
        customPaperSummary(paper, subjectNames.get(paper.subjectId ?? '') ?? null),
      ),
    );
  }),
);

type CustomPaperRecord = {
  id: string;
  title: string;
  fileName: string | null;
  s3Key: string | null;
  board: string;
  grade: string;
  status: string;
  error: string | null;
  items: unknown;
  publishedPaperId: string | null;
  classroomId: string | null;
  classroom: { id: string; name: string; archivedAt?: Date | null } | null;
  subjectId: string | null;
  subjectName?: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Serialize a CustomPaper row for the teacher panel. */
function customPaperDetail(paper: CustomPaperRecord) {
  // The editor's one reading of stored rows — the same the per-row routes and
  // publish use.
  const items = editorItems(paper.items);
  return {
    id: paper.id,
    title: paper.title,
    fileName: paper.fileName,
    board: paper.board,
    grade: paper.grade,
    status: paper.status,
    source: paper.s3Key ? 'UPLOAD' : 'MANUAL',
    classroomId: paper.classroomId,
    classroomName: paper.classroom?.name ?? null,
    subjectId: paper.subjectId,
    subjectName: paper.subjectName ?? null,
    questionCount: items.length,
    totalMarks: items.reduce((sum, item) => sum + (item.marks ?? 1), 0),
    error: paper.error,
    items,
    publishedPaperId: paper.publishedPaperId,
    hasOriginal: Boolean(paper.s3Key),
    readOnly: Boolean(paper.classroom?.archivedAt),
    createdAt: paper.createdAt.toISOString(),
    updatedAt: paper.updatedAt.toISOString(),
  };
}

function customPaperSummary(
  paper: Omit<CustomPaperRecord, 'subjectName'>,
  subjectName: string | null,
) {
  const detail = customPaperDetail({ ...paper, subjectName });
  const { items: _items, ...summary } = detail;
  return summary;
}

async function subjectNameMap(subjectIds: Array<string | null>): Promise<Map<string, string>> {
  const ids = [...new Set(subjectIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const subjects = await prisma.subject.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  return new Map(subjects.map((subject) => [subject.id, subject.name]));
}

function marksForItems(items: unknown): number {
  if (!Array.isArray(items)) return 0;
  return items.reduce((sum, item) => {
    const marks =
      typeof item === 'object' && item !== null
        ? Number((item as { marks?: unknown }).marks)
        : Number.NaN;
    return sum + (Number.isFinite(marks) && marks > 0 ? marks : 1);
  }, 0);
}

/** GET /api/v1/teacher/custom-papers/:id — poll while processing. */
teacherRouter.get(
  '/custom-papers/:id',
  asyncHandler(async (req, res) => {
    const paper = await prisma.customPaper.findFirst({
      where: { id: param(req, 'id'), tenantId: req.tenant!.id, teacherId: req.user!.id },
      select: {
        id: true,
        title: true,
        fileName: true,
        s3Key: true,
        board: true,
        grade: true,
        status: true,
        error: true,
        items: true,
        classroomId: true,
        classroom: { select: { id: true, name: true, archivedAt: true } },
        subjectId: true,
        publishedPaperId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!paper) return fail(res, 404, 'Paper not found.');
    const subjectNames = await subjectNameMap([paper.subjectId]);
    ok(
      res,
      customPaperDetail({ ...paper, subjectName: subjectNames.get(paper.subjectId ?? '') ?? null }),
    );
  }),
);

/**
 * GET /api/v1/teacher/custom-papers/:id/original — a short-lived link to the
 * PDF this paper was read from.
 *
 * Presigned, never proxied (AGENTS.md rule 7): the API decides whether the
 * caller may have the file and hands back a URL that expires in five minutes.
 * The paper is re-loaded WITH the tenant; then its author, a whole-school
 * reader, or the class teacher of the class it was set for may have it — the
 * people who answer for that class's papers. Any other id answers 404. Works
 * in a previous year too: getting last year's paper back is what it is for.
 */
teacherRouter.get(
  '/custom-papers/:id/original',
  rateLimit({ windowMs: 60_000, max: 30, label: 'paper-original', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const tenantId = req.tenant!.id;
    const paper = await prisma.customPaper.findFirst({
      where: { id: param(req, 'id'), tenantId },
      select: {
        id: true,
        teacherId: true,
        fileName: true,
        s3Key: true,
        classroom: { select: { classTeacherMembershipId: true } },
      },
    });
    const allowed =
      paper &&
      (paper.teacherId === req.user!.id ||
        readsWholeTenant(req) ||
        paper.classroom?.classTeacherMembershipId === req.membership!.id);
    if (!paper || !allowed) return fail(res, 404, 'Paper not found.');
    if (!paper.s3Key) return fail(res, 404, 'This paper was not uploaded as a file.');
    // The key was chosen by the server at upload, under the author's prefix.
    // Re-checked anyway: the prefix IS the ownership check (rule 7).
    if (!isKeyOwnedBy(paper.s3Key, tenantId, paper.teacherId, 'papers')) {
      return fail(res, 404, 'Paper not found.');
    }

    const expiresInSeconds = 300;
    try {
      const url = await presignGet(paper.s3Key, expiresInSeconds, {
        downloadName: paper.fileName || 'paper.pdf',
      });
      ok(res, { url, fileName: paper.fileName, expiresInSeconds });
    } catch (err) {
      logger.warn('Original paper presign failed', {
        customPaperId: paper.id,
        error: err instanceof Error ? err.message : String(err),
      });
      fail(res, 503, 'The original file cannot be fetched right now. Please try again shortly.');
    }
  }),
);

/** PATCH /api/v1/teacher/custom-papers/:id — save a manual or extracted draft. */
teacherRouter.patch(
  '/custom-papers/:id',
  requireCapability('create:paper'),
  requireVerified,
  asyncHandler(async (req, res) => {
    const paper = await prisma.customPaper.findFirst({
      where: { id: param(req, 'id'), tenantId: req.tenant!.id, teacherId: req.user!.id },
    });
    if (!paper) return fail(res, 404, 'Paper not found.');
    if (await inPreviousYear(paper.tenantId, paper.classroomId)) {
      return fail(res, 409, ARCHIVED_CLASS);
    }
    if (!isReviewable(paper.status)) {
      return fail(
        res,
        409,
        paper.status === 'published'
          ? 'This paper is already published.'
          : 'This paper is not ready to edit yet.',
      );
    }

    const parsed = teacherPaperEditBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
    }
    if (!parsed.data.title && !parsed.data.items) return fail(res, 400, 'Nothing to update.');

    // Every picture a row names must be this workspace's, or CWY's shared bank's.
    const items = parsed.data.items ? withStoredPictures(parsed.data.items, paper.items) : null;
    if (items) {
      const foreign = rowWithForeignPicture(items, await pictureTenants(req.tenant!.id));
      if (foreign !== null) return fail(res, 400, `Q${foreign}: that picture cannot be used here.`);
    }

    const updated = await prisma.customPaper.update({
      where: { id: paper.id },
      data: {
        ...(parsed.data.title ? { title: parsed.data.title } : {}),
        ...(items ? { items: items as unknown as Prisma.InputJsonValue } : {}),
      },
    });
    const detail = await prisma.customPaper.findFirst({
      where: { id: updated.id, tenantId: req.tenant!.id, teacherId: req.user!.id },
      select: {
        id: true,
        title: true,
        fileName: true,
        s3Key: true,
        board: true,
        grade: true,
        status: true,
        error: true,
        items: true,
        classroomId: true,
        classroom: { select: { id: true, name: true, archivedAt: true } },
        subjectId: true,
        publishedPaperId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    const subjectNames = await subjectNameMap([detail?.subjectId ?? null]);
    ok(
      res,
      detail
        ? customPaperDetail({
            ...detail,
            subjectName: subjectNames.get(detail.subjectId ?? '') ?? null,
          })
        : null,
    );
  }),
);

/**
 * POST /api/v1/teacher/custom-papers/:id/generate-content — draft TEAM for one
 * row. `fill` writes only the asked parts that are blank and leaves what the
 * teacher wrote; `rewrite` replaces the asked parts. Whatever AI wrote is
 * flagged `aiDrafted` until the teacher edits it, and an MCQ key is never the
 * AI's. Rows are found by their 1-based `index`.
 */
teacherRouter.post(
  '/custom-papers/:id/generate-content',
  requireCapability('create:paper'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'paper-content', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperGenerateBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');

    const paper = await prisma.customPaper.findFirst({
      where: { id: param(req, 'id'), tenantId: req.tenant!.id, teacherId: req.user!.id },
    });
    if (!paper) return fail(res, 404, 'Paper not found.');
    if (await inPreviousYear(paper.tenantId, paper.classroomId)) {
      return fail(res, 409, ARCHIVED_CLASS);
    }
    if (!isReviewable(paper.status)) return fail(res, 409, 'This paper is not editable.');

    const items = editorItems(paper.items);
    const itemIndex = items.findIndex((item) => item.index === parsed.data.index);
    if (itemIndex < 0) return fail(res, 404, 'Question not found in this paper.');
    const item = items[itemIndex]!;
    if (!item.question?.trim()) {
      return fail(res, 400, 'Write the question before asking AI for its TEAM.');
    }

    const subjectNames = await subjectNameMap([paper.subjectId]);
    const concepts = paper.subjectId
      ? await conceptsForSubject(req.tenant!.id, paper.subjectId)
      : [];
    try {
      items[itemIndex] = await draftRowTeam({
        board: paper.board,
        grade: paper.grade,
        subjectName: subjectNames.get(paper.subjectId ?? '') ?? '',
        item,
        parts: parsed.data.parts,
        mode: parsed.data.mode,
        concepts,
        pdfKey: paper.s3Key,
      });
    } catch (err) {
      return aiFailure(req, res, err, 'team');
    }

    const updated = await prisma.customPaper.update({
      where: { id: paper.id },
      data: { items: items as unknown as Prisma.InputJsonValue },
    });
    const detail = await prisma.customPaper.findFirst({
      where: { id: updated.id, tenantId: req.tenant!.id, teacherId: req.user!.id },
      select: {
        id: true,
        title: true,
        fileName: true,
        s3Key: true,
        board: true,
        grade: true,
        status: true,
        error: true,
        items: true,
        classroomId: true,
        classroom: { select: { id: true, name: true, archivedAt: true } },
        subjectId: true,
        publishedPaperId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    ok(
      res,
      detail
        ? customPaperDetail({
            ...detail,
            subjectName: subjectNames.get(detail.subjectId ?? '') ?? null,
          })
        : null,
    );
  }),
);

/**
 * POST /api/v1/teacher/custom-papers/:id/marking-schemes — the editor's
 * "Generate marking scheme": one written row's (`index`), or every written row
 * without one. Each is built on its row's own answer, which is left alone, and
 * flagged as an AI draft until the teacher edits it. Merged into the rows as
 * they stand when the AI answers, so an edit saved meanwhile is kept.
 */
teacherRouter.post(
  '/custom-papers/:id/marking-schemes',
  requireCapability('create:paper'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 10, label: 'paper-schemes', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = paperMarkingSchemeBody.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');
    const { index } = parsed.data;

    // The author's own draft, in this workspace — found by both, never by id alone.
    const owned = { id: param(req, 'id'), tenantId: req.tenant!.id, teacherId: req.user!.id };
    const paper = await prisma.customPaper.findFirst({ where: owned });
    if (!paper) return fail(res, 404, 'Paper not found.');
    if (await inPreviousYear(paper.tenantId, paper.classroomId)) {
      return fail(res, 409, ARCHIVED_CLASS);
    }
    if (!isReviewable(paper.status)) return fail(res, 409, 'This paper is not editable.');
    const items = editorItems(paper.items);
    if (index !== undefined && !items.some((item) => item.index === index)) {
      return fail(res, 404, 'Question not found in this paper.');
    }

    const subjectNames = await subjectNameMap([paper.subjectId]);
    let drafted: Awaited<ReturnType<typeof draftRowSchemes>>;
    try {
      drafted = await draftRowSchemes({
        board: paper.board,
        grade: paper.grade,
        subjectName: subjectNames.get(paper.subjectId ?? '') ?? '',
        items,
        index,
      });
    } catch (err) {
      return aiFailure(req, res, err, 'marking_scheme');
    }
    if (drafted.asked.length === 0) {
      return fail(
        res,
        400,
        index === undefined
          ? 'Every written question already has a marking scheme.'
          : 'A marking scheme is for a written question with its question written in.',
      );
    }

    const latest = await prisma.customPaper.findFirst({ where: owned });
    if (!latest || !isReviewable(latest.status)) {
      return fail(res, 409, 'This paper is not editable.');
    }
    const merged = withDraftedSchemes(
      editorItems(latest.items),
      drafted.schemes,
      index === undefined,
    );
    if (merged.written === 0) {
      return fail(
        res,
        502,
        'The AI could not write a marking scheme just now. Try again, or write it yourself.',
      );
    }
    await prisma.customPaper.update({
      where: { id: latest.id },
      data: { items: merged.items as unknown as Prisma.InputJsonValue },
    });
    const detail = await prisma.customPaper.findFirst({
      where: owned,
      select: {
        id: true,
        title: true,
        fileName: true,
        s3Key: true,
        board: true,
        grade: true,
        status: true,
        error: true,
        items: true,
        classroomId: true,
        classroom: { select: { id: true, name: true, archivedAt: true } },
        subjectId: true,
        publishedPaperId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    ok(
      res,
      detail
        ? customPaperDetail({
            ...detail,
            subjectName: subjectNames.get(detail.subjectId ?? '') ?? null,
          })
        : null,
    );
  }),
);

/**
 * POST /api/v1/teacher/custom-papers/:id/tag — re-read one row and tag it with
 * the real sub-topic it names. Deterministic (a word match against the
 * subject's syllabus), so it works with no AI and costs nothing. A row nothing
 * matches keeps its tag, and the response says so (`tag: null`).
 */
teacherRouter.post(
  '/custom-papers/:id/tag',
  requireCapability('create:paper'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 60, label: 'paper-tag', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperTagBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');

    const paper = await prisma.customPaper.findFirst({
      where: { id: param(req, 'id'), tenantId: req.tenant!.id, teacherId: req.user!.id },
      select: {
        id: true,
        title: true,
        fileName: true,
        s3Key: true,
        board: true,
        grade: true,
        status: true,
        error: true,
        items: true,
        classroomId: true,
        classroom: { select: { id: true, name: true, archivedAt: true } },
        subjectId: true,
        publishedPaperId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!paper) return fail(res, 404, 'Paper not found.');
    if (paper.classroom?.archivedAt) return fail(res, 409, ARCHIVED_CLASS);
    if (!isReviewable(paper.status)) return fail(res, 409, 'This paper is not editable.');

    const items = editorItems(paper.items);
    const itemIndex = items.findIndex((item) => item.index === parsed.data.index);
    if (itemIndex < 0) return fail(res, 404, 'Question not found in this paper.');

    const concepts = paper.subjectId
      ? await conceptsForSubject(req.tenant!.id, paper.subjectId)
      : [];
    const tag = tagConcept(items[itemIndex]!.question, concepts);
    let saved = paper;
    if (tag) {
      items[itemIndex] = { ...items[itemIndex]!, subtopicId: tag.subtopicId, concept: tag.name };
      const updated = await prisma.customPaper.update({
        where: { id: paper.id },
        data: { items: items as unknown as Prisma.InputJsonValue },
        select: { items: true, updatedAt: true },
      });
      saved = { ...paper, ...updated };
    }
    const subjectNames = await subjectNameMap([paper.subjectId]);
    ok(res, {
      ...customPaperDetail({
        ...saved,
        subjectName: subjectNames.get(paper.subjectId ?? '') ?? null,
      }),
      tag,
    });
  }),
);

/**
 * POST /api/v1/teacher/custom-papers/:id/figures — find the figures in the
 * uploaded PDF and put each, cut out, in its question or its option. For a
 * paper read before figures were cut at upload, and for figures that could not
 * be cut then. Answers the Job id to poll; the editor is held still meanwhile.
 */
teacherRouter.post(
  '/custom-papers/:id/figures',
  requireCapability('create:paper'),
  requireVerified,
  // A paid read of the whole PDF.
  rateLimit({ windowMs: 60_000, max: 5, label: 'paper-figures', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const paper = await prisma.customPaper.findFirst({
      where: { id: param(req, 'id'), tenantId: req.tenant!.id, teacherId: req.user!.id },
      select: { id: true, status: true, s3Key: true, classroom: { select: { archivedAt: true } } },
    });
    if (!paper) return fail(res, 404, 'Paper not found.');
    if (paper.classroom?.archivedAt) return fail(res, 409, ARCHIVED_CLASS);
    if (!isReviewable(paper.status)) return fail(res, 409, 'This paper is not editable.');
    if (!paper.s3Key) {
      return fail(res, 400, 'This paper was typed in, so there is no PDF to find pictures in.');
    }
    const jobId = await startFigureSearch({
      customPaperId: paper.id,
      tenantId: req.tenant!.id,
      userId: req.user!.id,
    });
    ok(res, { jobId }, 202);
  }),
);

/**
 * POST /api/v1/teacher/custom-papers/:id/videos — find one row's YouTube
 * videos again. An upload finds three for every row while it is read;
 * this is for a row typed in, picked from the bank or re-tagged since, and
 * replaces what the row had only when it finds some.
 */
teacherRouter.post(
  '/custom-papers/:id/videos',
  requireCapability('create:paper'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'paper-videos', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperVideosBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');

    const paper = await prisma.customPaper.findFirst({
      where: { id: param(req, 'id'), tenantId: req.tenant!.id, teacherId: req.user!.id },
      select: {
        id: true,
        title: true,
        fileName: true,
        s3Key: true,
        board: true,
        grade: true,
        status: true,
        error: true,
        items: true,
        classroomId: true,
        classroom: { select: { id: true, name: true, archivedAt: true } },
        subjectId: true,
        publishedPaperId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!paper) return fail(res, 404, 'Paper not found.');
    if (paper.classroom?.archivedAt) return fail(res, 409, ARCHIVED_CLASS);
    if (!isReviewable(paper.status)) return fail(res, 409, 'This paper is not editable.');

    const items = editorItems(paper.items);
    const itemIndex = items.findIndex((item) => item.index === parsed.data.index);
    if (itemIndex < 0) return fail(res, 404, 'Question not found in this paper.');
    const item = items[itemIndex]!;

    const [subjectNames, concepts] = await Promise.all([
      subjectNameMap([paper.subjectId]),
      paper.subjectId ? conceptsForSubject(req.tenant!.id, paper.subjectId) : Promise.resolve([]),
    ]);
    const subjectName = subjectNames.get(paper.subjectId ?? '') ?? '';
    const videos = await findRowVideos(req, res, {
      board: paper.board,
      grade: paper.grade,
      subjectName,
      concepts,
      item,
    });
    if (!videos) return;

    items[itemIndex] = { ...item, videos };
    const updated = await prisma.customPaper.update({
      where: { id: paper.id },
      data: { items: items as unknown as Prisma.InputJsonValue },
      select: { items: true, updatedAt: true },
    });
    ok(res, customPaperDetail({ ...paper, ...updated, subjectName: subjectName || null }));
  }),
);

/**
 * POST /api/v1/teacher/custom-papers/:id/similar — draft one row's similar
 * questions again: the questions a student meets at tries 2 and 3 instead of
 * this one. An upload drafts them for every row; this is for a row typed in
 * by hand, edited past them, or whose drafts the teacher did not like.
 * Replaces the row's similar questions only when AI wrote some that passed.
 */
teacherRouter.post(
  '/custom-papers/:id/similar',
  requireCapability('create:paper'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'paper-similar', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperSimilarBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');

    const paper = await prisma.customPaper.findFirst({
      where: { id: param(req, 'id'), tenantId: req.tenant!.id, teacherId: req.user!.id },
      select: {
        id: true,
        title: true,
        fileName: true,
        s3Key: true,
        board: true,
        grade: true,
        status: true,
        error: true,
        items: true,
        classroomId: true,
        classroom: { select: { id: true, name: true, archivedAt: true } },
        subjectId: true,
        publishedPaperId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!paper) return fail(res, 404, 'Paper not found.');
    if (paper.classroom?.archivedAt) return fail(res, 409, ARCHIVED_CLASS);
    if (!isReviewable(paper.status)) return fail(res, 409, 'This paper is not editable.');

    const items = editorItems(paper.items);
    const itemIndex = items.findIndex((item) => item.index === parsed.data.index);
    if (itemIndex < 0) return fail(res, 404, 'Question not found in this paper.');
    const item = items[itemIndex]!;
    if (!item.question?.trim() || !item.answer?.trim()) {
      return fail(res, 400, 'Write the question and its answer before asking for similar ones.');
    }

    let drafted: CustomPaperItem | null;
    try {
      drafted = await draftRowSimilar({
        board: paper.board,
        grade: paper.grade,
        subjectId: paper.subjectId,
        item,
        pdfKey: paper.s3Key,
        owner: { tenantId: req.tenant!.id, userId: req.user!.id },
      });
    } catch (err) {
      return aiFailure(req, res, err, 'similar');
    }
    if (!drafted) {
      return fail(
        res,
        503,
        'AI could not write similar questions for this one right now. Try again, or write them yourself.',
      );
    }
    items[itemIndex] = drafted;
    const updated = await prisma.customPaper.update({
      where: { id: paper.id },
      data: { items: items as unknown as Prisma.InputJsonValue },
      select: { items: true, updatedAt: true },
    });
    const subjectNames = await subjectNameMap([paper.subjectId]);
    ok(
      res,
      customPaperDetail({
        ...paper,
        ...updated,
        subjectName: subjectNames.get(paper.subjectId ?? '') ?? null,
      }),
    );
  }),
);

/**
 * POST /api/v1/teacher/custom-papers/:id/publish — go live to students.
 *
 * After this the paper flows through the UNCHANGED exam machinery: students start
 * it, the attempt ladder reveals the AI hint as `tipsText` after the first
 * attempt, grading runs synchronously for MCQ or through the worker for
 * descriptive, and `finalizeAttempt` writes the QuestionResult and TaskCard — so
 * the dashboard bins work with no extra code.
 */
teacherRouter.post(
  '/custom-papers/:id/publish',
  requireCapability('publish:paper'),
  requireVerified,
  asyncHandler(async (req, res) => {
    const cp = await prisma.customPaper.findFirst({
      where: { id: param(req, 'id'), tenantId: req.tenant!.id },
    });
    if (!cp || cp.teacherId !== req.user!.id) return fail(res, 404, 'Paper not found.');
    if (cp.publishedPaperId) return fail(res, 409, 'This paper is already published.');
    if (await inPreviousYear(cp.tenantId, cp.classroomId)) return fail(res, 409, ARCHIVED_CLASS);
    if (!isReviewable(cp.status)) {
      return fail(res, 409, 'This paper is not ready to publish yet.');
    }

    // The subject and the class are chosen AT UPLOAD and checked against the
    // caller's scope there. A row without them predates that, and there is
    // nothing to infer them from: guessing a subject from the teacher's other
    // classes would publish a paper to an audience nobody chose.
    const { subjectId } = cp;
    if (!subjectId || !cp.classroomId) {
      return fail(res, 400, 'This upload has no class. Upload it again to choose one.');
    }

    // The one publish rule, shared with the platform's past papers.
    const prepared = publishableItems(cp.items);
    if (!prepared.ok) return fail(res, 400, prepared.error);
    const { items } = prepared;

    // A row tagged with a REAL sub-topic of this subject is published under
    // it, so its results land in the syllabus the class report reads. The id
    // is re-checked against the subject's own list rather than trusted: a
    // stale or foreign id falls back to the concept label like an untagged row.
    const concepts = await conceptsForSubject(req.tenant!.id, subjectId);
    const conceptById = new Map(concepts.map((c) => [c.subtopicId, c]));
    const subjectName = (await subjectNameMap([subjectId])).get(subjectId) ?? '';
    const taggedIds = [
      ...new Set(
        items
          .map((item) => item.subtopicId)
          .filter((id): id is string => Boolean(id && conceptById.has(id))),
      ),
    ];
    const taggedRows = await prisma.subTopic.findMany({
      where: { id: { in: taggedIds } },
      select: { id: true, conceptKey: true },
    });
    const conceptKeys = new Map(taggedRows.map((row) => [row.id, row.conceptKey]));
    const realTag = (item: CustomPaperItem) =>
      item.subtopicId && conceptKeys.has(item.subtopicId)
        ? conceptById.get(item.subtopicId)
        : undefined;

    const paperId = await prisma.$transaction(async (tx) => {
      // Atomic claim. The pre-checks above raced outside the transaction, so two
      // concurrent publishes could both see a null publishedPaperId. Only ONE can
      // flip the status; the loser gets count 0 and a 409.
      const claimed = await tx.customPaper.updateMany({
        where: { id: cp.id, publishedPaperId: null, status: { in: [...REVIEWABLE] } },
        data: { status: 'publishing' },
      });
      if (claimed.count === 0) return null;

      // Untagged rows only: one chapter per paper, named after it, with one
      // subtopic per distinct concept — the dashboard's sack chips group by
      // those. Created through the curriculum service so they carry the same
      // keys as seeded nodes; a question tagged against a hand-made node with
      // no conceptKey would vanish at the next syllabus roll-over.
      const conceptNames = [
        ...new Set(
          items
            .filter((item) => !realTag(item))
            .map((item) => (item.concept ?? '').trim() || 'General'),
        ),
      ];
      const materialized = conceptNames.length
        ? await ensureUploadChapter(tx, subjectId, cp.title, conceptNames)
        : null;

      const questionIds: string[] = [];
      let totalMarks = 0;
      for (const item of items) {
        const type = questionTypeFor(item);
        const tagged = realTag(item);
        const concept = (item.concept ?? '').trim() || 'General';
        const anchor = tagged
          ? { id: tagged.subtopicId, conceptKey: conceptKeys.get(tagged.subtopicId)! }
          : materialized!.subtopics.get(concept)!;
        // The row's question, and beside it the similar questions a student
        // meets at tries 2 and 3, grouped with it.
        const published = await publishRowWithSimilar(tx, {
          item,
          type,
          place: placeOf(cp.board, cp.grade, subjectName, cp.title, tagged, concept),
          createdBy: req.user!.id,
          data: (fields, role) => ({
            ...fields,
            options: fields.options as Prisma.InputJsonValue | undefined,
            workedExamples: fields.workedExamples as unknown as Prisma.InputJsonValue[],
            commonErrors: fields.commonErrors as unknown as Prisma.InputJsonValue[],
            videos: fields.videos as unknown as Prisma.InputJsonValue[],

            images: fields.images as unknown as Prisma.InputJsonValue[],
            subtopicId: anchor.id,
            conceptKey: anchor.conceptKey,
            // Teacher-authored, so TENANT-owned: visible only inside this
            // school. The CHECK constraint requires the pair to agree.
            visibility: 'TENANT',
            ownerTenantId: cp.tenantId,
            board: cp.board,
            grade: cp.grade,
            tags: [
              'teacher_upload',
              `custom:${cp.id}`,
              ...(role === 'similar' ? [SIMILAR_QUESTION_TAG] : []),
            ],
          }),
        });
        questionIds.push(published.id);
        totalMarks += published.maxMarks;
      }
      // The clock a student counts down from: the sum of the questions' own
      // times — the same figure the editor showed as "about N min".
      const totalSeconds = paperSeconds(
        items.map((item) => ({ ...item, type: questionTypeFor(item) })),
      );

      const paper = await tx.paper.create({
        data: {
          title: cp.title,
          subjectId: subjectId,
          board: cp.board,
          grade: cp.grade,
          questionIds,
          totalMarks,
          totalSeconds,
          timerMode: 'ADVISORY',
          mode: 'EXAM',
          source: 'TEACHER_UPLOAD',
          createdBy: req.user!.id,
          // The audience, carried through from the upload. It is what decides
          // who may sit this paper and — with the subject — who may read its
          // results once they exist.
          classroomId: cp.classroomId,
          // Replaces the `school` slug stamp. Discovery and the exam-start guard
          // now compare foreign keys instead of two self-reported strings.
          visibility: 'TENANT',
          ownerTenantId: cp.tenantId,
        },
      });

      await tx.customPaper.update({
        where: { id: cp.id },
        data: {
          status: 'published',
          publishedPaperId: paper.id,
          subjectId: subjectId,
        },
      });

      return paper.id;
    });

    if (!paperId) {
      // The client treats this as "already done", not an error.
      return fail(res, 409, 'This paper is already published (or publishing).');
    }

    logger.info('Custom paper published', { customPaperId: cp.id, paperId });
    ok(
      res,
      {
        paperId,
        title: cp.title,
        questionCount: items.length,
        totalMarks: items.reduce((a, item) => a + (item.marks ?? 1), 0),
      },
      201,
    );
  }),
);

// ────────────────────────── Papers and roster ──────────────────────────

/**
 * GET /api/v1/teacher/papers?board=&grade=&year= — one row per draft or
 * published paper, for one academic year (the school's current one by
 * default). An UPLOAD row says which file it was and when, and whether the
 * original can still be downloaded.
 */
teacherRouter.get(
  '/papers',
  asyncHandler(async (req, res) => {
    const parsed = z
      .object({ board: zBoard.optional(), grade: zGrade.optional() })
      .extend(teacherYearQuery.shape)
      .safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid board or grade filter.');
    const year = await teacherYear(req, parsed.data);
    if (!year) return fail(res, 404, 'No such academic year.');

    const customPapers = await prisma.customPaper.findMany({
      where: {
        tenantId: req.tenant!.id,
        teacherId: req.user!.id,
        ...papersOfYear(year),
        ...(parsed.data.board ? { board: parsed.data.board } : {}),
        ...(parsed.data.grade ? { grade: parsed.data.grade } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        title: true,
        fileName: true,
        s3Key: true,
        board: true,
        grade: true,
        status: true,
        items: true,
        classroomId: true,
        classroom: { select: { id: true, name: true, archivedAt: true } },
        subjectId: true,
        publishedPaperId: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    const publishedIds = customPapers
      .map((paper) => paper.publishedPaperId)
      .filter((id): id is string => Boolean(id));
    const published = publishedIds.length
      ? await prisma.paper.findMany({
          where: { id: { in: publishedIds }, ownerTenantId: req.tenant!.id },
          select: { id: true, totalMarks: true, questionIds: true },
        })
      : [];
    const publishedById = new Map(published.map((paper) => [paper.id, paper]));
    const subjectNames = await subjectNameMap(customPapers.map((paper) => paper.subjectId));

    const rows = customPapers.map((paper): TeacherPaperListItem => {
      const live = paper.publishedPaperId ? publishedById.get(paper.publishedPaperId) : null;
      const items = Array.isArray(paper.items) ? paper.items : [];
      const upload = Boolean(paper.s3Key);
      return {
        id: paper.id,
        paperId: paper.publishedPaperId,
        title: paper.title,
        board: paper.board,
        grade: paper.grade,
        source: upload ? 'UPLOAD' : 'MANUAL',
        status: paper.status as TeacherPaperListItem['status'],
        classroomId: paper.classroomId,
        classroomName: paper.classroom?.name ?? null,
        subjectId: paper.subjectId,
        subjectName: subjectNames.get(paper.subjectId ?? '') ?? null,
        questionCount: live?.questionIds.length ?? items.length,
        totalMarks: live?.totalMarks ?? marksForItems(items),
        createdAt: paper.createdAt.toISOString(),
        updatedAt: paper.updatedAt.toISOString(),
        // The draft is created the moment the PDF is registered, so its
        // creation IS the upload.
        fileName: upload ? paper.fileName : null,
        uploadedAt: upload ? paper.createdAt.toISOString() : null,
        hasOriginal: upload,
        readOnly: Boolean(paper.classroom?.archivedAt),
      };
    });

    // Keep older teacher-created papers visible if they predate the staging row.
    // A withdrawn one has been removed from this list (and its row deleted), so
    // it does not come back here as one with no row.
    const represented = new Set(publishedIds);
    const legacy = await prisma.paper.findMany({
      where: {
        createdBy: req.user!.id,
        visibility: 'TENANT',
        ownerTenantId: req.tenant!.id,
        withdrawnAt: null,
        ...papersOfYear(year),
        ...(represented.size ? { id: { notIn: [...represented] } } : {}),
        ...(parsed.data.board ? { board: parsed.data.board } : {}),
        ...(parsed.data.grade ? { grade: parsed.data.grade } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        title: true,
        board: true,
        grade: true,
        totalMarks: true,
        questionIds: true,
        subjectId: true,
        classroomId: true,
        classroom: { select: { id: true, name: true, archivedAt: true } },
        subject: { select: { name: true } },
        createdAt: true,
        updatedAt: true,
      },
    });

    ok(
      res,
      [
        ...rows,
        ...legacy.map((paper): TeacherPaperListItem => ({
          id: paper.id,
          paperId: paper.id,
          title: paper.title,
          board: paper.board,
          grade: paper.grade,
          source: 'MANUAL',
          status: 'published',
          classroomId: paper.classroomId,
          classroomName: paper.classroom?.name ?? null,
          subjectId: paper.subjectId,
          subjectName: paper.subject.name,
          questionCount: paper.questionIds.length,
          totalMarks: paper.totalMarks,
          createdAt: paper.createdAt.toISOString(),
          updatedAt: paper.updatedAt.toISOString(),
          fileName: null,
          uploadedAt: null,
          hasOriginal: false,
          readOnly: Boolean(paper.classroom?.archivedAt),
        })),
      ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    );
  }),
);

const emptyBinCounts = (): Record<BinColor, number> => ({
  GREEN: 0,
  PURPLE: 0,
  BLUE: 0,
  ORANGE: 0,
  PINK: 0,
});

/**
 * GET /api/v1/teacher/roster?board=&grade=
 *
 * Cross-paper, unlike the per-paper overview: every student who has sat one of
 * this teacher's papers, their current bucket distribution, and the per-bucket
 * detail rows the analytics dashboard drills into.
 */
teacherRouter.get(
  '/roster',
  asyncHandler(async (req, res) => {
    const parsed = z
      .object({ board: zBoard, grade: zGrade })
      .extend(teacherYearQuery.shape)
      .safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'board and grade are required.');
    const { board, grade } = parsed.data;
    const year = await teacherYear(req, parsed.data);
    if (!year) return fail(res, 404, 'No such academic year.');

    // A school admin sees every sitting in their OWN tenant; a teacher sees
    // only sittings of papers they created. Both are bounded by tenantId, which
    // the previous `role === 'ADMIN' ? {} : …` was not.
    const paperFilter = req.membership!.role === 'SCHOOL_ADMIN' ? {} : { createdBy: req.user!.id };
    const sessions = await prisma.studentPaper.findMany({
      where: {
        tenantId: req.tenant!.id,
        paper: { board, grade, ...paperFilter, ...papersOfYear(year) },
      },
      select: { studentId: true },
      distinct: ['studentId'],
    });
    const studentIds = sessions.map((s) => s.studentId);
    if (studentIds.length === 0) {
      return ok(res, {
        bucketCounts: emptyBinCounts(),
        students: [],
        byBucket: { GREEN: [], PURPLE: [], BLUE: [], ORANGE: [], PINK: [] },
      });
    }

    const names = await resolveStudentNames(studentIds);

    const cards = await prisma.taskCard.findMany({
      where: { studentId: { in: studentIds }, question: { board, grade } },
      select: {
        studentId: true,
        questionId: true,
        currentBin: true,
        question: {
          select: {
            prompt: true,
            subtopic: { select: { name: true, topic: { select: { name: true } } } },
          },
        },
      },
    });

    const bucketCounts = emptyBinCounts();
    const byStudentBins = new Map<string, Record<BinColor, number>>();
    const byBucket: Record<
      BinColor,
      Array<{
        studentId: string;
        studentName: string;
        questionId: string;
        questionText: string;
        topicName: string;
        subtopicName: string;
      }>
    > = { GREEN: [], PURPLE: [], BLUE: [], ORANGE: [], PINK: [] };

    for (const card of cards) {
      bucketCounts[card.currentBin] += 1;
      const perStudent = byStudentBins.get(card.studentId) ?? emptyBinCounts();
      perStudent[card.currentBin] += 1;
      byStudentBins.set(card.studentId, perStudent);
      byBucket[card.currentBin].push({
        studentId: card.studentId,
        studentName: names.get(card.studentId) ?? card.studentId,
        questionId: card.questionId,
        questionText: card.question.prompt ?? '',
        topicName: card.question.subtopic.topic.name,
        subtopicName: card.question.subtopic.name,
      });
    }

    ok(res, {
      bucketCounts,
      students: studentIds
        .map((id) => ({
          studentId: id,
          studentName: names.get(id) ?? id,
          bucketCounts: byStudentBins.get(id) ?? emptyBinCounts(),
        }))
        .sort((a, b) => a.studentName.localeCompare(b.studentName)),
      byBucket,
    });
  }),
);

/** GET /api/v1/teacher/papers/:paperId/overview — cached 5 minutes. */
teacherRouter.get(
  '/papers/:paperId/overview',
  asyncHandler(async (req, res) => {
    const paperId = param(req, 'paperId');
    // The guard runs BEFORE the cache, so a denied teacher cannot read another
    // teacher's cached overview.
    const paper = await loadTeacherPaper(req, paperId);
    if (!paper) return fail(res, 403, 'You do not have access to this paper.');

    ok(
      res,
      await getOrSetTeacherOverview(req.tenant!.id, paperId, () =>
        computeOverview(paperId, req.tenant!.id),
      ),
    );
  }),
);

/** GET /api/v1/teacher/papers/:paperId/students — per-student, question-wise marks. */
teacherRouter.get(
  '/papers/:paperId/students',
  asyncHandler(async (req, res) => {
    const paper = await loadTeacherPaper(req, param(req, 'paperId'));
    if (!paper) return fail(res, 403, 'You do not have access to this paper.');

    const questions = await prisma.question.findMany({
      where: { id: { in: paper.questionIds } },
      select: { id: true, maxMarks: true },
    });
    const marksById = new Map(questions.map((q) => [q.id, q.maxMarks]));
    const columns = paper.questionIds
      .filter((id) => marksById.has(id))
      .map((id, i) => ({ questionId: id, number: i + 1, maxMarks: marksById.get(id)! }));
    const totalMax = columns.reduce((a, c) => a + c.maxMarks, 0);

    // Latest session per student — newest first, so the first seen wins.
    // Tenant-scoped: a GLOBAL paper is sat in every workspace, and only this
    // school's sittings are this school's teacher's to read.
    const sessions = await prisma.studentPaper.findMany({
      where: { paperId: paper.id, tenantId: req.tenant!.id },
      orderBy: { startedAt: 'desc' },
      select: { id: true, studentId: true, status: true },
    });
    const latestByStudent = new Map<string, { id: string; status: string }>();
    for (const session of sessions) {
      if (!latestByStudent.has(session.studentId)) {
        latestByStudent.set(session.studentId, { id: session.id, status: session.status });
      }
    }

    const spIds = [...latestByStudent.values()].map((s) => s.id);
    const results = spIds.length
      ? await prisma.questionResult.findMany({
          where: { studentPaperId: { in: spIds } },
          select: {
            studentPaperId: true,
            questionId: true,
            earnedMarks: true,
            finalBin: true,
          },
        })
      : [];
    const resultByKey = new Map(results.map((r) => [`${r.studentPaperId}:${r.questionId}`, r]));

    const names = await resolveStudentNames([...latestByStudent.keys()]);

    const rows = [...latestByStudent.entries()]
      .map(([studentId, session]) => {
        const marks = columns.map((column) => {
          const result = resultByKey.get(`${session.id}:${column.questionId}`);
          return result
            ? {
                questionId: column.questionId,
                earnedMarks: result.earnedMarks,
                finalBin: result.finalBin,
              }
            : null;
        });
        return {
          studentId,
          studentName: names.get(studentId) ?? studentId,
          status: session.status,
          marks,
          total: marks.reduce((a, m) => a + (m?.earnedMarks ?? 0), 0),
          totalMax,
        };
      })
      .sort((a, b) => b.total - a.total || a.studentName.localeCompare(b.studentName));

    ok(res, { paperId: paper.id, paperTitle: paper.title, questions: columns, rows });
  }),
);

// ─────────────────────────── Mini tests ───────────────────────────

const miniTestBody = z.object({
  subtopicIds: z.array(z.string().min(1)).min(1),
  questionCount: z.number().int().min(3).max(5),
  paperId: z.string().min(1),
});

/** POST /api/v1/teacher/mini-tests */
teacherRouter.post(
  '/mini-tests',
  asyncHandler(async (req, res) => {
    const parsed = miniTestBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, 'subtopicIds, questionCount (3–5) and paperId are required.');
    }

    // A teacher may only spin a mini test off a paper they own.
    if (!(await loadTeacherPaper(req, parsed.data.paperId))) {
      return fail(res, 403, 'You do not have access to this paper.');
    }
    const source = await prisma.paper.findUnique({ where: { id: parsed.data.paperId } });
    if (!source) return fail(res, 404, 'Source paper not found.');
    // A new paper is a write, and a previous year is read-only.
    if (await inPreviousYear(req.tenant!.id, source.classroomId)) {
      return fail(res, 409, ARCHIVED_CLASS);
    }

    // The ids come off a report (each question's own, possibly last year's,
    // sub-topic) or a picker (this year's): either way the questions are the
    // concepts', and only ones this workspace may see.
    const subtopics = await subtopicConcepts(prisma, parsed.data.subtopicIds);
    const questions = await prisma.question.findMany({
      where: {
        ...questionsUnderWhere(subtopics),
        ...visibleTo(req.tenant!.id),
        board: source.board,
        grade: source.grade,
        type: { in: [...ENABLED_QUESTION_TYPES] },
      },
      orderBy: { frequencyCount: 'desc' },
      take: parsed.data.questionCount,
      select: { id: true, maxMarks: true, allocatedSeconds: true },
    });
    if (questions.length === 0) return fail(res, 400, 'No questions found for those sub-topics.');

    ok(
      res,
      await prisma.paper.create({
        data: {
          title: `Mini Test · ${source.title}`,
          subjectId: source.subjectId,
          board: source.board,
          grade: source.grade,
          questionIds: questions.map((q) => q.id),
          totalMarks: questions.reduce((a, q) => a + q.maxMarks, 0),
          totalSeconds: questions.reduce((a, q) => a + q.allocatedSeconds, 0),
          mode: 'MINI_TEST',
          createdBy: req.user!.id,
          // Paper defaults to GLOBAL. A teacher's mini test is this school's,
          // for the source paper's class — left at the default it was listed
          // to every student in every workspace, and could carry this school's
          // own TENANT questions with it.
          visibility: 'TENANT',
          ownerTenantId: req.tenant!.id,
          classroomId: source.classroomId,
        },
      }),
      201,
    );
  }),
);
