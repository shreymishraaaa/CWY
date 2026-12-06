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

export interface FinalizeAttemptInput {
  tenantId: string;
  studentPaperId: string;
  studentId: string;
  questionId: string;
  attemptIndex: number;
  servedQuestionId?: string;
  journey?: AttemptJourney;
  isCorrect: boolean;
  secondsTaken: number;
  answerMethod: AnswerMethod;
  submittedAnswer: string | null;
  gradedBy: string;
  allocatedSeconds: number;
  maxMarks: number;
  partialMarks?: number | null;
  aiHint?: string | null;
  skipped?: boolean;
  teacherBin?: BinColor;
  teacherMarks?: number | null;
  markedById?: string | null;
}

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
  decision: BinDecision;
  finalized: boolean;
  result: FinalizedResult | null;
  nextRung: OpenedRung | null;
}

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

export function questionAskedAgain(
  outcome: Pick<FinalizeAttemptOutcome, 'finalized' | 'nextRung'>,
  servedQuestionId: string,
): boolean {
  if (outcome.finalized) return false;
  return outcome.nextRung === null || outcome.nextRung.servedQuestionId === servedQuestionId;
}
