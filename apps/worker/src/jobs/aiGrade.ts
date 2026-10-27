import type { Job } from 'bullmq';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import { MAX_IMAGE_BYTES, type AiGradeJobData } from '@cwy/config/contracts';
import {
  gradeAnswer,
  mimeForKey,
  type GeminiImage,
} from '@cwy/core/ai';
import { finalizeAttempt, revealSupportContent, supportAfterWrongAttempt } from '@cwy/core';
import { getObjectBytes, ObjectTooLargeError, publishExamEvent } from '@cwy/utilities';

/**
 * AI grading.
 *
 * The API enqueues at submit time and returns `{ pending, jobId }`; the client
 * either receives the verdict over SSE or polls `GET /jobs/:jobId`. This worker:
 *
 *   1. loads the question (with its answer key) and the pending attempt,
 *   2. attaches the original scan directly when there is one, then grades,
 *   3. leaves the attempt pending for a human on an inconclusive result,
 *   4. otherwise runs the SAME ladder and persistence as the MCQ path.
 *
 * The return value is the job's `returnvalue` and is stored on the `Job` row, so
 * it mirrors the synchronous attempt-response shape — the client applies both the
 * same way.
 */
export type AiGradeResult =
  | {
      finalized: true;
      attemptIndex: number;
      isCorrect: boolean;
      finalBin: string;
      earnedMarks: number;
      attemptsUsed: number;
      overTime: boolean;
      scaffoldActive: boolean;
    }
  | {
      finalized: false;
      manualReview: true;
      attemptIndex: number;
      isCorrect: null;
      confidence: number;
      errorFlags: string[];
    }
  | {
      finalized: false;
      manualReview: false;
      attemptIndex: number;
      isCorrect: false;
      nextState: string;
      nextAttemptIndex: number;
      support: { tier: string; content: Record<string, unknown> } | null;
    };

function supportContent(
  question: Record<string, unknown>,
  tier: 'HINTS' | 'CONTENT',
  fields: readonly string[],
  aiHint?: string | null,
): Record<string, unknown> {
  if (aiHint) return tier === 'HINTS' ? { tipsText: aiHint } : { strongHintText: aiHint };
  return revealSupportContent(question, fields);
}

export async function processAiGrade(job: Job<AiGradeJobData>): Promise<AiGradeResult> {
  const { tenantId, studentPaperId, questionId, attemptIndex, submittedAnswer, answerMethod, s3Key } =
    job.data;

  const [session, question, attempt] = await Promise.all([
    prisma.studentPaper.findUnique({ where: { id: studentPaperId } }),
    prisma.question.findUnique({ where: { id: questionId } }),
    prisma.attempt.findUnique({
      where: {
        studentPaperId_questionId_attemptIndex: { studentPaperId, questionId, attemptIndex },
      },
    }),
  ]);
  if (!session) throw new Error(`StudentPaper ${studentPaperId} not found for grade job`);
  if (!question) throw new Error(`Question ${questionId} not found for grade job`);

  /**
   * The payload's tenant must match the root record's.
   *
   * Checked BEFORE the model call and before any write. A job payload is data
   * that has been sitting in Redis — a replay, a hand-crafted enqueue or a
   * producer bug could present a tenant that is not the session's, and grading
   * would then finalize an attempt and write a TaskCard into a workspace the
   * work does not belong to.
   *
   * Thrown rather than returned: a mismatch is never a legitimate state, so it
   * should be loud and land on the failed queue, not be recorded as a grading
   * outcome.
   */
  if (session.tenantId !== tenantId) {
    logger.error('ai-grade: tenant mismatch; refusing to process', {
      jobId: job.id,
      studentPaperId,
      payloadTenantId: tenantId,
      recordTenantId: session.tenantId,
    });
    throw new Error('Tenant mismatch between grade job payload and StudentPaper');
  }

  /**
   * Already graded? A job re-delivered after a crash, or a duplicate enqueue.
   *
   * Return the STORED verdict rather than grading again. This is load-bearing
   * twice over: it avoids paying for a second model call, and it avoids re-running
   * `finalizeAttempt`, which would reset the task card's SM-2 schedule and quietly
   * corrupt the student's review queue.
   */
  if (attempt && attempt.isCorrect !== null) {
    logger.info('ai-grade: attempt already graded, replaying', {
      jobId: job.id,
      studentPaperId,
      questionId,
      attemptIndex,
    });

    const stored = await prisma.questionResult.findUnique({
      where: { studentPaperId_questionId: { studentPaperId, questionId } },
    });
    if (stored) {
      return {
        finalized: true,
        attemptIndex,
        isCorrect: attempt.isCorrect,
        finalBin: stored.finalBin,
        earnedMarks: stored.earnedMarks,
        attemptsUsed: stored.attemptsUsed,
        overTime: stored.overTime,
        scaffoldActive: stored.scaffoldActive,
      };
    }
    if (attempt.isCorrect === false) {
      // Wrong, ladder still open — mirror the normal wrong-attempt shape.
      const unlocked = supportAfterWrongAttempt(attemptIndex);
      return {
        finalized: false,
        manualReview: false,
        attemptIndex,
        isCorrect: false,
        nextState: attemptIndex === 1 ? 'unlock_attempt_2' : 'unlock_attempt_3',
        nextAttemptIndex: attemptIndex + 1,
        support: unlocked
          ? {
              tier: unlocked.tier,
              content: supportContent(
                question as unknown as Record<string, unknown>,
                unlocked.tier,
                unlocked.fields,
                attempt.aiHint,
              ),
            }
          : null,
      };
    }
    // `isCorrect === true` with no QuestionResult should be impossible — both are
    // written in one transaction — so fall through and re-grade defensively.
  }

  // ── Resolve the answer text ──
  //
  // A scan goes directly to Gemini's multimodal grader. There is deliberately no
  // OCR/transcription hop: the vision model evaluates the handwriting, diagrams
  // and mathematical layout together with the marking scheme.
  let answerText = submittedAnswer ?? '';
  let gradingImages: GeminiImage[] | undefined;

  if (answerMethod === 'SCAN') {
    if (!s3Key) throw new Error('SCAN attempt has no s3Key');
    const mimeType = mimeForKey(s3Key);
    if (!mimeType) {
      return {
        finalized: false,
        manualReview: true,
        attemptIndex,
        isCorrect: null,
        confidence: 0,
        errorFlags: ['unsupported_image_type'],
      };
    }

    let data: Buffer;
    try {
      data = await getObjectBytes(s3Key, MAX_IMAGE_BYTES);
    } catch (err) {
      if (!(err instanceof ObjectTooLargeError)) throw err;
      // A person can still look at it; a retry would only fetch it again.
      return {
        finalized: false,
        manualReview: true,
        attemptIndex,
        isCorrect: null,
        confidence: 0,
        errorFlags: ['image_too_large'],
      };
    }
    gradingImages = [{ data, mimeType }];
    answerText = '[The student answer is supplied in the attached image.]';
  }

  const startedAt = Date.now();
  const grade = await gradeAnswer({
    answerText,
    markingScheme: question.markingScheme ?? '',
    commonErrors: (question.commonErrors as never[]) ?? [],
    idealAnswer: question.correctAnswer ?? '',
    board: question.board,
    grade: question.grade,
    attemptIndex,
    images: gradingImages,
  });

  logger.info('ai-grade graded', {
    jobId: job.id,
    studentPaperId,
    questionId,
    attemptIndex,
    isCorrect: grade.isCorrect,
    manualReview: grade.manualReview,
    confidence: grade.confidence,
    // The spinner the student watches is almost entirely this number. Without it
    // the Job row shows total elapsed and no way to tell a slow model call from a
    // slow S3 fetch, a retry, or queue wait.
    gradeMs: Date.now() - startedAt,
    answerMethod,
    imageBytes: gradingImages?.[0]?.data.byteLength ?? null,
  });

  // Inconclusive — a guardrail trip, an unsupported language, or the model
  // abstaining. The attempt stays pending (`isCorrect` null) for a human.
  if (grade.manualReview || grade.isCorrect === null) {
    return {
      finalized: false,
      manualReview: true,
      attemptIndex,
      isCorrect: null,
      confidence: grade.confidence,
      errorFlags: grade.errorFlags,
    };
  }

  // `secondsTaken` was captured on the pending attempt at submit time. It only
  // affects the GREEN/PURPLE boundary on a first-attempt-correct.
  const secondsTaken = attempt?.secondsTaken ?? question.allocatedSeconds;

  const outcome = await finalizeAttempt({
    tenantId: session.tenantId,
    studentPaperId,
    studentId: session.studentId,
    questionId,
    attemptIndex,
    isCorrect: grade.isCorrect,
    secondsTaken,
    answerMethod,
    submittedAnswer: submittedAnswer ?? null,
    gradedBy: 'ai',
    allocatedSeconds: question.allocatedSeconds,
    maxMarks: question.maxMarks,
    partialMarks: grade.partialMarks,
    aiHint: grade.isCorrect ? null : grade.hint,
  });

  if (outcome.finalized && outcome.result) {
    // Push the verdict to any live SSE listener. This is the fan-out the old
    // Socket.IO setup could not do from a worker process.
    await publishExamEvent({
      studentPaperId,
      event: 'question-graded',
      payload: {
        questionId,
        finalBin: outcome.result.finalBin,
        earnedMarks: outcome.result.earnedMarks,
        attemptsUsed: outcome.result.attemptsUsed,
        overTime: outcome.result.overTime,
        scaffoldActive: outcome.result.scaffoldActive,
      },
    });

    return {
      finalized: true,
      attemptIndex,
      isCorrect: grade.isCorrect,
      finalBin: outcome.result.finalBin,
      earnedMarks: outcome.result.earnedMarks,
      attemptsUsed: outcome.result.attemptsUsed,
      overTime: outcome.result.overTime,
      scaffoldActive: outcome.result.scaffoldActive,
    };
  }

  // Wrong, ladder still open — unlock the next support tier.
  const support = outcome.decision.support
    ? {
        tier: outcome.decision.support.tier,
        content: supportContent(
          question as unknown as Record<string, unknown>,
          outcome.decision.support.tier,
          outcome.decision.support.fields,
          grade.hint,
        ),
      }
    : null;

  await publishExamEvent({
    studentPaperId,
    event: 'question-graded',
    payload: {
      questionId,
      finalBin: null,
      isCorrect: false,
      // The client keys its local attempt record off this; without it the miss
      // cannot be recorded from the event alone.
      attemptIndex,
      nextState: outcome.decision.nextState,
      nextAttemptIndex: attemptIndex + 1,
      support,
    },
  });

  return {
    finalized: false,
    manualReview: false,
    attemptIndex,
    isCorrect: false,
    nextState: outcome.decision.nextState,
    nextAttemptIndex: attemptIndex + 1,
    support,
  };
}
