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

    const context = await loadTutorQuestion(req.tenant!.id, questionId);
    if (!context) return fail(res, 404, 'Question not found.');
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
