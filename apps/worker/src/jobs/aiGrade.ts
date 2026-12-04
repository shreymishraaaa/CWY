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

  const servedQuestionId = attempt?.servedQuestionId ?? questionId;
  const question =
    servedQuestionId === questionId
      ? paperQuestion
      : await prisma.question.findUnique({ where: { id: servedQuestionId } });
  if (!question) throw new Error(`Question ${servedQuestionId} not found for grade job`);
  const journey = session.journey;

  const attemptPages = attempt ? scanKeysOf(attempt) : [];
  const scanPages = attemptPages.length
    ? attemptPages
    : s3Keys?.length
      ? s3Keys
      : s3Key
        ? [s3Key]
        : [];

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
  }

  let answerText = submittedAnswer ?? '';
  let gradingImages: AiMedia[] | undefined;

  if (answerMethod === 'SCAN') {
    if (scanPages.length === 0) throw new Error('SCAN attempt has no s3Key');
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
        return flagForReview('image_too_large', 0, null, ['image_too_large']);
      }
    }
    if (pages.reduce((sum, page) => sum + page.data.byteLength, 0) > MAX_SCAN_BYTES) {
      return flagForReview('image_too_large', 0, null, ['image_too_large']);
    }
    gradingImages = pages;
    answerText =
      pages.length > 1
        ? `[The student answer is supplied in the ${pages.length} attached images.]`
        : '[The student answer is supplied in the attached image.]';
  }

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
    gradeMs: Date.now() - startedAt,
    answerMethod,
    imageBytes: gradingImages?.reduce((sum, page) => sum + page.data.byteLength, 0) ?? null,
    pages: gradingImages?.length ?? 0,
    figures: questionImages.length,
  });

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
    partialMarks: grade.partialMarks,
    aiHint: grade.isCorrect ? null : grade.hint,
  });
  const support = supportPayloadFor(
    question as unknown as Record<string, unknown>,
    outcome.decision.support,
    questionAskedAgain(outcome, servedQuestionId),
    grade.isCorrect ? null : grade.hint,
  );

  if (outcome.finalized && outcome.result) {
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

  await publishExamEvent({
    studentPaperId,
    event: 'question-graded',
    payload: {
      questionId,
      finalBin: null,
      isCorrect: false,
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
