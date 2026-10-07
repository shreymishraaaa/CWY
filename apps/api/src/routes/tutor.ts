import { Router } from 'express';
import { prisma } from '@cwy/db';
import { env, istDayKey, logger } from '@cwy/config';
import { tutorSessionBody, tutorTopicBody } from '@cwy/config/contracts';
import { GeminiNotConfigured, GeminiQuotaExhausted, tutorReply } from '@cwy/core/ai';
import { can } from '@cwy/core';
import { consumeDailyQuota } from '@cwy/utilities';
import {
  capabilityContext,
  requireAuth,
  requireVerified,
  requireTenantContext,
} from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';

/**
 * AI Tutor — two modes, both behind auth, rate limiting and a daily spend cap.
 *
 *   - POST /tutor/session — Pink-bucket only, per question. The guardrail that
 *     matters is server-side: the question must actually be in the CALLING
 *     student's Pink bucket, checked fresh on every turn because bins move. That
 *     is what stops this from being a free-form chatbot on arbitrary content.
 *   - POST /tutor/topic — topic-level, for a student browsing rather than stuck.
 *     There is no bucket to gate on, so the guardrail is scope: the subtopic must
 *     belong to the caller's own board and grade. Staff who read a class's work
 *     reach it too, from the class report's helplines — for them the scope is
 *     the sub-topic's own cohort, and it must be one this workspace can see.
 *
 * Stateless: no chat history is persisted. The client resends a short, capped
 * history each turn.
 *
 * Both caps are enforced independently. The per-minute limiter stops a burst; the
 * per-day quota stops a student simply waiting out the minute and continuing
 * indefinitely.
 */
export const tutorRouter: Router = Router();
tutorRouter.use(requireAuth, requireTenantContext);

function tutorError(res: Parameters<typeof fail>[0], err: unknown): void {
  if (err instanceof GeminiNotConfigured) {
    logger.error('Tutor requested but GEMINI_API_KEY is not configured');
    fail(res, 503, 'The AI Tutor is temporarily unavailable.');
    return;
  }
  if (err instanceof GeminiQuotaExhausted) {
    fail(res, 503, err.message);
    return;
  }
  logger.error('Tutor reply failed', {
    err: err instanceof Error ? err.message : String(err),
  });
  fail(
    res,
    502,
    'The AI Tutor is unavailable right now. Try the theory note or Scaffold Mode instead.',
  );
}

/** POST /api/v1/tutor/session */
tutorRouter.post(
  '/session',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 10, label: 'tutor', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    if (req.membership!.role !== 'STUDENT') {
      return fail(res, 403, 'The AI Tutor is only available to students.');
    }
    const { board, grade } = req.membership!;
    if (!board || !grade) {
      return fail(res, 400, 'Finish onboarding to set your board and grade first.');
    }

    const parsed = tutorSessionBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
    }
    const { questionId, studentHistory } = parsed.data;

    // Bucket gate. Checked fresh every turn: a card that was Pink a minute ago
    // may not be now, and this is what makes "Pink bucket only" a server rule
    // rather than a UI convention a client could bypass.
    const card = await prisma.taskCard.findUnique({
      where: {
        tenantId_studentId_questionId: {
          tenantId: req.tenant!.id,
          studentId: req.user!.id,
          questionId,
        },
      },
      select: { currentBin: true },
    });
    if (!card || card.currentBin !== 'PINK') {
      return fail(res, 403, 'The AI Tutor is only available for a question in your Pink bucket.');
    }

    const withinQuota = await consumeDailyQuota({
      scope: 'tutor',
      userId: req.user!.id,
      dayKey: istDayKey(),
      max: env.TUTOR_DAILY_LIMIT,
    });
    if (!withinQuota) {
      return fail(res, 429, "You've reached today's AI Tutor limit. It resets tomorrow.");
    }

    try {
      ok(res, await tutorReply({ history: studentHistory, board, grade }));
    } catch (err) {
      tutorError(res, err);
    }
  }),
);

/** POST /api/v1/tutor/topic */
tutorRouter.post(
  '/topic',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 10, label: 'tutor-topic', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const isStudent = req.membership!.role === 'STUDENT';
    if (!isStudent && !can(capabilityContext(req), 'read:assigned-students')) {
      return fail(res, 403, 'The AI Tutor is only available to students and their teachers.');
    }
    if (isStudent && (!req.membership!.board || !req.membership!.grade)) {
      return fail(res, 400, 'Finish onboarding to set your board and grade first.');
    }

    const parsed = tutorTopicBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
    }
    const { subtopicId, studentHistory } = parsed.data;

    // Scope guard. A student: the subtopic must be in their own board and
    // grade. Staff hold no cohort of their own, so the subtopic's cohort is the
    // scope — and it must be content this workspace can see at all.
    const subtopic = await prisma.subTopic.findFirst({
      where: {
        id: subtopicId,
        ...(isStudent
          ? {
              topic: {
                subject: { board: req.membership!.board!, grade: req.membership!.grade! },
              },
            }
          : { OR: [{ visibility: 'GLOBAL' }, { ownerTenantId: req.tenant!.id }] }),
      },
      select: {
        name: true,
        topic: { select: { name: true, subject: { select: { board: true, grade: true } } } },
      },
    });
    if (!subtopic) return fail(res, 404, 'Sub-topic not found for your board/grade.');
    const { board, grade } = subtopic.topic.subject;

    const withinQuota = await consumeDailyQuota({
      scope: 'tutor-topic',
      userId: req.user!.id,
      dayKey: istDayKey(),
      max: env.TUTOR_TOPIC_DAILY_LIMIT,
    });
    if (!withinQuota) {
      return fail(res, 429, "You've reached today's AI Tutor limit. It resets tomorrow.");
    }

    try {
      ok(
        res,
        await tutorReply({
          history: studentHistory,
          board,
          grade,
          topic: `${subtopic.topic.name} — ${subtopic.name}`,
        }),
      );
    } catch (err) {
      tutorError(res, err);
    }
  }),
);
