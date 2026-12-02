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
  studentInClassroomNow,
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

/**
 * Exam Mode: sessions, the attempt ladder, integrity signals and submission.
 *
 * The ladder logic itself lives in `@cwy/core` — `assignBin` decides the bin and
 * `finalizeAttempt` commits it — so the synchronous MCQ path here and the async AI
 * worker produce identical outcomes.
 *
 * Removed relative to the pre-migration route: the AUDIO branch, which enqueued
 * onto a `whisper-grade` queue that had no consumer and then returned 501 to the
 * student regardless.
 */
export const examRouter: Router = Router();

/**
 * Load a StudentPaper and assert it belongs to the calling student — and, for
 * a paper set for a class, that they are still in that class. A student who
 * has moved on starts afresh in the new class; the old class's sittings stay
 * with its teachers (`canAccessPaper` reads them the same way).
 */
async function loadOwnedSession(spId: string, tenantId: string, studentId: string) {
  // Tenant is part of the LOOKUP, not a check applied afterwards. Finding the
  // row first and comparing second would mean the row had already been read out
  // of the database before we established the caller was entitled to it.
  const session = await prisma.studentPaper.findFirst({ where: { id: spId, tenantId } });
  // 404, never 403: the existence of another student's session is not ours to
  // confirm.
  if (!session || session.studentId !== studentId) return null;
  // TEMPORARY — a paper its teacher removed cannot be reopened, even part-sat.
  if ((await papersRemovedByTeacher([session.paperId])).size > 0) return null;
  const paper = await prisma.paper.findUnique({
    where: { id: session.paperId },
    select: { classroomId: true },
  });
  if (
    paper?.classroomId &&
    !(await studentInClassroomNow(tenantId, studentId, paper.classroomId))
  ) {
    return null;
  }
  return session;
}

/**
 * The try whose graded answer opened the CONTENT help (theory, explanation,
 * video) for this paper question in this sitting, or null. Read from server
 * rows, never from the client: a wrong second try on the original ladder, any
 * graded second try on the similar-question journey. Carries the question that
 * try SHOWED, which is what the help is about.
 */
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

/**
 * The question the latest answered try of this paper question showed — what a
 * closed ladder's scaffold is about. The paper's own question when nothing
 * else was shown.
 */
async function lastServedQuestionId(studentPaperId: string, questionId: string): Promise<string> {
  const last = await prisma.attempt.findFirst({
    where: { studentPaperId, questionId },
    orderBy: { attemptIndex: 'desc' },
    select: { servedQuestionId: true },
  });
  return last?.servedQuestionId ?? questionId;
}

/**
 * A scaffold as the exam screen receives it: each visual's pictures signed,
 * and nothing of how they were made — no brief, no key. A `question` visual
 * is the question's own picture (never a choice's); a drawn one not drawn yet
 * has no URL, and one that could not be drawn is left out.
 */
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

/**
 * Resolve the authoritative time-on-question for binning.
 *
 * Exam integrity: `secondsTaken` is client-supplied and feeds the
 * on-time/over-time decision that separates GREEN from PURPLE, so it can be
 * under-reported — the "0-trick". When the client opened the question through
 * `/start` there is a server-stamped `QuestionTiming` row, and the real
 * wall-clock since the last boundary is used instead. The boundary then advances
 * for the next attempt.
 *
 * Falls back to clamping the client value when no timing row exists, so a client
 * that never calls `/start` still works.
 */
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

// Matched routes carry these guards; the router shares the bare /api/v1 prefix.

// ───────────────────────── Start / read session ─────────────────────────

const startSchema = z.object({ paperId: z.string().min(1) });

/** POST /api/v1/student-papers */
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

    // Defence in depth for tenant-owned teacher content. Discovery already hides
    // another school's papers, but a paperId is guessable and shareable, so the
    // same boundary is enforced here. GLOBAL papers (seeded mocks and PYQs) are
    // unaffected — this blocks only a genuine cross-tenant mismatch.
    //
    // The old version compared `paper.school` to `user.school`, two self-reported
    // slug strings. This compares foreign keys.
    if (paper.visibility === 'TENANT' && paper.ownerTenantId !== req.tenant!.id) {
      return fail(res, 404, 'Paper not found.');
    }

    // A bank practice paper is built from one student's question bank, which
    // can hold their class's teacher questions. It starts only from the bank
    // (`POST /question-bank/practice`), which checks the caller's own bank
    // again: shared, its id would otherwise carry those questions to another
    // class. Its own sittings are opened by their id, never through here.
    if (paper.id.startsWith(QUESTION_BANK_PAPER_PREFIX)) {
      return fail(res, 404, 'Paper not found.');
    }

    // The same reasoning one level finer. A teacher's paper is set for one
    // class; discovery already hides it from the rest of the school, and a
    // paperId is guessable and shareable, so the audience is enforced here too.
    if (paper.classroomId) {
      const enrolled = await prisma.classroomEnrollment.findFirst({
        where: {
          classroomId: paper.classroomId,
          membershipId: req.membership!.id,
          leftAt: null,
        },
        select: { id: true },
      });
      if (!enrolled) return fail(res, 404, 'Paper not found.');
    }

    // Resume instead of create: Start → reload → Start must land the student back
    // in the SAME session rather than forking a phantom one. A deliberate
    // re-attempt is still possible once the earlier session is submitted.
    const existing = await prisma.studentPaper.findFirst({
      where: {
        tenantId: req.tenant!.id,
        studentId: req.user!.id,
        paperId: paper.id,
        status: 'in_progress',
      },
    });
    // A timed paper whose clock ran out while the student was away was over
    // then: it is submitted now, and a new sitting starts below — a past paper
    // can be sat again.
    if (existing && !(await submitIfTimeUp(existing, paper))) {
      logger.info('StudentPaper resumed', { studentPaperId: existing.id, paperId: paper.id });
      return ok(res, existing, 200);
    }

    // A move to another class is waiting for this student: the class they are
    // leaving sets them nothing new. Checked after the resume above, so the
    // test the move is waiting for can still be finished.
    if (paper.classroomId) {
      const hold = await prisma.classMoveHold.findFirst({
        where: { tenantId: req.tenant!.id, membershipId: req.membership!.id, appliedAt: null },
        select: { toClassroomId: true, toClassroom: { select: { name: true } } },
      });
      if (hold && hold.toClassroomId !== paper.classroomId) {
        return fail(
          res,
          409,
          `You are moving to ${hold.toClassroom.name}. Its papers open for you once the move is done.`,
        );
      }
    }

    // A withdrawn paper cannot be started. Checked after the resume above, so
    // a student mid-paper when it was withdrawn can still finish and submit.
    if (paper.withdrawnAt) {
      return fail(res, 410, 'This paper has been withdrawn and can no longer be started.');
    }

    // A paper a teacher set is sat once. Only CWY's own papers can be re-sat to
    // beat a best; a second sitting of the teacher's would overwrite the reading
    // they set it to take. Enforced here, not just by which pages show a button.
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

/** GET /api/v1/student-papers/:spId — session state plus this student's attempts. */
examRouter.get(
  '/student-papers/:spId',
  requireAuth,
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const found = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!found) return fail(res, 404, 'Session not found.');

    // A timed sitting whose clock ran out while the student was away is
    // submitted on the way in, so the exam screen goes straight to the report.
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
    // The time left, counted by the server: the screen counts down from it
    // rather than from its own start, which a reload or a second device reset.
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

/**
 * GET /api/v1/student-papers/:spId/rungs/:questionId — the tries this sitting
 * has opened for one paper question: the similar question each shows.
 *
 * A try is opened by the server when the one before it is graded wrong, so
 * nothing here can be fetched ahead of the ladder — a question that has not
 * been reached has no row to return. Stripped for exam delivery like the
 * paper itself: no key, no help fields.
 */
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

    // The next try is opened when the one before is graded wrong. A grader that
    // predates rungs (an old instance mid-deploy) opens none, so open it here:
    // only for an open ladder whose latest try is a plain wrong answer, never
    // ahead of the ladder. First write wins, so this is a read once it exists.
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
    // Each served question with its pictures signed: a similar question asks
    // about its row's figure, and is unanswerable without it.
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

/**
 * GET /api/v1/student-papers/:spId/support/:questionId
 *
 * Reload-safe support resolver. The live attempt response carries the unlocked
 * tier inline, but a refresh loses it, so the client re-fetches here. The tier is
 * recomputed from server-verified attempt state and never from a client
 * assertion, so nothing can be unlocked ahead of the ladder.
 */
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
    // The original ladder's help is for trying the same question again, so a
    // closed question has none left to reveal.
    if (finalized && session.journey === 'SAME_QUESTION') return ok(res, { support: null });

    // The latest graded try decides the help — and the question it showed is
    // what the help is about. "Mark as unanswered" opens none, as in the live
    // response.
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

/**
 * GET /api/v1/student-papers/:spId/theory/:questionId — the "Read Theory" note.
 *
 * Theory is re-teach content, so it opens with the rest of it: once the second
 * try is graded (wrong, on the original ladder) for THIS question in THIS
 * sitting (`contentUnlock`). Decided from server-side attempt rows. Once
 * unlocked it stays readable for the rest of the sitting, including after the
 * question closes — a student who was told to read it should be able to finish.
 */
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

/**
 * GET /api/v1/student-papers/:spId/video-hint/:questionId — the third-attempt
 * video, searched for the mistake the student's second answer showed.
 *
 * Opens with the theory note, after a WRONG second try, and reads the option
 * from that attempt against the question it answered — never from the
 * client. Answers `{ video: null }` whenever there is nothing better than the
 * sub-topic search the support payload already carries: no AI key, a refusal,
 * a timeout. The exam shows that search meanwhile, so this never blocks a try.
 */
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
    // A right second try has no mistake to search for.
    if (unlocking.isCorrect) return ok(res, { video: null });

    // The option index means something only against the question it answered.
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
      // Any failure falls back to the sub-topic search the student already has.
      logger.warn('Video hint unavailable', {
        studentPaperId: session.id,
        questionId,
        err: (err as Error).message,
      });
      ok(res, { video: null });
    }
  }),
);

/**
 * GET /api/v1/student-papers/:spId/theory-hint/:questionId — the theory note
 * for THIS question, beside the sub-topic's stored one.
 *
 * Opens with the theory drawer, and is about the question the second try
 * showed. The model is given the question and its options, never the key. Answers `{ theory: null }` whenever there is nothing better than
 * the stored note: no AI key, a refusal, a timeout. The drawer shows that note
 * meanwhile, so this never blocks a try.
 */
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

    // The note is about the question the second try showed.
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
      // Any failure falls back to the stored note the drawer already shows.
      logger.warn('Theory hint unavailable', {
        studentPaperId: session.id,
        questionId,
        err: (err as Error).message,
      });
      ok(res, { theory: null });
    }
  }),
);

/**
 * Has this sitting's ladder for the question opened its scaffold — closed in
 * Pink, or (on the similar-question journey) after its third try? Read from
 * the sitting's own result row — `assignBin` decides it, once — and never from
 * the client. A result exists only for a question of this sitting's paper.
 */
async function scaffoldOpened(studentPaperId: string, questionId: string): Promise<boolean> {
  const result = await prisma.questionResult.findUnique({
    where: { studentPaperId_questionId: { studentPaperId, questionId } },
    select: { scaffoldActive: true },
  });
  return result?.scaffoldActive === true;
}

/**
 * GET /api/v1/student-papers/:spId/scaffold/:questionId — the ladder's last
 * rung: CWY's authored scaffold for the question's sub-topic.
 *
 * Opens with `scaffoldActive` — Pink, or any third try on the similar-question
 * journey — and stays readable for the rest of the sitting and after it. Theory and worked examples only: the scaffold's
 * practice questions are graded on the spot with unlimited retries, so they
 * wait for the scaffold path after the paper.
 */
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

    // The question's own cohort: it is the one the paper was set for.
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

/**
 * GET /api/v1/student-papers/:spId/scaffold-steps/:questionId — the question
 * the last try showed, broken into steps that stop short of its answer.
 *
 * Opens on the same rung as the authored scaffold. The model is given the
 * question and its options, never the key. Answers `{ steps: null }` whenever
 * there is nothing to add to the authored scaffold: no AI key, a refusal, a
 * timeout, too little left once the options are taken out.
 */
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

    // The steps break down the question the last try showed.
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
      // A question with a picture is broken down looking at it, and its steps
      // may show pictures. Fetched only when its steps are not cached yet.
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

      // The question's workspace keeps its pictures; CWY's own for a shared one.
      const owner = question.ownerTenantId ?? (await findFirstPartyTenant())?.id ?? null;
      if (owner && scaffoldPicturesPending(steps)) {
        // One job per question: the steps go out now, the pictures follow.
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
      // Any failure leaves the authored scaffold as the whole rung.
      logger.warn('Scaffold steps unavailable', {
        studentPaperId: session.id,
        questionId,
        err: (err as Error).message,
      });
      ok(res, { steps: null });
    }
  }),
);

// ─────────────────────────── Exam integrity ───────────────────────────

/**
 * POST /api/v1/student-papers/:spId/questions/:questionId/start
 *
 * Stamps a server-side clock when a question is first opened. Idempotent and
 * reload-safe — a re-open must never reset the clock, or the timing guarantee
 * evaporates.
 */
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
      // First open wins.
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

/** POST /api/v1/student-papers/:spId/integrity — append a soft-proctoring signal. */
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

// ───────────────────────────── Effort metrics ─────────────────────────────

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

/** PATCH /api/v1/student-papers/:spId/time — the client's ~30s heartbeat. */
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

// ─────────────────────────────── Submit ───────────────────────────────

/** POST /api/v1/student-papers/:spId/submit — lock attempts, enqueue the report. */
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

// ───────────────────────────── Attempt ladder ─────────────────────────────

/** POST /api/v1/student-papers/:spId/attempts */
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
    // A scan's pages, in the order the student added them: a page list, or the
    // one key a client from before pages sends. A page sent twice is one page.
    const scanPages = body.s3Keys?.length
      ? [...new Set(body.s3Keys)]
      : body.s3Key
        ? [body.s3Key]
        : [];

    // Ownership: every submitted scan key MUST live under this student's prefix.
    // Without this, a student could point an attempt at another student's upload.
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
    // Pens down: past the paper's clock and its grace, no answer is taken, and
    // the paper is submitted as the student left it.
    if (paper && (await submitIfTimeUp(session, paper))) {
      return fail(res, 409, 'Time is up. Your paper has been submitted.');
    }

    // The question must not already be finalized.
    const existingResult = await prisma.questionResult.findUnique({
      where: {
        studentPaperId_questionId: { studentPaperId: session.id, questionId: body.questionId },
      },
    });
    if (existingResult) {
      return fail(res, 409, 'Question already finalized; no further attempts allowed.');
    }

    // This question is awaiting a teacher. Neither a retry nor "unanswered"
    // may overwrite the scan or turn the withheld grade into a Pink bucket.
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

    // Ladder integrity: attempt N>1 requires attempt N-1 to exist and be wrong.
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

    // One answer per rung. Without this, a wrong first answer could simply be
    // posted again as attempt 1 with the next option — the hint it just unlocked
    // in hand — until one was right, and the question would land Green at full
    // marks. A graded attempt at this index is final. A PENDING one (written
    // answer, grade in flight) falls through: re-posting it is how a failed
    // grading job is retried, and the queue dedupes one still running.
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
      // Keep the submitted scan stable while a worker may still be reading it.
      // A terminal service failure permits a new upload at this same rung.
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

    // The paper's question: it keys the ladder and carries the bucket's marks
    // and clock.
    const paperQuestion = await prisma.question.findUnique({ where: { id: body.questionId } });
    if (!paperQuestion) return fail(res, 404, 'Question not found.');

    // A question of a type papers no longer carry is answered as though it were
    // not in the paper at all — a sitting started before the restriction must
    // not reach a grader the product has switched off.
    if (
      !paper?.questionIds.includes(paperQuestion.id) ||
      !isEnabledQuestionType(paperQuestion.type)
    )
      return fail(res, 404, 'Question not found in this paper.');

    // The question this try SHOWS — a similar one at tries 2 and 3 of a
    // similar-question sitting. Never taken from the client. The try was opened
    // when the one before it was graded wrong; opening it again here only reads
    // that row (first write wins), and opens it if a grader that predates rungs
    // graded the try before — the checks above have proved that try wrong.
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
    // Loaded WITH the answer-key fields — server-side only, never serialized.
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

    // The student is explicitly closing the ladder without another guess.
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
        // After a wrong subjective attempt, "Submit anyway" keeps the student's
        // retained/edited response in the audit trail while closing the ladder.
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
        // The PAPER's question: a client keys its results by it.
        payload: { questionId: body.questionId, ...result },
      });
      return ok(res, { finalized: true, isCorrect: false, ...result });
    }

    // ── SCAN / TYPED → asynchronous AI grading ──
    if (body.answerMethod === 'SCAN' || body.answerMethod === 'TYPED') {
      // An MCQ is graded by its key, never by a model reading typed or scanned
      // text — which would grade it against an empty marking scheme.
      if (question.type === 'MCQ') {
        return fail(res, 400, 'Choose one of the options to answer this question.');
      }
      if (body.answerMethod === 'SCAN' && scanPages.length === 0) {
        return fail(res, 400, 'A scanned answer requires an uploaded image.');
      }

      // Record the attempt as pending FIRST, so a crash between here and the
      // enqueue leaves a visible pending attempt rather than a silent gap.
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
          // Written once, here: the worker grades against it.
          servedQuestionId,
          submittedAnswer: body.answer ?? null,
          answerMethod: body.answerMethod,
          isCorrect: null,
          secondsTaken,
          gradedBy: 'ai',
          // Every page, and the first again where readers from before pages look.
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

    // ── OPTION (MCQ) → synchronous exact-match grading ──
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

    // The same ladder and persistence the AI worker uses.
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
    // The help after this try, from the question it showed — revealed NOW and
    // only now, never in the paper's payload. Its worked solution goes only
    // when that question will not be asked again (`revealedFields`).
    const support = supportPayloadFor(
      question as unknown as Record<string, unknown>,
      decision.support,
      questionAskedAgain(outcome, servedQuestionId),
    );

    if (result) {
      // Publish for any SSE listener. The response below already carries the
      // verdict, so this is for other tabs and for the mastery board.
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
        // A finalized question is not necessarily a solved one: a wrong third
        // attempt finalizes too, as Pink.
        isCorrect,
        finalBin: result.finalBin,
        earnedMarks: result.earnedMarks,
        attemptsUsed: result.attemptsUsed,
        overTime: result.overTime,
        scaffoldActive: result.scaffoldActive,
        support,
      });
    }

    // Wrong, but the ladder is still open: the help goes with the next try.

    ok(res, {
      finalized: false,
      isCorrect: false,
      nextState: decision.nextState,
      nextAttemptIndex: body.attemptIndex + 1,
      support,
    });
  }),
);
