import type { AnswerMethod, BinColor, Prisma } from '@cwy/db';
import { prisma } from '@cwy/db';
import { scaledMarks, type AttemptJourney } from '@cwy/config/contracts';
import {
  MAX_ATTEMPTS,
  assignBin,
  decisionForBin,
  opensScaffold,
  type BinDecision,
} from './binAssignment';
import { openRung, servedQuestionIdFor, type OpenedRung } from './ladderRungs';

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
  /** The PAPER's question — the ladder, the result and the card are keyed on it. */
  questionId: string;
  attemptIndex: number;
  /**
   * The question this try SHOWED and this answer answers. Written once, on the
   * attempt's create. Defaults to `questionId` (try 1, or a SAME_QUESTION sitting).
   */
  servedQuestionId?: string;
  /** The sitting's journey (`StudentPaper.journey`). Defaults to SAME_QUESTION. */
  journey?: AttemptJourney;
  isCorrect: boolean;
  secondsTaken: number;
  answerMethod: AnswerMethod;
  submittedAnswer: string | null;
  /** "auto" (MCQ), "ai" (model grading), or "human". */
  gradedBy: string;
  allocatedSeconds: number;
  maxMarks: number;
  /**
   * The marks the AI awarded this try, out of `maxMarks` — a written answer.
   * When the try closes the ladder, the bucket's share of THEM is earned
   * (`scaledMarks`: 4 of 5 on a first try earns 4, on a second 2), not the
   * share of the maximum. Absent for an MCQ, whose marks are the bucket's.
   */
  partialMarks?: number | null;
  /** Hint generated from this subjective attempt, persisted for reload-safe support. */
  aiHint?: string | null;
  skipped?: boolean;
  /** Only a persisted teacher review may override the automatic ladder. */
  teacherBin?: BinColor;
  /**
   * The marks a teacher gave, earned exactly as given — the bucket records only
   * how the question was reached. Saved with `teacherBin`, which follows from
   * them (`binForTeacherMarks`); absent on a review decided as a bucket alone.
   */
  teacherMarks?: number | null;
  /** The teacher who gave `teacherMarks`, stamped on the result. */
  markedById?: string | null;
}

/** What the closing try earns: a teacher's marks, the AI's scaled, or the bucket's share. */
function earnedMarksFor(input: FinalizeAttemptInput, decision: BinDecision): number {
  const bin = decision.bin!;
  if (input.teacherMarks !== null && input.teacherMarks !== undefined) {
    return Math.min(Math.max(input.teacherMarks, 0), input.maxMarks);
  }
  if (input.partialMarks !== null && input.partialMarks !== undefined) {
    return scaledMarks(bin, input.maxMarks, input.partialMarks);
  }
  return decision.marks ?? 0;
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
  /**
   * The try this wrong answer opened, on a SIMILAR_QUESTIONS sitting: what it
   * will show. Null when the ladder closed, or on a SAME_QUESTION sitting
   * (whose next try is always the paper's question).
   */
  nextRung: OpenedRung | null;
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
  const journey = input.journey ?? 'SAME_QUESTION';
  const decision = input.teacherBin
    ? decisionForBin(
        input.teacherBin,
        input.maxMarks,
        input.teacherBin === 'PURPLE',
        opensScaffold(journey, input.attemptIndex, input.teacherBin),
      )
    : assignBin(
        {
          attemptIndex: input.attemptIndex,
          isCorrect: input.isCorrect,
          secondsTaken: input.secondsTaken,
          skipped: input.skipped,
          journey,
        },
        { allocatedSeconds: input.allocatedSeconds, maxMarks: input.maxMarks },
      );
  let nextRung: OpenedRung | null = null;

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
        servedQuestionId: input.servedQuestionId ?? input.questionId,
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
      // A wrong try opens the next one, in this same transaction: the help
      // for this try depends on whether the next asks this question again,
      // and an open ladder is never left without a question to show.
      if (journey === 'SIMILAR_QUESTIONS') {
        nextRung = await openRung(tx, {
          tenantId: input.tenantId,
          studentId: input.studentId,
          studentPaperId: input.studentPaperId,
          questionId: input.questionId,
          attemptIndex: input.attemptIndex + 1,
        });
      }
      return null;
    }

    const bin = decision.bin as BinColor;
    const earnedMarks = earnedMarksFor(input, decision);
    const teacherMarked = input.teacherMarks !== null && input.teacherMarks !== undefined;
    const marker = {
      markedById: teacherMarked ? (input.markedById ?? null) : null,
      markedAt: teacherMarked ? new Date() : null,
    };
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
        earnedMarks,
        attemptsUsed: input.attemptIndex,
        overTime: decision.overTime,
        scaffoldActive: decision.activateScaffold,
        ...marker,
      },
      update: {
        finalBin: bin,
        earnedMarks,
        attemptsUsed: input.attemptIndex,
        overTime: decision.overTime,
        scaffoldActive: decision.activateScaffold,
        ...marker,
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
    nextRung,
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
  const [sitting, attempts, results] = await Promise.all([
    prisma.studentPaper.findUnique({
      where: { id: input.studentPaperId },
      select: { journey: true },
    }),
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

  const journey = sitting?.journey ?? 'SAME_QUESTION';
  let count = 0;
  for (const [questionId, q] of toClose) {
    const question = byId.get(questionId);
    if (!question) continue;
    // The open try already has its question (a wrong try opens the next), so
    // the closing record says it was that question the student left.
    const servedQuestionId =
      (await servedQuestionIdFor({
        studentPaperId: input.studentPaperId,
        questionId,
        attemptIndex: q.last + 1,
        journey,
      })) ?? questionId;
    const { result } = await finalizeAttempt({
      tenantId: input.tenantId,
      studentPaperId: input.studentPaperId,
      studentId: input.studentId,
      questionId,
      attemptIndex: q.last + 1,
      servedQuestionId,
      journey,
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

/**
 * Will the next try ask the question this try showed? True while a
 * SAME_QUESTION ladder is open, or when no similar question was left to give;
 * false once the ladder closed or the next try shows a different question. The
 * help after this try may carry that question's worked solution only when
 * this is false (`revealedFields`).
 */
export function questionAskedAgain(
  outcome: Pick<FinalizeAttemptOutcome, 'finalized' | 'nextRung'>,
  servedQuestionId: string,
): boolean {
  if (outcome.finalized) return false;
  return outcome.nextRung === null || outcome.nextRung.servedQuestionId === servedQuestionId;
}
