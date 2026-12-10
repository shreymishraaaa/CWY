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
  classPapersReaching,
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

export const teacherRouter: Router = Router();
teacherRouter.use(requireAuth);
teacherRouter.use(requireTenantContext);
teacherRouter.use(requireCapability('read:assigned-students'));
teacherRouter.use(teacherReportsRouter);
teacherRouter.use(teacherAuthoringRouter);
teacherRouter.use(answerReviewsRouter);
teacherRouter.use(teacherPaperRemovalRouter);

const REVIEWABLE = ['draft', 'review', 'done'] as const;

const NO_SUBJECT_MSG =
  'You are not assigned that subject in this class. Ask your school admin to assign it.';

function assignedSubjects(req: Parameters<typeof requireAuth>[0]): string[] | null {
  if (req.membership?.role === 'SCHOOL_ADMIN') return null;
  const subjects = req.membership?.subjects ?? [];
  return subjects.length > 0 ? subjects : null;
}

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

async function inPreviousYear(tenantId: string, classroomId: string | null): Promise<boolean> {
  if (!classroomId) return false;
  const room = await prisma.classroom.findFirst({
    where: { id: classroomId, tenantId },
    select: { archivedAt: true },
  });
  return Boolean(room?.archivedAt);
}

function papersOfYear(year: TeacherYear) {
  return year.current
    ? { OR: [{ classroom: { academicYearId: year.id } }, { classroomId: null }] }
    : { classroom: { academicYearId: year.id } };
}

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

  if (paper.classroomId) {
    const theirRoom = await prisma.classroom.findFirst({
      where: { id: paper.classroomId, tenantId, classTeacherMembershipId: req.membership!.id },
      select: { id: true },
    });
    if (theirRoom) return paper;
  }

  const subjects = assignedSubjects(req);
  if (!paper.classroomId && subjects && subjects.includes(paper.subject.name)) return paper;

  return null;
}

const PAST_RECORDS_LIMIT = 50;

teacherRouter.get(
  '/past-records',
  rateLimit({ windowMs: 60_000, max: 60, label: 'past-records', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = pastRecordsQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid search.');
    const { q, classroomId } = parsed.data;
    const tenantId = req.tenant!.id;
    const staffId = req.membership!.id;

    const ended = {
      OR: [{ leftAt: { not: null } }, { classroom: { archivedAt: { not: null } } }],
    } satisfies Prisma.ClassroomEnrollmentWhereInput;

    const rooms = await prisma.classroom.findMany({
      where: {
        ...staffClassroomsWhere(tenantId, staffId),
        enrollments: { some: { tenantId, ...ended } },
      },
      orderBy: [{ archivedAt: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        archivedAt: true,
        academicYearId: true,
        board: true,
        grade: true,
        academicYear: { select: { label: true } },
      },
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

    const sittings = await prisma.studentPaper.findMany({
      where: {
        tenantId,
        studentId: { in: [...students.keys()] },
        paper: classPapersReaching(rooms.filter((room) => roomIds.includes(room.id))),
      },
      orderBy: { startedAt: 'desc' },
      select: {
        id: true,
        studentId: true,
        status: true,
        submittedAt: true,
        paper: {
          select: {
            title: true,
            totalMarks: true,
            classroom: { select: { academicYearId: true, board: true, grade: true } },
          },
        },
        questionResults: { select: { finalBin: true, earnedMarks: true } },
      },
    });
    const sectionOf = new Map(rooms.map((room) => [room.id, room]));
    for (const sitting of sittings) {
      const home = sitting.paper.classroom;
      const place = students.get(sitting.studentId)?.classes.find((c) => {
        const room = sectionOf.get(c.classroomId);
        return (
          home !== null &&
          room !== undefined &&
          room.academicYearId === home.academicYearId &&
          room.board === home.board &&
          room.grade === home.grade
        );
      });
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

teacherRouter.post(
  '/custom-upload',
  requireCapability('create:paper'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 5, label: 'custom-upload', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperUploadBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const { s3Key, fileName, title, classroomId, subjectId } = parsed.data;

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

function customPaperDetail(paper: CustomPaperRecord) {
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

teacherRouter.post(
  '/custom-papers/:id/marking-schemes',
  requireCapability('create:paper'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 10, label: 'paper-schemes', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = paperMarkingSchemeBody.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');
    const { index } = parsed.data;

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

teacherRouter.post(
  '/custom-papers/:id/figures',
  requireCapability('create:paper'),
  requireVerified,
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

    const { subjectId } = cp;
    if (!subjectId || !cp.classroomId) {
      return fail(res, 400, 'This upload has no class. Upload it again to choose one.');
    }

    const prepared = publishableItems(cp.items);
    if (!prepared.ok) return fail(res, 400, prepared.error);
    const { items } = prepared;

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
      const claimed = await tx.customPaper.updateMany({
        where: { id: cp.id, publishedPaperId: null, status: { in: [...REVIEWABLE] } },
        data: { status: 'publishing' },
      });
      if (claimed.count === 0) return null;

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
          classroomId: cp.classroomId,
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
        fileName: upload ? paper.fileName : null,
        uploadedAt: upload ? paper.createdAt.toISOString() : null,
        hasOriginal: upload,
        readOnly: Boolean(paper.classroom?.archivedAt),
      };
    });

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

teacherRouter.get(
  '/papers/:paperId/overview',
  asyncHandler(async (req, res) => {
    const paperId = param(req, 'paperId');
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

const miniTestBody = z.object({
  subtopicIds: z.array(z.string().min(1)).min(1),
  questionCount: z.number().int().min(3).max(5),
  paperId: z.string().min(1),
});

teacherRouter.post(
  '/mini-tests',
  asyncHandler(async (req, res) => {
    const parsed = miniTestBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, 'subtopicIds, questionCount (3–5) and paperId are required.');
    }

    if (!(await loadTeacherPaper(req, parsed.data.paperId))) {
      return fail(res, 403, 'You do not have access to this paper.');
    }
    const source = await prisma.paper.findUnique({ where: { id: parsed.data.paperId } });
    if (!source) return fail(res, 404, 'Source paper not found.');
    if (await inPreviousYear(req.tenant!.id, source.classroomId)) {
      return fail(res, 409, ARCHIVED_CLASS);
    }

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
          visibility: 'TENANT',
          ownerTenantId: req.tenant!.id,
          classroomId: source.classroomId,
        },
      }),
      201,
    );
  }),
);
