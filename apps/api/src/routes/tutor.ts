import { Router } from 'express';
import { offeredSubTopicWhere, prisma, subtopicConcepts } from '@cwy/db';
import { env, istDayKey, logger } from '@cwy/config';
import { tutorSessionBody, tutorTopicBody } from '@cwy/config/contracts';
import { AiNotConfigured, AiQuotaExhausted, tutorReply } from '@cwy/core/ai';
import { can } from '@cwy/core';
import { consumeDailyQuota, refundDailyQuota } from '@cwy/utilities';
import {
  capabilityContext,
  requireAuth,
  requireVerified,
  requireTenantContext,
} from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';
import { visibleTo } from '../lib/paperAuthoring';

/**
 * AI Tutor — two modes, both behind auth, rate limiting and a daily spend cap.
 *
 *   - POST /tutor/session — Pink-bucket only, per question. The guardrail that
 *     matters is server-side: the question must actually be in the CALLING
 *     student's Pink bucket, checked fresh on every turn because bins move. That
 *     is what stops this from being a free-form chatbot on arbitrary content.
 *     The question itself is loaded here, tenant-scoped, and handed to the
 *     tutor as display text — never with its answer key.
 *   - POST /tutor/topic — topic-level, for a student browsing rather than stuck.
 *     There is no bucket to gate on, so the guardrail is scope: the subtopic must
 *     belong to the caller's own board and grade, and be one this workspace
 *     offers and can see. Staff who read a class's work reach it too, from the
 *     class report's helplines — for them the scope is the sub-topic's own
 *     cohort, under the same offering and visibility rules.
 *
 * Stateless: no chat history is persisted. The client resends a short, capped
 * history each turn.
 *
 * Both caps are enforced independently. The per-minute limiter stops a burst; the
 * per-day quota stops a student simply waiting out the minute and continuing
 * indefinitely. A turn the model failed to answer is refunded: the student got
 * nothing for it.
 *
 * Both tutors run on OpenAI; every other AI surface is Gemini. The error mapping
 * below matches the provider-neutral bases, so it does not care which.
 */
export const tutorRouter: Router = Router();
tutorRouter.use(requireAuth, requireTenantContext);

function tutorError(res: Parameters<typeof fail>[0], err: unknown): void {
  if (err instanceof AiNotConfigured) {
    logger.error('Tutor requested but its AI provider is not configured', {
      provider: err.provider,
      err: err.message,
    });
    fail(res, 503, 'The AI Tutor is temporarily unavailable.');
    return;
  }
  if (err instanceof AiQuotaExhausted) {
    // The provider's message is addressed to an operator (top up billing), not
    // to a student, so it goes to the log and the student gets the plain line.
    logger.error('Tutor provider quota exhausted', { provider: err.provider, err: err.message });
    fail(res, 503, 'The AI Tutor is temporarily unavailable. Please try again later.');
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

    // The question the tutor is helping with. Tenant visibility is part of the
    // lookup, and the select is the redaction: display text only, so the answer
    // key never enters the prompt at all.
    const question = await prisma.question.findFirst({
      where: { id: questionId, ...visibleTo(req.tenant!.id) },
      select: {
        prompt: true,
        options: true,
        subtopic: { select: { name: true, topic: { select: { name: true } } } },
      },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    const dayKey = istDayKey();
    const withinQuota = await consumeDailyQuota({
      scope: 'tutor',
      userId: req.user!.id,
      dayKey,
      max: env.TUTOR_DAILY_LIMIT,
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
          question: {
            prompt: question.prompt,
            options: Array.isArray(question.options) ? question.options.map(String) : null,
            topicName: question.subtopic.topic.name,
            subtopicName: question.subtopic.name,
          },
        }),
      );
    } catch (err) {
      await refundDailyQuota({ scope: 'tutor', userId: req.user!.id, dayKey });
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

    // Scope guard. For everyone: content this workspace can see at all, and a
    // sub-topic its curriculum selection offers — the same `offered*Where` rule
    // the student pickers read through, so the tutor cannot be pointed at a
    // topic the school unticked. A student additionally: their own board and
    // grade. Staff hold no cohort of their own, so the sub-topic's is the scope.
    // AND-ed rather than spread: the offering fragment and the cohort filter
    // both constrain `topic`, and a spread would silently drop one of them.
    //
    // Matched by concept, not id: a report or a task card names the
    // question's own sub-topic, which is last year's row once a school has
    // rolled over, and the offering check must be asked of THIS year's.
    const [named] = await subtopicConcepts(prisma, [subtopicId]);
    const subtopic = !named
      ? null
      : await prisma.subTopic.findFirst({
          where: {
            conceptKey: named.conceptKey,
            AND: [
              visibleTo(req.tenant!.id),
              offeredSubTopicWhere(req.tenant!),
              ...(isStudent
                ? [
                    {
                      topic: {
                        subject: { board: req.membership!.board!, grade: req.membership!.grade! },
                      },
                    },
                  ]
                : []),
            ],
          },
          select: {
            name: true,
            topic: { select: { name: true, subject: { select: { board: true, grade: true } } } },
          },
        });
    if (!subtopic) return fail(res, 404, 'Sub-topic not found for your board/grade.');
    const { board, grade } = subtopic.topic.subject;

    const dayKey = istDayKey();
    const withinQuota = await consumeDailyQuota({
      scope: 'tutor-topic',
      userId: req.user!.id,
      dayKey,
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
      await refundDailyQuota({ scope: 'tutor-topic', userId: req.user!.id, dayKey });
      tutorError(res, err);
    }
  }),
);
