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

export const teacherReportsRouter: Router = Router();

const cohortQuery = z.object({
  board: zBoard.optional(),
  grade: zGrade.optional(),
  classroomId: z.string().min(1).optional(),
  year: z.string().min(1).max(64).optional(),
});
const classQuery = z.object({ classroomId: z.string().min(1) });

const NOT_YOURS = 'That class report is not one you can open.';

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

async function visibleSubtopic(tenantId: string, subtopicId: string) {
  return prisma.subTopic.findFirst({
    where: { id: subtopicId, OR: [{ visibility: 'GLOBAL' }, { ownerTenantId: tenantId }] },
    select: { id: true, conceptKey: true },
  });
}

teacherReportsRouter.get(
  '/subtopics/:subtopicId/picks',
  asyncHandler(async (req, res) => {
    const tenantId = req.tenant!.id;
    const subtopicId = param(req, 'subtopicId');
    if (!(await visibleSubtopic(tenantId, subtopicId)))
      return fail(res, 404, 'Sub-topic not found.');
    const rows = (await resourcePicksOf(prisma, tenantId, [subtopicId])).get(subtopicId) ?? [];
    ok(res, {
      videos: rows.filter((r) => r.kind === 'VIDEO').map((r) => r.url),
      practice: rows.filter((r) => r.kind === 'PRACTICE').map((r) => r.url),
    } satisfies ResourcePicks);
  }),
);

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
    const removed = await prisma.teacherResourcePick.deleteMany({
      where: { tenantId, kind, url: parsed.data.url, subtopic: { conceptKey: sub.conceptKey } },
    });
    if (removed.count === 0) {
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
