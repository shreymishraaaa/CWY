import { Router } from 'express';
import { z } from 'zod';
import { prisma, scaffoldLevelsOf } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  attemptBody,
  isEnabledQuestionType,
  paperClockEnforced,
  paperSecondsLeft,
  scanKeysOf,
  videoSearchFor,
} from '@cwy/config/contracts';
import type {
  AttemptJourney,
  PaperClockDTO,
  QuestionImageItem,
  ScaffoldSteps,
  ScaffoldStepsDTO,
  ExamRungDTO,
  ExamScaffoldDTO,
  Question as QuestionDTO,
  WorkedExample,
} from '@cwy/config/contracts';
import {
  NEW_SITTING_JOURNEY,
  allFigures,
  figureMediaFor,
  findFirstPartyTenant,
  finalizeAttempt,
  openRung,
  questionAskedAgain,
  servedQuestionIdFor,
  QUESTION_BANK_PAPER_PREFIX,
  stripQuestionForExam,
  submitIfTimeUp,
  submitSitting,
  gradeMatesOf,
  studentReachedByClassPaper,
  supportAfterAttempt,
  supportPayloadFor,
  theoryForSubtopic,
} from '@cwy/core';
import {
  scaffoldPicturesPending,
  scaffoldStepsFor,
  theoryHintFor,
  videoHintFor,
} from '@cwy/core/ai';
import {
  aiGradeJobId,
  enqueueAiGrade,
  getOrSetScaffoldSteps,
  getOrSetTheoryHint,
  getOrSetVideoHint,
  enqueueScaffoldPictures,
  isKeyOwnedBy,
  isQuestionImageKeyOf,
  questionImageUrl,
  signedQuestionImages,
  publishExamEvent,
  recordJobQueued,
} from '@cwy/utilities';
import { requireAuth, requireVerified, requireTenantContext } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { papersRemovedByTeacher, teacherSetPaperWhere } from '../lib/access';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';
import { withPictures } from '../lib/questionImages';

export const examRouter: Router = Router();

async function loadOwnedSession(spId: string, tenantId: string, studentId: string) {
  const session = await prisma.studentPaper.findFirst({ where: { id: spId, tenantId } });
  if (!session || session.studentId !== studentId) return null;
  if ((await papersRemovedByTeacher([session.paperId])).size > 0) return null;
  const paper = await prisma.paper.findUnique({
    where: { id: session.paperId },
    select: { classroomId: true },
  });
  if (
    paper?.classroomId &&
    !(await studentReachedByClassPaper(tenantId, studentId, paper.classroomId))
  ) {
    return null;
  }
  return session;
}

async function contentUnlock(studentPaperId: string, questionId: string, journey: AttemptJourney) {
  const graded = await prisma.attempt.findMany({
    where: { studentPaperId, questionId, isCorrect: { not: null } },
    select: {
      attemptIndex: true,
      isCorrect: true,
      submittedAnswer: true,
      answerMethod: true,
      servedQuestionId: true,
    },
  });
  const unlocking = graded.find(
    (a) => supportAfterAttempt(journey, a.attemptIndex, a.isCorrect!)?.tier === 'CONTENT',
  );
  return unlocking
    ? { ...unlocking, servedQuestionId: unlocking.servedQuestionId ?? questionId }
    : null;
}

async function lastServedQuestionId(studentPaperId: string, questionId: string): Promise<string> {
  const last = await prisma.attempt.findFirst({
    where: { studentPaperId, questionId },
    orderBy: { attemptIndex: 'desc' },
    select: { servedQuestionId: true },
  });
  return last?.servedQuestionId ?? questionId;
}

async function scaffoldStepsDTO(
  steps: ScaffoldSteps,
  questionImages: unknown,
  ownerTenantId: string | null,
): Promise<ScaffoldStepsDTO> {
  const own = (await signedQuestionImages(questionImages)).filter((image) => image.option == null);
  return {
    title: steps.title,
    picturesPending: scaffoldPicturesPending(steps),
    steps: await Promise.all(
      steps.steps.map(async ({ title, detail, visual }) => {
        const step = { title, detail };
        if (!visual) return step;
        if (visual.kind === 'question') {
          return own.length
            ? {
                ...step,
                visual: {
                  kind: visual.kind,
                  pictures: own.map(({ url, width, height }) => ({
                    caption: '',
                    url,
                    width,
                    height,
                  })),
                },
              }
            : step;
        }
        if (visual.pictures.some((picture) => picture.failed)) return step;
        const pictures = await Promise.all(
          visual.pictures.map(async ({ caption, key, width, height }) => ({
            caption,
            url:
              key && ownerTenantId && isQuestionImageKeyOf(key, ownerTenantId)
                ? await questionImageUrl(key)
                : null,
            width: width ?? null,
            height: height ?? null,
          })),
        );
        return { ...step, visual: { kind: visual.kind, pictures } };
      }),
    ),
  };
}

async function resolveSecondsTaken(
  studentPaperId: string,
  questionId: string,
  clientSeconds: number,
  allocatedSeconds: number,
): Promise<number> {
  const cap = allocatedSeconds * 2;
  const clampedClient = Math.min(Math.max(0, clientSeconds), cap);

  const timing = await prisma.questionTiming.findUnique({
    where: { studentPaperId_questionId: { studentPaperId, questionId } },
  });
  if (!timing) return clampedClient;

  const serverSeconds = Math.floor((Date.now() - new Date(timing.lastEventAt).getTime()) / 1000);
  await prisma.questionTiming.update({
    where: { studentPaperId_questionId: { studentPaperId, questionId } },
    data: { lastEventAt: new Date(), attemptsSeen: { increment: 1 } },
  });
  return Math.min(Math.max(0, serverSeconds), cap);
}

const startSchema = z.object({ paperId: z.string().min(1) });

examRouter.post(
  '/student-papers',
  requireAuth,
  requireTenantContext,
  requireVerified,
  asyncHandler(async (req, res) => {
    const parsed = startSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid payload: paperId is required.');

    const paper = await prisma.paper.findUnique({ where: { id: parsed.data.paperId } });
    if (!paper) return fail(res, 404, 'Paper not found.');

    if (paper.visibility === 'TENANT' && paper.ownerTenantId !== req.tenant!.id) {
      return fail(res, 404, 'Paper not found.');
    }

    if (paper.id.startsWith(QUESTION_BANK_PAPER_PREFIX)) {
      return fail(res, 404, 'Paper not found.');
    }

    const reachedRooms = paper.classroomId
      ? await gradeMatesOf(req.tenant!.id, paper.classroomId)
      : [];
    if (paper.classroomId) {
      const enrolled = await prisma.classroomEnrollment.findFirst({
        where: {
          classroomId: { in: reachedRooms },
          membershipId: req.membership!.id,
          leftAt: null,
        },
        select: { id: true },
      });
      if (!enrolled) return fail(res, 404, 'Paper not found.');
    }

    const existing = await prisma.studentPaper.findFirst({
      where: {
        tenantId: req.tenant!.id,
        studentId: req.user!.id,
        paperId: paper.id,
        status: 'in_progress',
      },
    });
    if (existing && !(await submitIfTimeUp(existing, paper))) {
      logger.info('StudentPaper resumed', { studentPaperId: existing.id, paperId: paper.id });
      return ok(res, existing, 200);
    }

    if (paper.classroomId) {
      const hold = await prisma.classMoveHold.findFirst({
        where: { tenantId: req.tenant!.id, membershipId: req.membership!.id, appliedAt: null },
        select: { toClassroomId: true, toClassroom: { select: { name: true } } },
      });
      if (hold && !reachedRooms.includes(hold.toClassroomId)) {
        return fail(
          res,
          409,
          `You are moving to ${hold.toClassroom.name}. Its papers open for you once the move is done.`,
        );
      }
    }

    if (paper.withdrawnAt) {
      return fail(res, 410, 'This paper has been withdrawn and can no longer be started.');
    }

    const satTeacherPaper = await prisma.studentPaper.findFirst({
      where: {
        tenantId: req.tenant!.id,
        studentId: req.user!.id,
        paperId: paper.id,
        status: 'submitted',
        paper: teacherSetPaperWhere,
      },
      select: { id: true },
    });
    if (satTeacherPaper) {
      return fail(res, 409, 'You have already submitted this paper. Your report is ready to view.');
    }

    const session = await prisma.studentPaper.create({
      data: {
        tenantId: req.tenant!.id,
        studentId: req.user!.id,
        paperId: paper.id,
        journey: NEW_SITTING_JOURNEY,
      },
    });
    logger.info('StudentPaper started', { studentPaperId: session.id, paperId: paper.id });
    ok(res, session, 201);
  }),
);

examRouter.get(
  '/student-papers/:spId',
  requireAuth,
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const found = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!found) return fail(res, 404, 'Session not found.');

    const paper = await prisma.paper.findUnique({
      where: { id: found.paperId },
      select: { timerMode: true, totalSeconds: true },
    });
    const session =
      paper && (await submitIfTimeUp(found, paper))
        ? await prisma.studentPaper.findUniqueOrThrow({ where: { id: found.id } })
        : found;

    const [attempts, results] = await Promise.all([
      prisma.attempt.findMany({
        where: { studentPaperId: session.id },
        orderBy: [{ questionId: 'asc' }, { attemptIndex: 'asc' }],
      }),
      prisma.questionResult.findMany({ where: { studentPaperId: session.id } }),
    ]);
    const clock: PaperClockDTO | null =
      paper && paperClockEnforced(paper)
        ? {
            totalSeconds: paper.totalSeconds,
            secondsLeft:
              session.status === 'in_progress'
                ? paperSecondsLeft(session.startedAt, paper.totalSeconds, new Date())
                : 0,
          }
        : null;
    ok(res, { session, attempts, results, clock });
  }),
);

examRouter.get(
  '/student-papers/:spId/rungs/:questionId',
  requireAuth,
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    const questionId = param(req, 'questionId');

    const paper = await prisma.paper.findUnique({
      where: { id: session.paperId },
      select: { questionIds: true },
    });
    if (!paper?.questionIds.includes(questionId)) return fail(res, 404, 'Question not found.');

    if (session.journey === 'SIMILAR_QUESTIONS') {
      const [closed, latest] = await Promise.all([
        prisma.questionResult.findUnique({
          where: { studentPaperId_questionId: { studentPaperId: session.id, questionId } },
          select: { id: true },
        }),
        prisma.attempt.findFirst({
          where: { studentPaperId: session.id, questionId },
          orderBy: { attemptIndex: 'desc' },
          select: { attemptIndex: true, isCorrect: true, answerMethod: true, reviewReason: true },
        }),
      ]);
      if (
        !closed &&
        latest &&
        latest.isCorrect === false &&
        latest.answerMethod !== 'SKIPPED' &&
        !latest.reviewReason &&
        latest.attemptIndex < 3
      ) {
        await openRung(prisma, {
          tenantId: session.tenantId,
          studentId: session.studentId,
          studentPaperId: session.id,
          questionId,
          attemptIndex: latest.attemptIndex + 1,
        });
      }
    }

    const rungs = await prisma.ladderRung.findMany({
      where: { studentPaperId: session.id, questionId },
      orderBy: { attemptIndex: 'asc' },
    });
    const questions = await prisma.question.findMany({
      where: { id: { in: rungs.map((rung) => rung.servedQuestionId) } },
    });
    const pictured = await withPictures(
      questions.map((q) => stripQuestionForExam(q as unknown as Record<string, unknown>)),
    );
    const byId = new Map(pictured.map((q) => [q.id as string, q]));
    const out: ExamRungDTO[] = rungs.flatMap((rung) => {
      const question = byId.get(rung.servedQuestionId);
      if (!question) return [];
      return [
        {
          attemptIndex: rung.attemptIndex,
          similar: rung.servedQuestionId !== questionId,
          question: question as unknown as QuestionDTO,
        },
      ];
    });
    ok(res, { rungs: out });
  }),
);

examRouter.get(
  '/student-papers/:spId/support/:questionId',
  requireAuth,
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    const questionId = param(req, 'questionId');

    const finalized = await prisma.questionResult.findUnique({
      where: { studentPaperId_questionId: { studentPaperId: session.id, questionId } },
    });
    if (finalized && session.journey === 'SAME_QUESTION') return ok(res, { support: null });

    const latest = await prisma.attempt.findFirst({
      where: {
        studentPaperId: session.id,
        questionId,
        isCorrect: { not: null },
        answerMethod: { not: 'SKIPPED' },
      },
      orderBy: { attemptIndex: 'desc' },
    });
    if (!latest) return ok(res, { support: null });
    const help = supportAfterAttempt(session.journey, latest.attemptIndex, latest.isCorrect!);
    if (!help) return ok(res, { support: null });

    const servedQuestionId = latest.servedQuestionId ?? questionId;
    const question = await prisma.question.findUnique({ where: { id: servedQuestionId } });
    if (!question) return fail(res, 404, 'Question not found.');
    const next = finalized
      ? null
      : await servedQuestionIdFor({
          studentPaperId: session.id,
          questionId,
          attemptIndex: latest.attemptIndex + 1,
          journey: session.journey,
        });

    ok(res, {
      attemptIndex: latest.attemptIndex,
      support: supportPayloadFor(
        question as unknown as Record<string, unknown>,
        help,
        !finalized && (next === null || next === servedQuestionId),
        question.type !== 'MCQ' ? latest.aiHint : null,
      ),
    });
  }),
);

examRouter.get(
  '/student-papers/:spId/theory/:questionId',
  requireAuth,
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    const questionId = param(req, 'questionId');

    const paper = await prisma.paper.findUnique({
      where: { id: session.paperId },
      select: { questionIds: true },
    });
    if (!paper?.questionIds.includes(questionId)) return fail(res, 404, 'Question not found.');

    const unlocking = await contentUnlock(session.id, questionId, session.journey);
    if (!unlocking) return fail(res, 403, 'Theory opens after your second try.');

    const question = await prisma.question.findUnique({
      where: { id: unlocking.servedQuestionId },
      select: { subtopicId: true },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    ok(res, { theory: await theoryForSubtopic(question.subtopicId) });
  }),
);

examRouter.get(
  '/student-papers/:spId/video-hint/:questionId',
  requireAuth,
  requireTenantContext,
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'video-hint', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    const questionId = param(req, 'questionId');

    const paper = await prisma.paper.findUnique({
      where: { id: session.paperId },
      select: { questionIds: true },
    });
    if (!paper?.questionIds.includes(questionId)) return fail(res, 404, 'Question not found.');

    const unlocking = await contentUnlock(session.id, questionId, session.journey);
    if (!unlocking) return fail(res, 403, 'The video opens after your second try.');
    if (unlocking.isCorrect) return ok(res, { video: null });

    const servedQuestionId = unlocking.servedQuestionId;
    const question = await prisma.question.findUnique({
      where: { id: servedQuestionId },
      select: {
        type: true,
        prompt: true,
        options: true,
        board: true,
        grade: true,
        subtopic: {
          select: {
            name: true,
            topic: { select: { name: true, subject: { select: { name: true } } } },
          },
        },
      },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    const chosen = Number(unlocking.submittedAnswer);
    const options = Array.isArray(question.options) ? question.options.map(String) : [];
    if (
      question.type !== 'MCQ' ||
      unlocking.answerMethod !== 'OPTION' ||
      !Number.isInteger(chosen) ||
      chosen < 0 ||
      chosen >= options.length
    ) {
      return ok(res, { video: null });
    }

    try {
      const hint = await getOrSetVideoHint(servedQuestionId, chosen, () =>
        videoHintFor({
          board: question.board,
          grade: question.grade,
          subject: question.subtopic.topic.subject.name,
          topic: question.subtopic.topic.name,
          subtopic: question.subtopic.name,
          question: question.prompt ?? '',
          options,
          chosen,
        }),
      );
      ok(res, {
        video: hint
          ? { url: videoSearchFor(hint.query), query: hint.query, focus: hint.focus }
          : null,
      });
    } catch (err) {
      logger.warn('Video hint unavailable', {
        studentPaperId: session.id,
        questionId,
        err: (err as Error).message,
      });
      ok(res, { video: null });
    }
  }),
);

examRouter.get(
  '/student-papers/:spId/theory-hint/:questionId',
  requireAuth,
  requireTenantContext,
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'theory-hint', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    const questionId = param(req, 'questionId');

    const paper = await prisma.paper.findUnique({
      where: { id: session.paperId },
      select: { questionIds: true },
    });
    if (!paper?.questionIds.includes(questionId)) return fail(res, 404, 'Question not found.');

    const unlocking = await contentUnlock(session.id, questionId, session.journey);
    if (!unlocking) return fail(res, 403, 'Theory opens after your second try.');

    const servedQuestionId = unlocking.servedQuestionId;
    const question = await prisma.question.findUnique({
      where: { id: servedQuestionId },
      select: {
        type: true,
        prompt: true,
        options: true,
        board: true,
        grade: true,
        subtopic: {
          select: {
            name: true,
            topic: { select: { name: true, subject: { select: { name: true } } } },
          },
        },
      },
    });
    if (!question?.prompt?.trim()) return ok(res, { theory: null });

    const options =
      question.type === 'MCQ' && Array.isArray(question.options)
        ? question.options.map(String)
        : [];
    try {
      const theory = await getOrSetTheoryHint(servedQuestionId, () =>
        theoryHintFor({
          board: question.board,
          grade: question.grade,
          subject: question.subtopic.topic.subject.name,
          topic: question.subtopic.topic.name,
          subtopic: question.subtopic.name,
          question: question.prompt ?? '',
          options,
        }),
      );
      ok(res, { theory });
    } catch (err) {
      logger.warn('Theory hint unavailable', {
        studentPaperId: session.id,
        questionId,
        err: (err as Error).message,
      });
      ok(res, { theory: null });
    }
  }),
);

async function scaffoldOpened(studentPaperId: string, questionId: string): Promise<boolean> {
  const result = await prisma.questionResult.findUnique({
    where: { studentPaperId_questionId: { studentPaperId, questionId } },
    select: { scaffoldActive: true },
  });
  return result?.scaffoldActive === true;
}

examRouter.get(
  '/student-papers/:spId/scaffold/:questionId',
  requireAuth,
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    const questionId = param(req, 'questionId');

    if (!(await scaffoldOpened(session.id, questionId))) {
      return fail(res, 403, 'Scaffolding opens after your last try.');
    }

    const question = await prisma.question.findUnique({
      where: { id: await lastServedQuestionId(session.id, questionId) },
      select: { subtopicId: true, board: true, grade: true, subtopic: { select: { name: true } } },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    const levels = await scaffoldLevelsOf(prisma, question.subtopicId, {
      board: question.board,
      grade: question.grade,
    });
    const scaffold: ExamScaffoldDTO = {
      subtopicId: question.subtopicId,
      subtopicName: question.subtopic.name,
      levels: levels.map(({ level, theoryNote, workedExamples }) => ({
        level,
        theoryNote,
        workedExamples: workedExamples as WorkedExample[],
      })),
    };
    ok(res, { scaffold });
  }),
);

examRouter.get(
  '/student-papers/:spId/scaffold-steps/:questionId',
  requireAuth,
  requireTenantContext,
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'scaffold-steps', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    const questionId = param(req, 'questionId');

    if (!(await scaffoldOpened(session.id, questionId))) {
      return fail(res, 403, 'Scaffolding opens after your last try.');
    }

    const servedQuestionId = await lastServedQuestionId(session.id, questionId);
    const question = await prisma.question.findUnique({
      where: { id: servedQuestionId },
      select: {
        type: true,
        prompt: true,
        options: true,
        board: true,
        grade: true,
        images: true,
        ownerTenantId: true,
        subtopic: {
          select: {
            name: true,
            topic: { select: { name: true, subject: { select: { name: true } } } },
          },
        },
      },
    });
    if (!question?.prompt?.trim()) return ok(res, { steps: null });

    const options =
      question.type === 'MCQ' && Array.isArray(question.options)
        ? question.options.map(String)
        : [];
    try {
      const pictured = question.images.length > 0;
      const figures = async () =>
        pictured
          ? (allFigures(
              await figureMediaFor({
                images: question.images as unknown as QuestionImageItem[],
                figures: [],
                options,
              }),
            ).figures ?? [])
          : [];
      const steps = await getOrSetScaffoldSteps<ScaffoldSteps>(
        servedQuestionId,
        async () =>
          scaffoldStepsFor({
            board: question.board,
            grade: question.grade,
            subject: question.subtopic.topic.subject.name,
            topic: question.subtopic.topic.name,
            subtopic: question.subtopic.name,
            question: question.prompt ?? '',
            options,
            figures: await figures(),
          }),
        pictured,
      );
      if (!steps) return ok(res, { steps: null });

      const owner = question.ownerTenantId ?? (await findFirstPartyTenant())?.id ?? null;
      if (owner && scaffoldPicturesPending(steps)) {
        await enqueueScaffoldPictures({ tenantId: owner, questionId: servedQuestionId }).catch(
          (err) =>
            logger.warn('Scaffold pictures could not be queued', {
              questionId: servedQuestionId,
              err: (err as Error).message,
            }),
        );
      }
      ok(res, { steps: await scaffoldStepsDTO(steps, question.images, owner) });
    } catch (err) {
      logger.warn('Scaffold steps unavailable', {
        studentPaperId: session.id,
        questionId,
        err: (err as Error).message,
      });
      ok(res, { steps: null });
    }
  }),
);

examRouter.post(
  '/student-papers/:spId/questions/:questionId/start',
  requireAuth,
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');

    const now = new Date();
    await prisma.questionTiming.upsert({
      where: {
        studentPaperId_questionId: {
          studentPaperId: session.id,
          questionId: param(req, 'questionId'),
        },
      },
      update: {},
      create: {
        studentPaperId: session.id,
        questionId: param(req, 'questionId'),
        startedAt: now,
        lastEventAt: now,
      },
    });
    ok(res, { started: true });
  }),
);

const integritySchema = z.object({
  type: z.enum([
    'blur',
    'focus',
    'paste',
    'copy',
    'fullscreen_exit',
    'visibility_hidden',
    'visibility_visible',
  ]),
  questionId: z.string().max(120).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});

examRouter.post(
  '/student-papers/:spId/integrity',
  requireAuth,
  requireTenantContext,
  rateLimit({ windowMs: 60_000, max: 120, label: 'integrity', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = integritySchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid integrity event.');

    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');

    await prisma.integrityEvent.create({
      data: {
        studentPaperId: session.id,
        questionId: parsed.data.questionId ?? null,
        type: parsed.data.type,
        meta: (parsed.data.meta ?? undefined) as object | undefined,
      },
    });
    ok(res, { logged: true });
  }),
);

const timeSchema = z
  .object({
    totalTimeOnTask: z.number().int().nonnegative().optional(),
    hintTimeSeconds: z.number().int().nonnegative().optional(),
    videoTimeSeconds: z.number().int().nonnegative().optional(),
    theoryTimeSeconds: z.number().int().nonnegative().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one metric is required.',
  });

examRouter.patch(
  '/student-papers/:spId/time',
  requireAuth,
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const parsed = timeSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid effort metrics payload.');

    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    if (session.status !== 'in_progress') return fail(res, 409, 'Session already submitted.');

    const updated = await prisma.studentPaper.update({
      where: { id: session.id },
      data: parsed.data,
    });
    ok(res, {
      totalTimeOnTask: updated.totalTimeOnTask,
      hintTimeSeconds: updated.hintTimeSeconds,
      videoTimeSeconds: updated.videoTimeSeconds,
      theoryTimeSeconds: updated.theoryTimeSeconds,
    });
  }),
);

examRouter.post(
  '/student-papers/:spId/submit',
  requireAuth,
  requireTenantContext,
  rateLimit({ windowMs: 60_000, max: 20, label: 'submit', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    if (session.status === 'submitted') return ok(res, session);

    const { board, grade } = req.membership!;
    await submitSitting({
      tenantId: session.tenantId,
      studentPaperId: session.id,
      studentId: session.studentId,
      paperId: session.paperId,
      scope: board && grade ? { board, grade } : null,
    });
    ok(res, await prisma.studentPaper.findUniqueOrThrow({ where: { id: session.id } }));
  }),
);

examRouter.post(
  '/student-papers/:spId/attempts',
  requireAuth,
  requireTenantContext,
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 120, label: 'attempts', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = attemptBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(
        res,
        400,
        `Invalid attempt payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }
    const body = parsed.data;
    const scanPages = body.s3Keys?.length
      ? [...new Set(body.s3Keys)]
      : body.s3Key
        ? [body.s3Key]
        : [];

    if (scanPages.some((key) => !isKeyOwnedBy(key, req.tenant!.id, req.user!.id, 'scans'))) {
      return fail(res, 403, 'Scan key does not belong to you.');
    }

    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    if (session.status !== 'in_progress') {
      return fail(res, 409, 'Session is locked; no further attempts allowed.');
    }

    const paper = await prisma.paper.findUnique({
      where: { id: session.paperId },
      select: { questionIds: true, timerMode: true, totalSeconds: true },
    });
    if (paper && (await submitIfTimeUp(session, paper))) {
      return fail(res, 409, 'Time is up. Your paper has been submitted.');
    }

    const existingResult = await prisma.questionResult.findUnique({
      where: {
        studentPaperId_questionId: { studentPaperId: session.id, questionId: body.questionId },
      },
    });
    if (existingResult) {
      return fail(res, 409, 'Question already finalized; no further attempts allowed.');
    }

    const review = await prisma.attempt.findFirst({
      where: {
        studentPaperId: session.id,
        questionId: body.questionId,
        reviewReason: { not: null },
      },
      select: { id: true },
    });
    if (review)
      return fail(res, 409, 'This answer is flagged for your teacher and has not been graded.');

    if (body.attemptIndex > 1) {
      const previous = await prisma.attempt.findUnique({
        where: {
          studentPaperId_questionId_attemptIndex: {
            studentPaperId: session.id,
            questionId: body.questionId,
            attemptIndex: body.attemptIndex - 1,
          },
        },
      });
      if (!previous) {
        return fail(res, 409, `Attempt ${body.attemptIndex - 1} must be submitted first.`);
      }
      if (previous.isCorrect === null) {
        return fail(res, 409, `Attempt ${body.attemptIndex - 1} is still being graded.`);
      }
      if (previous.isCorrect === true) {
        return fail(res, 409, 'Previous attempt was correct; question is resolved.');
      }
    }

    const sameRung = await prisma.attempt.findUnique({
      where: {
        studentPaperId_questionId_attemptIndex: {
          studentPaperId: session.id,
          questionId: body.questionId,
          attemptIndex: body.attemptIndex,
        },
      },
      select: {
        isCorrect: true,
        answerMethod: true,
        submittedAnswer: true,
        s3Key: true,
        scanKeys: true,
      },
    });
    if (sameRung && sameRung.isCorrect !== null) {
      return fail(res, 409, `Attempt ${body.attemptIndex} has already been answered.`);
    }
    if (
      sameRung &&
      (body.answerMethod !== sameRung.answerMethod ||
        (body.answer ?? null) !== sameRung.submittedAnswer ||
        scanPages.join('\n') !== scanKeysOf(sameRung).join('\n'))
    ) {
      const failedJob = await prisma.job.findFirst({
        where: {
          id: aiGradeJobId({ studentPaperId: session.id, ...body }),
          tenantId: session.tenantId,
          state: 'failed',
        },
        select: { id: true },
      });
      if (!failedJob || (body.answerMethod !== 'SCAN' && body.answerMethod !== 'TYPED')) {
        return fail(
          res,
          409,
          'This answer is still being graded. You can continue with other questions.',
        );
      }
    }

    const paperQuestion = await prisma.question.findUnique({ where: { id: body.questionId } });
    if (!paperQuestion) return fail(res, 404, 'Question not found.');

    if (
      !paper?.questionIds.includes(paperQuestion.id) ||
      !isEnabledQuestionType(paperQuestion.type)
    )
      return fail(res, 404, 'Question not found in this paper.');

    const servedQuestionId =
      session.journey === 'SIMILAR_QUESTIONS' && body.attemptIndex > 1
        ? (
            await openRung(prisma, {
              tenantId: session.tenantId,
              studentId: session.studentId,
              studentPaperId: session.id,
              questionId: body.questionId,
              attemptIndex: body.attemptIndex,
            })
          ).servedQuestionId
        : body.questionId;
    const question =
      servedQuestionId === paperQuestion.id
        ? paperQuestion
        : await prisma.question.findUnique({ where: { id: servedQuestionId } });
    if (!question || !isEnabledQuestionType(question.type))
      return fail(res, 404, 'Question not found in this paper.');

    const secondsTaken = await resolveSecondsTaken(
      session.id,
      body.questionId,
      body.secondsTaken,
      paperQuestion.allocatedSeconds,
    );

    if (body.answerMethod === 'SKIPPED') {
      const { result } = await finalizeAttempt({
        tenantId: session.tenantId,
        studentPaperId: session.id,
        studentId: session.studentId,
        questionId: body.questionId,
        attemptIndex: body.attemptIndex,
        isCorrect: false,
        secondsTaken,
        answerMethod: 'SKIPPED',
        submittedAnswer: body.answer ?? null,
        gradedBy: 'auto',
        servedQuestionId,
        journey: session.journey,
        allocatedSeconds: paperQuestion.allocatedSeconds,
        maxMarks: paperQuestion.maxMarks,
        skipped: true,
      });
      if (!result) return fail(res, 500, 'Could not mark this question unanswered.');
      void publishExamEvent({
        studentPaperId: session.id,
        event: 'question-graded',
        payload: { questionId: body.questionId, ...result },
      });
      return ok(res, { finalized: true, isCorrect: false, ...result });
    }

    if (body.answerMethod === 'SCAN' || body.answerMethod === 'TYPED') {
      if (question.type === 'MCQ') {
        return fail(res, 400, 'Choose one of the options to answer this question.');
      }
      if (body.answerMethod === 'SCAN' && scanPages.length === 0) {
        return fail(res, 400, 'A scanned answer requires an uploaded image.');
      }

      await prisma.attempt.upsert({
        where: {
          studentPaperId_questionId_attemptIndex: {
            studentPaperId: session.id,
            questionId: body.questionId,
            attemptIndex: body.attemptIndex,
          },
        },
        create: {
          studentPaperId: session.id,
          questionId: body.questionId,
          attemptIndex: body.attemptIndex,
          servedQuestionId,
          submittedAnswer: body.answer ?? null,
          answerMethod: body.answerMethod,
          isCorrect: null,
          secondsTaken,
          gradedBy: 'ai',
          s3Key: scanPages[0] ?? null,
          scanKeys: scanPages,
        },
        update: {
          submittedAnswer: body.answer ?? null,
          answerMethod: body.answerMethod,
          isCorrect: null,
          secondsTaken,
          gradedBy: 'ai',
          s3Key: scanPages[0] ?? null,
          scanKeys: scanPages,
        },
      });

      const jobId = await enqueueAiGrade({
        tenantId: session.tenantId,
        studentPaperId: session.id,
        questionId: body.questionId,
        attemptIndex: body.attemptIndex,
        submittedAnswer: body.answer ?? null,
        answerMethod: body.answerMethod,
        s3Key: scanPages[0],
        ...(scanPages.length ? { s3Keys: scanPages } : {}),
      });
      await recordJobQueued({
        id: jobId,
        type: 'AI_GRADE',
        tenantId: session.tenantId,
        studentId: req.user!.id,
        studentPaperId: session.id,
        questionId: body.questionId,
      });

      logger.info('AI grading enqueued', { studentPaperId: session.id, jobId });
      return ok(res, { pending: true, jobId });
    }

    if (question.type !== 'MCQ') {
      return fail(res, 400, 'OPTION answers are only valid for MCQ questions.');
    }
    if (question.correctOptionIdx === null || question.correctOptionIdx === undefined) {
      logger.error('MCQ has no correctOptionIdx', { questionId: question.id });
      return fail(res, 500, 'Question is misconfigured.');
    }
    const submittedIdx = Number(body.answer);
    if (!Number.isInteger(submittedIdx)) {
      return fail(res, 400, 'MCQ answer must be the selected option index.');
    }
    const isCorrect = submittedIdx === question.correctOptionIdx;

    const outcome = await finalizeAttempt({
      tenantId: session.tenantId,
      studentPaperId: session.id,
      studentId: session.studentId,
      questionId: body.questionId,
      attemptIndex: body.attemptIndex,
      servedQuestionId,
      journey: session.journey,
      isCorrect,
      secondsTaken,
      answerMethod: 'OPTION',
      submittedAnswer: body.answer ?? null,
      gradedBy: 'auto',
      allocatedSeconds: paperQuestion.allocatedSeconds,
      maxMarks: paperQuestion.maxMarks,
    });
    const { decision, result } = outcome;
    const support = supportPayloadFor(
      question as unknown as Record<string, unknown>,
      decision.support,
      questionAskedAgain(outcome, servedQuestionId),
    );

    if (result) {
      void publishExamEvent({
        studentPaperId: session.id,
        event: 'question-graded',
        payload: {
          questionId: body.questionId,
          finalBin: result.finalBin,
          earnedMarks: result.earnedMarks,
          attemptsUsed: result.attemptsUsed,
          overTime: result.overTime,
          scaffoldActive: result.scaffoldActive,
          support,
        },
      });

      return ok(res, {
        finalized: true,
        isCorrect,
        finalBin: result.finalBin,
        earnedMarks: result.earnedMarks,
        attemptsUsed: result.attemptsUsed,
        overTime: result.overTime,
        scaffoldActive: result.scaffoldActive,
        support,
      });
    }

    ok(res, {
      finalized: false,
      isCorrect: false,
      nextState: decision.nextState,
      nextAttemptIndex: body.attemptIndex + 1,
      support,
    });
  }),
);
