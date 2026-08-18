import type { AnswerMethod, BinColor } from '@cwy/db';
import { prisma } from '@cwy/db';
import { assignBin, type BinDecision } from './binAssignment';

/**
 * Single source of truth for committing a graded attempt to the database.
 *
 * Both the synchronous MCQ path (`apps/api`) and the asynchronous AI grading
 * worker (`apps/worker`) call this once `isCorrect` is known, so
 * the ladder → bin → marks → TaskCard logic is identical no matter how the
 * answer was graded. Pure bin logic lives in binAssignment.ts; this layer only
 * does the persistence.
 */
export interface FinalizeAttemptInput {
  /**
   * The workspace this sitting belongs to.
   *
   * Load-bearing for the TaskCard upsert below. A student studying the same
   * question in two workspaces has two independent SM-2 schedules, and without
   * the tenant in the key, finalizing here would find the OTHER workspace's card
   * and reset a review schedule that was earned elsewhere — silently, and in a
   * way no error would ever report.
   */
  tenantId: string;
  studentPaperId: string;
  studentId: string;
  questionId: string;
  attemptIndex: number;
  isCorrect: boolean;
  secondsTaken: number;
  answerMethod: AnswerMethod;
  submittedAnswer: string | null;
  /** "auto" (MCQ), "ai" (model grading), or "human". */
  gradedBy: string;
  allocatedSeconds: number;
  maxMarks: number;
  /** Partial marks from the grader (informational; bin marks come from the ladder). */
  partialMarks?: number | null;
  /** Hint generated from this subjective attempt, persisted for reload-safe support. */
  aiHint?: string | null;
  skipped?: boolean;
}

export interface FinalizedResult {
  finalBin: BinColor;
  earnedMarks: number;
  attemptsUsed: number;
  overTime: boolean;
  scaffoldActive: boolean;
}

export interface FinalizeAttemptOutcome {
  /** The ladder decision (bin, marks, next state, unlocked support, …). */
  decision: BinDecision;
  /** True when this attempt closed the ladder for the question. */
  finalized: boolean;
  /** The persisted QuestionResult summary, or null when the ladder is still open. */
  result: FinalizedResult | null;
}

/**
 * Run the attempt ladder for one graded attempt and persist atomically:
 *   - always upsert the Attempt row with its known correctness,
 *   - on a finalized ladder, upsert the QuestionResult and the SM-2 TaskCard.
 * Returns the decision plus a finalized summary (or null if still open).
 */
export async function finalizeAttempt(input: FinalizeAttemptInput): Promise<FinalizeAttemptOutcome> {
  const decision = assignBin(
    {
      attemptIndex: input.attemptIndex,
      isCorrect: input.isCorrect,
      secondsTaken: input.secondsTaken,
      skipped: input.skipped,
    },
    { allocatedSeconds: input.allocatedSeconds, maxMarks: input.maxMarks },
  );

  const upsertWhere = {
    studentPaperId_questionId_attemptIndex: {
      studentPaperId: input.studentPaperId,
      questionId: input.questionId,
      attemptIndex: input.attemptIndex,
    },
  } as const;

  const persisted = await prisma.$transaction(async (tx) => {
    // The attempt row is upserted on every grade. For an AI attempt the pending
    // row already exists (created at submit time); update only the listed fields
    // so values like s3Key are preserved.
    await tx.attempt.upsert({
      where: upsertWhere,
      create: {
        studentPaperId: input.studentPaperId,
        questionId: input.questionId,
        attemptIndex: input.attemptIndex,
        submittedAnswer: input.submittedAnswer,
        answerMethod: input.answerMethod,
        isCorrect: input.isCorrect,
        secondsTaken: input.secondsTaken,
        gradedBy: input.gradedBy,
        partialMarks: input.partialMarks ?? null,
        aiHint: input.aiHint ?? null,
      },
      update: {
        isCorrect: input.isCorrect,
        gradedBy: input.gradedBy,
        partialMarks: input.partialMarks ?? null,
        aiHint: input.aiHint ?? null,
      },
    });

    if (decision.nextState !== 'finalized') {
      return null;
    }

    const bin = decision.bin as BinColor;
    const qr = await tx.questionResult.upsert({
      where: { studentPaperId_questionId: { studentPaperId: input.studentPaperId, questionId: input.questionId } },
      create: {
        studentPaperId: input.studentPaperId,
        questionId: input.questionId,
        finalBin: bin,
        earnedMarks: decision.marks ?? 0,
        attemptsUsed: input.attemptIndex,
        overTime: decision.overTime,
        scaffoldActive: decision.activateScaffold,
      },
      update: {
        finalBin: bin,
        earnedMarks: decision.marks ?? 0,
        attemptsUsed: input.attemptIndex,
        overTime: decision.overTime,
        scaffoldActive: decision.activateScaffold,
      },
    });

    const dueDate = new Date(Date.now() + (decision.dueOffsetMs ?? 0));
    await tx.taskCard.upsert({
      where: {
        tenantId_studentId_questionId: {
          tenantId: input.tenantId,
          studentId: input.studentId,
          questionId: input.questionId,
        },
      },
      create: {
        tenantId: input.tenantId,
        studentId: input.studentId,
        questionId: input.questionId,
        currentBin: bin,
        dueDate,
      },
      update: { currentBin: bin, dueDate },
    });

    return qr;
  });

  return {
    decision,
    finalized: Boolean(persisted),
    result: persisted
      ? {
          finalBin: persisted.finalBin,
          earnedMarks: persisted.earnedMarks,
          attemptsUsed: persisted.attemptsUsed,
          overTime: persisted.overTime,
          scaffoldActive: persisted.scaffoldActive,
        }
      : null,
  };
}
