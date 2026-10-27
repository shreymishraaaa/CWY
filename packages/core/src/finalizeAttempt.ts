import type { AnswerMethod, BinColor, Prisma } from '@cwy/db';
import { prisma } from '@cwy/db';
import { MAX_ATTEMPTS, assignBin, decisionForBin, type BinDecision } from './binAssignment';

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
  /** Only a persisted teacher review may override the automatic ladder. */
  teacherBin?: BinColor;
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
export async function finalizeAttempt(
  input: FinalizeAttemptInput,
  tx?: Prisma.TransactionClient,
): Promise<FinalizeAttemptOutcome> {
  const decision = input.teacherBin
    ? decisionForBin(input.teacherBin, input.maxMarks)
    : assignBin(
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

  const persist = async (tx: Prisma.TransactionClient) => {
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
      where: {
        studentPaperId_questionId: {
          studentPaperId: input.studentPaperId,
          questionId: input.questionId,
        },
      },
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
  };
  const persisted = tx ? await persist(tx) : await prisma.$transaction(persist);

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

/**
 * Close every ladder a submitted sitting left open, as Pink.
 *
 * A question answered wrong with tries still left has attempts but no result,
 * and without a result it never becomes a task card — so a question the
 * student actually worked on and did not solve vanished from their review
 * queue. Submitting is the student saying they are done; each open ladder is
 * closed exactly as "Mark as unanswered" would close it, through the same
 * `finalizeAttempt`, so the bin, the marks and the card follow the one rule.
 *
 * Only questions the student ATTEMPTED: one never opened is not "attempted",
 * and stays off the card board. A pending attempt (a written answer still being
 * graded) is left to its grader.
 *
 * Idempotent: a re-run finds a result for every question it closed and skips
 * it, so a retried submit or a re-delivered job cannot touch a card twice.
 */
export async function closeOpenLadders(input: {
  tenantId: string;
  studentPaperId: string;
  studentId: string;
}): Promise<number> {
  const [attempts, results] = await Promise.all([
    prisma.attempt.findMany({
      where: { studentPaperId: input.studentPaperId },
      select: { questionId: true, attemptIndex: true, isCorrect: true },
    }),
    prisma.questionResult.findMany({
      where: { studentPaperId: input.studentPaperId },
      select: { questionId: true },
    }),
  ]);
  const closed = new Set(results.map((r) => r.questionId));

  const open = new Map<string, { last: number; pending: boolean }>();
  for (const a of attempts) {
    if (closed.has(a.questionId)) continue;
    const seen = open.get(a.questionId) ?? { last: 0, pending: false };
    open.set(a.questionId, {
      last: Math.max(seen.last, a.attemptIndex),
      pending: seen.pending || a.isCorrect === null,
    });
  }
  const toClose = [...open].filter(([, q]) => !q.pending && q.last < MAX_ATTEMPTS);
  if (toClose.length === 0) return 0;

  const questions = await prisma.question.findMany({
    where: { id: { in: toClose.map(([id]) => id) } },
    select: { id: true, allocatedSeconds: true, maxMarks: true },
  });
  const byId = new Map(questions.map((q) => [q.id, q]));

  let count = 0;
  for (const [questionId, q] of toClose) {
    const question = byId.get(questionId);
    if (!question) continue;
    const { result } = await finalizeAttempt({
      tenantId: input.tenantId,
      studentPaperId: input.studentPaperId,
      studentId: input.studentId,
      questionId,
      attemptIndex: q.last + 1,
      isCorrect: false,
      secondsTaken: 0,
      answerMethod: 'SKIPPED',
      submittedAnswer: null,
      gradedBy: 'auto',
      allocatedSeconds: question.allocatedSeconds,
      maxMarks: question.maxMarks,
      skipped: true,
    });
    if (result) count += 1;
  }
  return count;
}
