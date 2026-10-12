import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import { attemptBody, readingSeconds } from '@cwy/config/contracts';
import {
  finalizeAttempt,
  recomputeConfidenceBands,
  revealSupportContent,
  supportAfterWrongAttempt,
  theoryForSubtopic,
} from '@cwy/core';
import {
  enqueueAiGrade,
  enqueueReportGeneration,
  invalidateTeacherOverview,
  isKeyOwnedBy,
  publishExamEvent,
  recordJobQueued,
} from '@cwy/utilities';
import { requireAuth, requireVerified, requireTenantContext } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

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

/** Load a StudentPaper and assert it belongs to the calling student. */
async function loadOwnedSession(spId: string, tenantId: string, studentId: string) {
  // Tenant is part of the LOOKUP, not a check applied afterwards. Finding the
  // row first and comparing second would mean the row had already been read out
  // of the database before we established the caller was entitled to it.
  const session = await prisma.studentPaper.findFirst({ where: { id: spId, tenantId } });
  // 404, never 403: the existence of another student's session is not ours to
  // confirm.
  if (!session || session.studentId !== studentId) return null;
  return session;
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
 *
 * A subjective question's reading window (`answerUnlockSeconds`) is not
 * answering time: the answer box is shut while it runs, and the Green/Purple
 * clock starts when it opens. So the first attempt's server time is measured
 * from the end of the window — reading must never cost a student Green.
 */
async function resolveSecondsTaken(
  studentPaperId: string,
  questionId: string,
  clientSeconds: number,
  allocatedSeconds: number,
  readingWindowSeconds = 0,
): Promise<number> {
  const cap = allocatedSeconds * 2;
  const clampedClient = Math.min(Math.max(0, clientSeconds), cap);

  const timing = await prisma.questionTiming.findUnique({
    where: { studentPaperId_questionId: { studentPaperId, questionId } },
  });
  if (!timing) return clampedClient;

  const elapsed = Math.floor((Date.now() - new Date(timing.lastEventAt).getTime()) / 1000);
  const serverSeconds = timing.attemptsSeen === 0 ? elapsed - readingWindowSeconds : elapsed;
  await prisma.questionTiming.update({
    where: { studentPaperId_questionId: { studentPaperId, questionId } },
    data: { lastEventAt: new Date(), attemptsSeen: { increment: 1 } },
  });
  return Math.min(Math.max(0, serverSeconds), cap);
}

// Exam delivery is a student surface and is always tenant-scoped: a sitting
// belongs to a workspace, and so do the task cards and results it produces.
examRouter.use(requireAuth, requireTenantContext);

// ───────────────────────── Start / read session ─────────────────────────

const startSchema = z.object({ paperId: z.string().min(1) });

/** POST /api/v1/student-papers */
examRouter.post(
  '/student-papers',
  requireAuth,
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
    if (existing) {
      logger.info('StudentPaper resumed', { studentPaperId: existing.id, paperId: paper.id });
      return ok(res, existing, 200);
    }

    // A withdrawn paper cannot be started. Checked after the resume above, so
    // a student mid-paper when it was withdrawn can still finish and submit.
    if (paper.withdrawnAt) {
      return fail(res, 410, 'This paper has been withdrawn and can no longer be started.');
    }

    const session = await prisma.studentPaper.create({
      data: { tenantId: req.tenant!.id, studentId: req.user!.id, paperId: paper.id },
    });
    logger.info('StudentPaper started', { studentPaperId: session.id, paperId: paper.id });
    ok(res, session, 201);
  }),
);

/** GET /api/v1/student-papers/:spId — session state plus this student's attempts. */
examRouter.get(
  '/student-papers/:spId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');

    const [attempts, results] = await Promise.all([
      prisma.attempt.findMany({
        where: { studentPaperId: session.id },
        orderBy: [{ questionId: 'asc' }, { attemptIndex: 'asc' }],
      }),
      prisma.questionResult.findMany({ where: { studentPaperId: session.id } }),
    ]);
    ok(res, { session, attempts, results });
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
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    const questionId = param(req, 'questionId');

    // Finalized → nothing left to reveal.
    const finalized = await prisma.questionResult.findUnique({
      where: { studentPaperId_questionId: { studentPaperId: session.id, questionId } },
    });
    if (finalized) return ok(res, { support: null });

    // The highest wrong attempt determines which rung is unlocked.
    const attempts = await prisma.attempt.findMany({
      where: { studentPaperId: session.id, questionId },
      orderBy: { attemptIndex: 'desc' },
    });
    const lastWrong = attempts.find((a) => a.isCorrect === false);
    const support = lastWrong ? supportAfterWrongAttempt(lastWrong.attemptIndex) : null;
    if (!support) return ok(res, { support: null });

    const question = await prisma.question.findUnique({ where: { id: questionId } });
    if (!question) return fail(res, 404, 'Question not found.');

    const content =
      question.type !== 'MCQ' && lastWrong?.aiHint
        ? support.tier === 'HINTS'
          ? { tipsText: lastWrong.aiHint }
          : { strongHintText: lastWrong.aiHint }
        : revealSupportContent(question as unknown as Record<string, unknown>, support.fields);

    ok(res, {
      support: {
        tier: support.tier,
        content,
      },
    });
  }),
);

/**
 * GET /api/v1/student-papers/:spId/theory/:questionId — the "Read Theory" note.
 *
 * Theory is re-teach content, so it opens on the same rung as the rest of it:
 * once a wrong attempt has unlocked the CONTENT tier for THIS question in THIS
 * sitting. Decided from server-side attempt rows, never from the client. Once
 * unlocked it stays readable for the rest of the sitting, including after the
 * question closes — a student who was told to read it should be able to finish.
 */
examRouter.get(
  '/student-papers/:spId/theory/:questionId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    const questionId = param(req, 'questionId');

    const paper = await prisma.paper.findUnique({
      where: { id: session.paperId },
      select: { questionIds: true },
    });
    if (!paper?.questionIds.includes(questionId)) return fail(res, 404, 'Question not found.');

    const wrong = await prisma.attempt.findMany({
      where: { studentPaperId: session.id, questionId, isCorrect: false },
      select: { attemptIndex: true },
    });
    const unlocked = wrong.some(
      (a) => supportAfterWrongAttempt(a.attemptIndex)?.tier === 'CONTENT',
    );
    if (!unlocked) return fail(res, 403, 'Theory opens after your second try.');

    const question = await prisma.question.findUnique({
      where: { id: questionId },
      select: { subtopicId: true },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    ok(res, { theory: await theoryForSubtopic(question.subtopicId) });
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
  rateLimit({ windowMs: 60_000, max: 20, label: 'submit', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    if (session.status === 'submitted') return ok(res, session);

    // Atomic claim: two concurrent submits can both pass the read above, but only
    // one flips the row — and only that one enqueues the report.
    const claimed = await prisma.studentPaper.updateMany({
      where: { id: session.id, status: { not: 'submitted' } },
      data: { status: 'submitted', submittedAt: new Date() },
    });
    const updated = await prisma.studentPaper.findUniqueOrThrow({ where: { id: session.id } });
    if (claimed.count === 0) return ok(res, updated);

    await recordJobQueued({
      id: session.id,
      type: 'REPORT_GENERATION',
      tenantId: session.tenantId,
      studentId: req.user!.id,
      studentPaperId: session.id,
    });
    await enqueueReportGeneration({
      tenantId: session.tenantId,
      studentPaperId: session.id,
      studentId: req.user!.id,
    });

    // A new submission changes class-wide stats.
    void invalidateTeacherOverview(session.tenantId, session.paperId);

    // Recompute confidence bands off the request path: the student is waiting on
    // a redirect, not on this.
    const { board, grade } = req.membership!;
    if (board && grade) {
      void recomputeConfidenceBands(req.tenant!.id, req.user!.id, board, grade).catch((err) =>
        logger.error('Confidence band recompute failed', {
          studentPaperId: session.id,
          err: (err as Error).message,
        }),
      );
    }

    logger.info('StudentPaper submitted', { studentPaperId: session.id });
    ok(res, updated);
  }),
);

// ───────────────────────────── Attempt ladder ─────────────────────────────

/** POST /api/v1/student-papers/:spId/attempts */
examRouter.post(
  '/student-papers/:spId/attempts',
  requireAuth,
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

    // Ownership: a submitted scan key MUST live under this student's prefix.
    // Without this, a student could point an attempt at another student's upload.
    if (body.s3Key && !isKeyOwnedBy(body.s3Key, req.tenant!.id, req.user!.id, 'scans')) {
      return fail(res, 403, 'Scan key does not belong to you.');
    }

    const session = await loadOwnedSession(param(req, 'spId'), req.tenant!.id, req.user!.id);
    if (!session) return fail(res, 404, 'Session not found.');
    if (session.status !== 'in_progress') {
      return fail(res, 409, 'Session is locked; no further attempts allowed.');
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

    // Loaded WITH the answer-key fields — server-side only, never serialized.
    const question = await prisma.question.findUnique({ where: { id: body.questionId } });
    if (!question) return fail(res, 404, 'Question not found.');

    const paper = await prisma.paper.findUnique({
      where: { id: session.paperId },
      select: { questionIds: true },
    });
    if (!paper?.questionIds.includes(question.id))
      return fail(res, 404, 'Question not found in this paper.');

    const secondsTaken = await resolveSecondsTaken(
      session.id,
      body.questionId,
      body.secondsTaken,
      question.allocatedSeconds,
      readingSeconds(question),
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
        allocatedSeconds: question.allocatedSeconds,
        maxMarks: question.maxMarks,
        skipped: true,
      });
      if (!result) return fail(res, 500, 'Could not mark this question unanswered.');
      void publishExamEvent({
        studentPaperId: session.id,
        event: 'question-graded',
        payload: { questionId: question.id, ...result },
      });
      return ok(res, { finalized: true, isCorrect: false, ...result });
    }

    // ── SCAN / TYPED → asynchronous AI grading ──
    if (body.answerMethod === 'SCAN' || body.answerMethod === 'TYPED') {
      if (body.answerMethod === 'SCAN' && !body.s3Key) {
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
          submittedAnswer: body.answer ?? null,
          answerMethod: body.answerMethod,
          isCorrect: null,
          secondsTaken,
          gradedBy: 'ai',
          s3Key: body.s3Key ?? null,
        },
        update: {
          submittedAnswer: body.answer ?? null,
          answerMethod: body.answerMethod,
          isCorrect: null,
          secondsTaken,
          gradedBy: 'ai',
          s3Key: body.s3Key ?? null,
        },
      });

      const jobId = await enqueueAiGrade({
        tenantId: session.tenantId,
        studentPaperId: session.id,
        questionId: body.questionId,
        attemptIndex: body.attemptIndex,
        submittedAnswer: body.answer ?? null,
        answerMethod: body.answerMethod,
        s3Key: body.s3Key,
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
    const { decision, result } = await finalizeAttempt({
      tenantId: session.tenantId,
      studentPaperId: session.id,
      studentId: session.studentId,
      questionId: body.questionId,
      attemptIndex: body.attemptIndex,
      isCorrect,
      secondsTaken,
      answerMethod: 'OPTION',
      submittedAnswer: body.answer ?? null,
      gradedBy: 'auto',
      allocatedSeconds: question.allocatedSeconds,
      maxMarks: question.maxMarks,
    });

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
        },
      });

      return ok(res, {
        finalized: true,
        isCorrect: true,
        finalBin: result.finalBin,
        earnedMarks: result.earnedMarks,
        attemptsUsed: result.attemptsUsed,
        overTime: result.overTime,
        scaffoldActive: result.scaffoldActive,
      });
    }

    // Wrong, but the ladder is still open. Reveal the unlocked tier's fields NOW
    // and only now — HINTS before attempt 2, CONTENT before attempt 3. They never
    // appear in the initial question payload.
    const support = decision.support
      ? {
          tier: decision.support.tier,
          content: revealSupportContent(
            question as unknown as Record<string, unknown>,
            decision.support.fields,
          ),
        }
      : null;

    ok(res, {
      finalized: false,
      isCorrect: false,
      nextState: decision.nextState,
      nextAttemptIndex: body.attemptIndex + 1,
      support,
    });
  }),
);
