import { Router } from 'express';
import { z } from 'zod';
import { prisma, resourcePicksOf } from '@cwy/db';
import { zBoard, zGrade, homeworkSendBody, resourcePickBody } from '@cwy/config/contracts';
import type {
  ClassPlanOption,
  HelplineBundle,
  ReadingScope,
  ResourcePicks,
} from '@cwy/config/contracts';
import { gradeLabel } from '@cwy/config/contracts';
import {
  buildClassActionPlan,
  buildPeerPairing,
  buildTermReport,
  classOnQuestion,
  classPlanOption,
  computeEffort,
  generateBucketHomework,
  listRepeatStrugglers,
  listStudentPlans,
  loadPaperSitting,
  loadPaperSittings,
  parseMarkingScheme,
  resolveStudentNames,
  sendHomework,
} from '@cwy/core';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';
import { rateLimit } from '../middleware/rateLimit';
import { canAccessStudent, scopeOfStudent } from '../lib/access';
import {
  canReadPaperClass,
  classroomOfStudent,
  heldClassrooms,
  readableTargets,
  readsWholeTenant,
  subjectsReadableForStudent,
  teacherYear,
} from '../lib/teacherScope';

/**
 * The teacher's reading of a paper: the class and student action plans, repeat
 * strugglers, per-student peer pairing, helplines, resource picks, bucket
 * homework and the term report. Mounted inside `teacherRouter`, so every route
 * here has already passed its auth, tenant and roster-capability guards.
 *
 * A report is a (paper × classroom): a paper is set FOR a class and read by
 * that class's teachers of its subject, so every per-paper route takes the
 * classroom too and runs `canReadPaperClass` before loading anything. A denied
 * pair answers 404 — whether another class sat a paper is not the caller's to
 * learn.
 */
export const teacherReportsRouter: Router = Router();

/**
 * Board and grade narrow a read; they are never required. Staff hold no cohort
 * of their own, so a console that needed one would show an ICSE Grade 12
 * teacher nothing until they guessed it.
 */
const cohortQuery = z.object({
  board: zBoard.optional(),
  grade: zGrade.optional(),
  classroomId: z.string().min(1).optional(),
  /** An academic year id; absent is the school's current year (see `teacherYear`). */
  year: z.string().min(1).max(64).optional(),
});
const classQuery = z.object({ classroomId: z.string().min(1) });

const NOT_YOURS = 'That class report is not one you can open.';

/** GET /teacher/reading-scope — what this caller reads, said out loud. */
teacherReportsRouter.get(
  '/reading-scope',
  asyncHandler(async (req, res) => {
    const parsed = cohortQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid board or grade.');
    const year = await teacherYear(req, parsed.data);
    if (!year) return fail(res, 404, 'No such academic year.');
    const rooms = await heldClassrooms(req, { ...parsed.data, year });
    ok(res, {
      readsEverySubject: readsWholeTenant(req),
      classrooms: rooms.map((room) => ({
        id: room.id,
        name: room.name,
        subjectNames: room.subjectNames ? [...room.subjectNames].sort() : [],
      })),
    } satisfies ReadingScope);
  }),
);

/** GET /teacher/class-plans — one card per (paper × class), newest first. */
teacherReportsRouter.get(
  '/class-plans',
  asyncHandler(async (req, res) => {
    const parsed = cohortQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid board or grade.');
    const year = await teacherYear(req, parsed.data);
    if (!year) return fail(res, 404, 'No such academic year.');
    const targets = await readableTargets(req, { ...parsed.data, year });
    const sittings = await loadPaperSittings(req.tenant!.id, targets);
    const options: ClassPlanOption[] = [...sittings.values()]
      .map(classPlanOption)
      .sort(
        (a, b) => b.date.localeCompare(a.date) || a.classroomName.localeCompare(b.classroomName),
      );
    ok(res, options);
  }),
);

/** GET /teacher/papers/:paperId/class-action-plan?classroomId= */
teacherReportsRouter.get(
  '/papers/:paperId/class-action-plan',
  asyncHandler(async (req, res) => {
    const parsed = classQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Choose a class.');
    const paperId = param(req, 'paperId');
    if (!(await canReadPaperClass(req, paperId, parsed.data.classroomId))) {
      return fail(res, 404, NOT_YOURS);
    }
    const sitting = await loadPaperSitting(req.tenant!.id, { paperId, ...parsed.data });
    if (!sitting) return fail(res, 404, NOT_YOURS);
    ok(res, buildClassActionPlan(sitting));
  }),
);

/** GET /teacher/papers/:paperId/student-plans?classroomId= — the strip, weakest first. */
teacherReportsRouter.get(
  '/papers/:paperId/student-plans',
  asyncHandler(async (req, res) => {
    const parsed = classQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Choose a class.');
    const paperId = param(req, 'paperId');
    if (!(await canReadPaperClass(req, paperId, parsed.data.classroomId))) {
      return fail(res, 404, NOT_YOURS);
    }
    const sitting = await loadPaperSitting(req.tenant!.id, { paperId, ...parsed.data });
    if (!sitting) return fail(res, 404, NOT_YOURS);
    ok(res, listStudentPlans(sitting));
  }),
);

/** GET /teacher/papers/:paperId/peer-pairing?classroomId= — derived fresh, never stored. */
teacherReportsRouter.get(
  '/papers/:paperId/peer-pairing',
  asyncHandler(async (req, res) => {
    const parsed = classQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Choose a class.');
    const paperId = param(req, 'paperId');
    if (!(await canReadPaperClass(req, paperId, parsed.data.classroomId))) {
      return fail(res, 404, NOT_YOURS);
    }
    const sitting = await loadPaperSitting(req.tenant!.id, { paperId, ...parsed.data });
    if (!sitting) return fail(res, 404, NOT_YOURS);
    ok(res, buildPeerPairing(sitting));
  }),
);

/**
 * GET /teacher/repeat-strugglers?classroomId=
 *
 * Across every paper in the caller's scope, so a subject teacher is not handed
 * a child's history in a subject they do not teach.
 */
teacherReportsRouter.get(
  '/repeat-strugglers',
  asyncHandler(async (req, res) => {
    const parsed = cohortQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid board or grade.');
    const year = await teacherYear(req, parsed.data);
    if (!year) return fail(res, 404, 'No such academic year.');
    const targets = await readableTargets(req, { ...parsed.data, year });
    const sittings = await loadPaperSittings(req.tenant!.id, targets);
    ok(res, listRepeatStrugglers([...sittings.values()]));
  }),
);

/**
 * GET /teacher/questions/:questionId/helplines?paperId=&classroomId=
 *
 * TEAM, Watch and Practice for one question. TEACHER-ONLY: it carries the
 * answer and its marking scheme, so it is opened from a class report and from
 * nowhere else. The class and paper are REQUIRED, and the question must be on
 * that paper: with either one optional, any teacher could read any answer key
 * in the bank by leaving them off, or by naming a paper they do teach next to a
 * question from one they do not.
 */
teacherReportsRouter.get(
  '/questions/:questionId/helplines',
  asyncHandler(async (req, res) => {
    const parsed = classQuery.extend({ paperId: z.string().min(1) }).safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Open this from a class report.');
    const tenantId = req.tenant!.id;
    const questionId = param(req, 'questionId');
    const { paperId, classroomId } = parsed.data;

    if (!(await canReadPaperClass(req, paperId, classroomId))) return fail(res, 404, NOT_YOURS);
    const sitting = await loadPaperSitting(tenantId, { paperId, classroomId });
    const cls = sitting ? classOnQuestion(sitting, questionId) : null;
    // Null for a question that is not on this paper — the same answer as one
    // that does not exist, since which questions exist is not what was asked.
    if (!cls) return fail(res, 404, 'Question not found.');

    const question = await prisma.question.findFirst({
      where: {
        id: questionId,
        OR: [{ visibility: 'GLOBAL' }, { ownerTenantId: tenantId }],
      },
      select: {
        id: true,
        maxMarks: true,
        tipsText: true,
        strongHintText: true,
        theoryRef: true,
        workedExamples: true,
        correctAnswer: true,
        markingScheme: true,
        commonErrors: true,
        videoRef: true,
        board: true,
        grade: true,
        subtopicId: true,
        subtopic: {
          select: {
            name: true,
            topic: { select: { name: true, subject: { select: { name: true } } } },
          },
        },
      },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    // By concept: the school's picks on any year's row of this sub-topic.
    const picks =
      (await resourcePicksOf(prisma, tenantId, [question.subtopicId], 'VIDEO')).get(
        question.subtopicId,
      ) ?? [];

    const st = question.subtopic;
    const subject = st.topic.subject.name;
    const search = (extra: string) =>
      `https://www.youtube.com/results?search_query=${encodeURIComponent(
        `${st.name} ${st.topic.name} ${subject} class ${gradeLabel(question.grade)} ${question.board} ${extra}`.trim(),
      )}`;
    // The question's own video and the school's picks first — those are vetted.
    // The three searches after them are searches, and the panel says so.
    const vetted = [question.videoRef, ...picks.map((p) => p.url)].filter(
      (url, i, all): url is string =>
        Boolean(url) && /^https?:\/\//.test(url!) && all.indexOf(url) === i,
    );
    const examples = (question.workedExamples as unknown[]).flatMap((w) => {
      const step = String((w as { step?: unknown })?.step ?? '').trim();
      const explanation = String((w as { explanation?: unknown })?.explanation ?? '').trim();
      return step || explanation ? [{ step: step || 'Worked example', explanation }] : [];
    });
    const errors = (question.commonErrors as unknown[]).flatMap((e) => {
      const description =
        typeof e === 'string' ? e : String((e as { description?: unknown })?.description ?? '');
      return description ? [{ description }] : [];
    });

    const bundle: HelplineBundle = {
      questionId: question.id,
      subtopicId: question.subtopicId,
      subtopicName: st.name,
      topicName: st.topic.name,
      maxMarks: question.maxMarks,
      tips: [question.tipsText, question.strongHintText].filter((t): t is string => Boolean(t)),
      theoryRef: question.theoryRef ?? '',
      workedExamples: examples,
      scaffoldHref: `/learn/basics/${question.subtopicId}`,
      reached: cls.reached,
      correctAnswer: question.correctAnswer ?? '',
      markingScheme: parseMarkingScheme(question.markingScheme, question.maxMarks),
      commonErrors: errors,
      videos: [
        ...vetted.map((url, i) => ({
          title:
            i === 0 && question.videoRef === url
              ? `${st.name} — set with this question`
              : `${st.name} — picked by your school`,
          url,
        })),
        { title: `${st.name} — explained from scratch`, url: search('explained') },
        { title: `${st.name} — worked board questions`, url: search('solved questions') },
        { title: `${st.name} — 5-minute revision`, url: search('revision') },
      ],
      // Student routes that exist — a practice link that 404s is worse than a
      // short list. `/practice` takes no topic, so the item names it.
      practice: [
        {
          title: `${st.name} — pick it in Practice`,
          kind: 'Practice',
          href: '/practice',
          estMinutes: 15,
        },
        {
          title: `Past board questions on ${st.topic.name}`,
          kind: 'Past papers',
          href: '/tests/past-papers',
          estMinutes: 40,
        },
        {
          title: 'This week’s generated sheet',
          kind: 'Worksheet',
          href: '/practice/weekly-sheet',
          estMinutes: 25,
        },
      ],
    };
    ok(res, bundle);
  }),
);

/** The sub-topic must be one this workspace can see before anything is picked on it. */
async function visibleSubtopic(tenantId: string, subtopicId: string) {
  return prisma.subTopic.findFirst({
    where: { id: subtopicId, OR: [{ visibility: 'GLOBAL' }, { ownerTenantId: tenantId }] },
    select: { id: true, conceptKey: true },
  });
}

/** GET /teacher/subtopics/:subtopicId/picks — what the school has vetted here. */
teacherReportsRouter.get(
  '/subtopics/:subtopicId/picks',
  asyncHandler(async (req, res) => {
    const tenantId = req.tenant!.id;
    const subtopicId = param(req, 'subtopicId');
    if (!(await visibleSubtopic(tenantId, subtopicId)))
      return fail(res, 404, 'Sub-topic not found.');
    // By concept, so a pick made against last year's row still shows.
    const rows = (await resourcePicksOf(prisma, tenantId, [subtopicId])).get(subtopicId) ?? [];
    ok(res, {
      videos: rows.filter((r) => r.kind === 'VIDEO').map((r) => r.url),
      practice: rows.filter((r) => r.kind === 'PRACTICE').map((r) => r.url),
    } satisfies ResourcePicks);
  }),
);

/**
 * POST /teacher/subtopics/:subtopicId/picks — toggle one pick.
 *
 * A video pick must be a web link; a practice pick must be an in-app path,
 * because it lands on a child's homework list as a link they will trust.
 */
teacherReportsRouter.post(
  '/subtopics/:subtopicId/picks',
  rateLimit({ windowMs: 60_000, max: 60, label: 'resource-pick', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = resourcePickBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'That link cannot be picked.');
    const tenantId = req.tenant!.id;
    const subtopicId = param(req, 'subtopicId');
    const sub = await visibleSubtopic(tenantId, subtopicId);
    if (!sub) return fail(res, 404, 'Sub-topic not found.');

    const kind = parsed.data.kind === 'video' ? 'VIDEO' : 'PRACTICE';
    const key = { tenantId, subtopicId, kind, url: parsed.data.url } as const;
    // A toggle reads the pick the way every list does — by concept — so
    // un-picking a link chosen against last year's row removes that row too,
    // rather than adding a second copy here.
    const removed = await prisma.teacherResourcePick.deleteMany({
      where: { tenantId, kind, url: parsed.data.url, subtopic: { conceptKey: sub.conceptKey } },
    });
    if (removed.count === 0) {
      // Upsert, not create: a double-click races two creates, and the unique
      // key makes the second one converge instead of failing.
      await prisma.teacherResourcePick.upsert({
        where: { tenantId_subtopicId_kind_url: key },
        create: { ...key, pickedBy: req.user!.id },
        update: {},
      });
    }
    const rows =
      (await resourcePicksOf(prisma, tenantId, [subtopicId], kind)).get(subtopicId) ?? [];
    ok(res, { picked: rows.map((r) => r.url) });
  }),
);

/**
 * POST /teacher/homework/generate — one list per child who sat the paper.
 *
 * Replaces the per-bin generator that took a `paperId` alone: homework is for a
 * class, so it is built off that class's sheet, and the lists are idempotent on
 * `Homework(tenantId, paperId, studentId)`.
 */
teacherReportsRouter.post(
  '/homework/generate',
  rateLimit({ windowMs: 60_000, max: 10, label: 'homework-generate', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = z
      .object({ paperId: z.string().min(1), classroomId: z.string().min(1) })
      .safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose a paper and a class.');
    if (!(await canReadPaperClass(req, parsed.data.paperId, parsed.data.classroomId))) {
      return fail(res, 404, NOT_YOURS);
    }
    const sitting = await loadPaperSitting(req.tenant!.id, parsed.data);
    if (!sitting) return fail(res, 404, NOT_YOURS);
    ok(res, await generateBucketHomework(req.tenant!.id, sitting, req.user!.id));
  }),
);

/**
 * POST /teacher/homework/:homeworkId/send — as the teacher left it.
 *
 * The body names which of the generated items to KEEP, by index, and the note.
 * It cannot add an item: a list on a child's Today is a set of links they will
 * open, and every one of them was built by the server. It names the draft too,
 * and a list regenerated since answers 409 rather than having those indexes
 * read against items the teacher never saw.
 */
teacherReportsRouter.post(
  '/homework/:homeworkId/send',
  asyncHandler(async (req, res) => {
    const parsed = homeworkSendBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'The note is too long, or the list is not valid.');
    const homework = await prisma.homework.findFirst({
      where: { id: param(req, 'homeworkId'), tenantId: req.tenant!.id },
      select: { id: true, paperId: true, teacherId: true, studentId: true },
    });
    if (!homework) return fail(res, 404, 'Homework not found.');
    // Whoever generated it may send it; so may anyone else who can still read
    // that child's class on that paper — a co-teacher covering the class.
    if (homework.teacherId !== req.user!.id && !readsWholeTenant(req)) {
      const room = await prisma.classroomEnrollment.findFirst({
        where: {
          tenantId: req.tenant!.id,
          leftAt: null,
          membership: { tenantId: req.tenant!.id, userId: homework.studentId },
        },
        select: { classroomId: true },
      });
      if (!room || !(await canReadPaperClass(req, homework.paperId, room.classroomId))) {
        return fail(res, 404, 'Homework not found.');
      }
    }
    const sent = await sendHomework(req.tenant!.id, homework.id, parsed.data);
    if (!sent) {
      return fail(
        res,
        409,
        'A list here was regenerated after you opened it. Open the new preview and send from there.',
      );
    }
    ok(res, sent);
  }),
);

/**
 * GET /teacher/students/:studentId/term-report — one child across the term.
 *
 * A read, so a GET, and nothing is stored: every figure comes from the child's
 * own sittings. Scoped to the subjects the caller may read for THIS child, and
 * the report says which, so a parent is never handed a Science report believing
 * it is the whole child.
 */
teacherReportsRouter.get(
  '/students/:studentId/term-report',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    const tenantId = req.tenant!.id;
    if (req.user!.id === studentId || !(await canAccessStudent(req, studentId))) {
      return fail(res, 404, 'No report for that student in your classes.');
    }
    const scope = await scopeOfStudent(tenantId, studentId);
    if (!scope) return fail(res, 400, 'This student has not finished setting up their profile.');
    const subjects = await subjectsReadableForStudent(req, studentId);

    const [room, sps, names, profile, effort] = await Promise.all([
      classroomOfStudent(tenantId, studentId, scope.board, scope.grade),
      prisma.studentPaper.findMany({
        where: {
          tenantId,
          studentId,
          paper: {
            board: scope.board,
            grade: scope.grade,
            ...(subjects ? { subject: { name: { in: [...subjects] } } } : {}),
          },
        },
        distinct: ['paperId'],
        select: { paperId: true },
      }),
      resolveStudentNames([studentId]),
      prisma.tenantMembership.findUnique({
        where: { tenantId_userId: { tenantId, userId: studentId } },
        select: { studentProfile: { select: { rollNumber: true, section: true } } },
      }),
      computeEffort(tenantId, studentId, scope.board, scope.grade),
    ]);

    const sittings = await loadPaperSittings(
      tenantId,
      sps.map((sp) => ({ paperId: sp.paperId, classroomId: room?.id ?? null })),
    );
    const section = room?.section ?? profile?.studentProfile?.section;
    ok(
      res,
      buildTermReport(
        {
          id: studentId,
          name: names.get(studentId) ?? 'Student',
          rollNumber: profile?.studentProfile?.rollNumber ?? '—',
          gradeSection: `Grade ${gradeLabel(scope.grade)}${section ? ` · ${section}` : ''}`,
          board: scope.board,
          grade: scope.grade,
        },
        [...sittings.values()],
        subjects ? [...subjects].sort() : null,
        effort,
      ),
    );
  }),
);
