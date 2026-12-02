import type { Job } from 'bullmq';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  MAX_IMAGE_BYTES,
  MAX_SCAN_BYTES,
  scanKeysOf,
  type AiGradeJobData,
  type AiGradeJobResult,
  type QuestionImageItem,
} from '@cwy/config/contracts';
import { gradeAnswer, mimeForKey, type AiMedia } from '@cwy/core/ai';
import {
  figureMediaFor,
  finalizeAttempt,
  questionAskedAgain,
  servedQuestionIdFor,
  supportAfterAttempt,
  supportPayloadFor,
} from '@cwy/core';
import { getObjectBytes, ObjectTooLargeError, publishExamEvent } from '@cwy/utilities';

/**
 * AI grading.
 *
 * The API enqueues at submit time and returns `{ pending, jobId }`; the client
 * either receives the verdict over SSE or polls `GET /jobs/:jobId`. This worker:
 *
 *   1. loads the question (with its answer key) and the pending attempt,
 *   2. attaches the question's own pictures, then every page of the scan when
 *      there is one, in order, and grades against the marking scheme,
 *   3. leaves the attempt pending for a human on an inconclusive result,
 *   4. otherwise runs the SAME ladder and persistence as the MCQ path.
 *
 * The return value is the job's `returnvalue` and is stored on the `Job` row, so
 * it mirrors the synchronous attempt-response shape — the client applies both the
 * same way.
 */
export async function processAiGrade(job: Job<AiGradeJobData>): Promise<AiGradeJobResult> {
  const {
    tenantId,
    studentPaperId,
    questionId,
    attemptIndex,
    submittedAnswer,
    answerMethod,
    s3Key,
    s3Keys,
  } = job.data;

  const [session, paperQuestion, attempt] = await Promise.all([
    prisma.studentPaper.findUnique({ where: { id: studentPaperId } }),
    prisma.question.findUnique({ where: { id: questionId } }),
    prisma.attempt.findUnique({
      where: {
        studentPaperId_questionId_attemptIndex: { studentPaperId, questionId, attemptIndex },
      },
    }),
  ]);
  if (!session) throw new Error(`StudentPaper ${studentPaperId} not found for grade job`);
  if (!paperQuestion) throw new Error(`Question ${questionId} not found for grade job`);

  // The answer is marked against the question this try SHOWED — a similar one
  // at tries 2 and 3 of a SIMILAR_QUESTIONS sitting. The bucket's marks and
  // clock come from the paper's question: the two match by construction
  // (`similarityMismatch`), but the paper's are the ones a report adds up.
  const servedQuestionId = attempt?.servedQuestionId ?? questionId;
  const question =
    servedQuestionId === questionId
      ? paperQuestion
      : await prisma.question.findUnique({ where: { id: servedQuestionId } });
  if (!question) throw new Error(`Question ${servedQuestionId} not found for grade job`);
  const journey = session.journey;

  // A scan's pages, in order — read from the attempt the API wrote before it
  // queued this job, so every page reaches the grader whichever API version
  // queued it. The job's own keys are the fallback; one from before pages
  // carries only the first.
  const attemptPages = attempt ? scanKeysOf(attempt) : [];
  const scanPages = attemptPages.length
    ? attemptPages
    : s3Keys?.length
      ? s3Keys
      : s3Key
        ? [s3Key]
        : [];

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

  if (!attempt) throw new Error('Pending attempt not found for grade job');
  // A review is a completed AI decision, not a failed job to grade again.
  if (attempt.reviewReason && attempt.isCorrect === null) {
    return {
      finalized: false,
      manualReview: true,
      attemptIndex,
      isCorrect: null,
      confidence: 0,
      scanConfidence: attempt.scanConfidence,
      reviewReason: attempt.reviewReason,
      errorFlags: [attempt.reviewReason],
    };
  }

  const flagForReview = async (
    reason: string,
    confidence: number,
    scanConfidence: number | null,
    errorFlags: string[],
    transcript: string | null = null,
  ): Promise<AiGradeJobResult> => {
    const flagged = await prisma.attempt.update({
      where: { id: attempt.id },
      data: {
        reviewReason: reason,
        scanConfidence,
        // What was read stays with a flagged answer: the teacher marks against
        // it, and the student is shown what could be read.
        scanTranscript: transcript || null,
        isCorrect: null,
        partialMarks: null,
        aiHint: null,
      },
    });
    await publishExamEvent({
      studentPaperId,
      event: 'answer-review',
      payload: {
        id: flagged.id,
        studentPaperId,
        questionId,
        attemptIndex,
        answerMethod: flagged.answerMethod,
        submittedAnswer: flagged.submittedAnswer,
        isCorrect: null,
        secondsTaken: flagged.secondsTaken,
        reviewReason: reason,
        scanConfidence,
      },
    });
    return {
      finalized: false,
      manualReview: true,
      attemptIndex,
      isCorrect: null,
      confidence,
      scanConfidence,
      reviewReason: reason,
      errorFlags,
    };
  };

  /**
   * Already graded? A job re-delivered after a crash, or a duplicate enqueue.
   *
   * Return the STORED verdict rather than grading again. This is load-bearing
   * twice over: it avoids paying for a second model call, and it avoids re-running
   * `finalizeAttempt`, which would reset the task card's SM-2 schedule and quietly
   * corrupt the student's review queue.
   */
  if (attempt.isCorrect !== null) {
    logger.info('ai-grade: attempt already graded, replaying', {
      jobId: job.id,
      studentPaperId,
      questionId,
      attemptIndex,
    });

    const stored = await prisma.questionResult.findUnique({
      where: { studentPaperId_questionId: { studentPaperId, questionId } },
    });
    const help = supportAfterAttempt(journey, attemptIndex, attempt.isCorrect);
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
        support:
          stored.attemptsUsed === attemptIndex
            ? supportPayloadFor(
                question as unknown as Record<string, unknown>,
                help,
                false,
                attempt.aiHint,
              )
            : null,
      };
    }
    if (attempt.isCorrect === false) {
      // Wrong, ladder still open — mirror the normal wrong-attempt shape.
      const next = await servedQuestionIdFor({
        studentPaperId,
        questionId,
        attemptIndex: attemptIndex + 1,
        journey,
      });
      return {
        finalized: false,
        manualReview: false,
        attemptIndex,
        isCorrect: false,
        nextState: attemptIndex === 1 ? 'unlock_attempt_2' : 'unlock_attempt_3',
        nextAttemptIndex: attemptIndex + 1,
        support: supportPayloadFor(
          question as unknown as Record<string, unknown>,
          help,
          next === null || next === servedQuestionId,
          attempt.aiHint,
        ),
      };
    }
    // `isCorrect === true` with no QuestionResult should be impossible — both are
    // written in one transaction — so fall through and re-grade defensively.
  }

  // ── Resolve the answer text ──
  //
  // A scan goes to the multimodal grader through OpenRouter. There is deliberately no
  // OCR/transcription hop: the vision model evaluates the handwriting, diagrams
  // and mathematical layout together with the marking scheme.
  let answerText = submittedAnswer ?? '';
  let gradingImages: AiMedia[] | undefined;

  if (answerMethod === 'SCAN') {
    if (scanPages.length === 0) throw new Error('SCAN attempt has no s3Key');
    // Every page, in order, read together as one answer.
    const pages: AiMedia[] = [];
    for (const key of scanPages) {
      const mimeType = mimeForKey(key);
      if (!mimeType) {
        return flagForReview('unsupported_image_type', 0, null, ['unsupported_image_type']);
      }
      try {
        pages.push({ data: await getObjectBytes(key, MAX_IMAGE_BYTES), mimeType });
      } catch (err) {
        if (!(err instanceof ObjectTooLargeError)) throw err;
        // A person can still look at it; a retry would only fetch it again.
        return flagForReview('image_too_large', 0, null, ['image_too_large']);
      }
    }
    // One request carries every page; past this the model call would be refused.
    if (pages.reduce((sum, page) => sum + page.data.byteLength, 0) > MAX_SCAN_BYTES) {
      return flagForReview('image_too_large', 0, null, ['image_too_large']);
    }
    gradingImages = pages;
    answerText =
      pages.length > 1
        ? `[The student answer is supplied in the ${pages.length} attached images.]`
        : '[The student answer is supplied in the attached image.]';
  }

  // The question's own pictures — of the question this try showed, as the
  // student was shown them — go ahead of the answer, so an answer about a
  // figure is marked by a model that can see it. Within what one request can
  // carry after the answer's pages; a picture that cannot be read is left out
  // (`figureMediaFor` never throws), and the answer is marked without it.
  const questionImages: AiMedia[] = [];
  if (question.images.length > 0) {
    const { figures = [] } = await figureMediaFor({
      images: question.images as unknown as QuestionImageItem[],
      figures: [],
      options: [],
    });
    let room =
      MAX_SCAN_BYTES - (gradingImages ?? []).reduce((sum, page) => sum + page.data.byteLength, 0);
    for (const figure of figures) {
      if (figure.data.byteLength > room) break;
      room -= figure.data.byteLength;
      questionImages.push(figure);
    }
  }

  const startedAt = Date.now();
  const grade = await gradeAnswer({
    // Marked against the question this try showed, out of the paper question's
    // maximum — the two maxima match by construction, and the paper's is the
    // one a report adds up.
    questionText: question.prompt ?? '',
    maxMarks: paperQuestion.maxMarks,
    answerText,
    markingScheme: question.markingScheme ?? '',
    commonErrors: (question.commonErrors as never[]) ?? [],
    idealAnswer: question.correctAnswer ?? '',
    board: question.board,
    grade: question.grade,
    attemptIndex,
    images: gradingImages,
    questionImages,
  });

  logger.info('ai-grade graded', {
    jobId: job.id,
    studentPaperId,
    questionId,
    attemptIndex,
    isCorrect: grade.isCorrect,
    manualReview: grade.manualReview,
    confidence: grade.confidence,
    scanConfidence: grade.scanConfidence,
    // The spinner the student watches is almost entirely this number. Without it
    // the Job row shows total elapsed and no way to tell a slow model call from a
    // slow S3 fetch, a retry, or queue wait.
    gradeMs: Date.now() - startedAt,
    answerMethod,
    imageBytes: gradingImages?.reduce((sum, page) => sum + page.data.byteLength, 0) ?? null,
    pages: gradingImages?.length ?? 0,
    figures: questionImages.length,
  });

  // Inconclusive — a guardrail trip, an unsupported language, or the model
  // abstaining. The attempt stays pending (`isCorrect` null) for a human.
  if (grade.manualReview || grade.isCorrect === null) {
    return flagForReview(
      grade.errorFlags.includes('low_scan_confidence') ? 'low_scan_confidence' : 'ai_review',
      grade.confidence,
      grade.scanConfidence,
      grade.errorFlags,
      answerMethod === 'SCAN' ? grade.transcript : null,
    );
  }

  await prisma.attempt.update({
    where: { id: attempt.id },
    data: {
      scanConfidence: answerMethod === 'SCAN' ? grade.scanConfidence : null,
      scanTranscript: answerMethod === 'SCAN' ? grade.transcript || null : null,
    },
  });

  // `secondsTaken` was captured on the pending attempt at submit time. It only
  // affects the GREEN/PURPLE boundary on a first-attempt-correct.
  const secondsTaken = attempt.secondsTaken;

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
    servedQuestionId,
    journey,
    allocatedSeconds: paperQuestion.allocatedSeconds,
    maxMarks: paperQuestion.maxMarks,
    // The AI's marks out of the maximum: a closing try earns the bucket's share
    // of them (`scaledMarks`).
    partialMarks: grade.partialMarks,
    aiHint: grade.isCorrect ? null : grade.hint,
  });
  // The help after this try, from the question it showed. A right answer has
  // no graded hint, so the stored tip stands in for it.
  const support = supportPayloadFor(
    question as unknown as Record<string, unknown>,
    outcome.decision.support,
    questionAskedAgain(outcome, servedQuestionId),
    grade.isCorrect ? null : grade.hint,
  );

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
        support,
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
      support,
    };
  }

  // Wrong, ladder still open: the help above goes with the next try.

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
