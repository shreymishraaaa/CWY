import { Router } from 'express';
import { offeredSubTopicWhere, prisma, subtopicConcepts, visibleTo } from '@cwy/db';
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
import { canAccessPaper } from '../lib/access';
import { loadStudentTries, loadTutorQuestion } from '../lib/tutorContext';
import { readableTargets, readsWholeTenant } from '../lib/teacherScope';

/**
 * AI Tutor — two modes, both behind auth, rate limiting and a daily spend cap.
 *
 *   - POST /tutor/session — Pink-bucket only, per question. The guardrail that
 *     matters is server-side: the question must actually be in the CALLING
 *     student's Pink bucket, checked fresh on every turn because bins move. That
 *     is what stops this from being a free-form chatbot on arbitrary content —
 *     with the tutor's own `offTopic` verdict, which the server answers in its
 *     own words. The question is loaded here, tenant-scoped, with its figure and
 *     the student's own tries at it — the help each opened, and photos of a
 *     written answer (`lib/tutorContext.ts`) — so the tutor never asks for any
 *     of it, and never with its answer key.
 *   - POST /tutor/topic — topic-level, for a student browsing rather than stuck.
 *     There is no bucket to gate on, so the guardrail is scope: the subtopic must
 *     belong to the caller's own board and grade, and be one this workspace
 *     offers and can see. Staff who read a class's work reach it too, from the
 *     class report's helplines — for them the scope is the sub-topic's own
 *     cohort, under the same offering and visibility rules. A chat opened on
 *     one question — a report row, a helpline — names it, and gets it: for a
 *     student, only one they have answered; on a report, with that sitting's
 *     tries, read only by someone who may read the sitting.
 *
 * Stateless: no chat history is persisted. The client resends a short, capped
 * history each turn.
 *
 * Both caps are enforced independently. The per-minute limiter stops a burst; the
 * per-day quota stops a student simply waiting out the minute and continuing
 * indefinitely. A turn the model failed to answer is refunded: the student got
 * nothing for it.
 *
 * Both tutors use the configured tutor model through OpenRouter. The error
 * mapping below distinguishes missing configuration and spent credit.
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
    const context = await loadTutorQuestion(req.tenant!.id, questionId);
    if (!context) return fail(res, 404, 'Question not found.');
    // What the student answered, try by try, in their latest sitting with it,
    // the help each try opened, and photos of what they wrote.
    const work = await loadStudentTries({
      tenantId: req.tenant!.id,
      studentId: req.user!.id,
      questionId,
    });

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
          question: context.question,
          tries: work.tries,
          figures: context.figures,
          choicePictures: context.choicePictures,
          photos: work.photos,
        }),
      );
    } catch (err) {
      await refundDailyQuota({ scope: 'tutor', userId: req.user!.id, dayKey });
      tutorError(res, err);
    }
  }),
);

/**
 * May this member of staff talk a question through with no sitting named — a
 * class's helpline? CWY's own questions, yes; the school's, only on a paper
 * they read, as its reports are read. A school admin reads them all.
 */
async function staffMayDiscuss(
  req: Parameters<typeof readsWholeTenant>[0],
  questionId: string,
): Promise<boolean> {
  if (readsWholeTenant(req)) return true;
  const own = await prisma.question.findFirst({
    where: { id: questionId, ownerTenantId: req.tenant!.id },
    select: { id: true },
  });
  if (!own) return true;
  const paperIds = [...new Set((await readableTargets(req, {})).map((t) => t.paperId))];
  if (paperIds.length === 0) return false;
  const onReadable = await prisma.paper.count({
    where: { id: { in: paperIds }, questionIds: { has: questionId } },
  });
  return onReadable > 0;
}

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
    const { subtopicId, studentHistory, questionId, studentPaperId } = parsed.data;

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

    // The question the chat is on, when it names one. A student is told about
    // one they have answered, never one still ahead of them; on a report, the
    // sitting's tries go with it, for whoever may read that sitting.
    let context: Awaited<ReturnType<typeof loadTutorQuestion>> = null;
    let work: Awaited<ReturnType<typeof loadStudentTries>> = { tries: [], photos: [] };
    if (questionId) {
      if (studentPaperId && !(await canAccessPaper(req, studentPaperId))) {
        return fail(res, 404, 'Question not found.');
      }
      const sitting = studentPaperId
        ? await prisma.studentPaper.findFirst({
            where: { id: studentPaperId, tenantId: req.tenant!.id },
            select: { studentId: true },
          })
        : null;
      const studentId = sitting?.studentId ?? (isStudent ? req.user!.id : null);
      if (studentId) {
        work = await loadStudentTries({
          tenantId: req.tenant!.id,
          studentId,
          questionId,
          studentPaperId,
        });
      }
      if (isStudent && work.tries.length === 0) return fail(res, 404, 'Question not found.');
      if (!isStudent && !sitting && !(await staffMayDiscuss(req, questionId))) {
        return fail(res, 404, 'Question not found.');
      }
      context = await loadTutorQuestion(req.tenant!.id, questionId);
      if (!context) return fail(res, 404, 'Question not found.');
    }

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
          question: context?.question ?? null,
          tries: work.tries,
          figures: context?.figures ?? null,
          choicePictures: context?.choicePictures ?? null,
          photos: work.photos,
        }),
      );
    } catch (err) {
      await refundDailyQuota({ scope: 'tutor-topic', userId: req.user!.id, dayKey });
      tutorError(res, err);
    }
  }),
);
