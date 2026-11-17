import type { AttemptJourney } from '@cwy/config/contracts';
import { ENABLED_QUESTION_TYPES } from '@cwy/config/contracts';
import { Prisma, prisma, visibleTo, type PrismaClient } from '@cwy/db';

/**
 * Which question each try of the attempt ladder SHOWS.
 *
 * Try 1 is always the paper's own question. On a SIMILAR_QUESTIONS sitting,
 * tries 2 and 3 show a member of that question's `QuestionVariantGroup`,
 * chosen here when the try before is graded wrong and recorded in a
 * `LadderRung` — first write wins, so the choice never changes once made. When
 * no similar question is left to give, the rung records the paper's question
 * itself and the try asks it again, as the original ladder did.
 *
 * `questionId` throughout is the PAPER's question: it keys the ladder, the
 * result and the card, whatever a try showed.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** djb2 over a string — a stable, dependency-free tie-break. */
function stableHash(text: string): number {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return hash;
}

export interface RungKey {
  tenantId: string;
  studentId: string;
  studentPaperId: string;
  /** The paper's question. */
  questionId: string;
  /** The try being opened: 2 or 3. */
  attemptIndex: number;
}

/**
 * The similar question to show at this try, or null when none is left.
 *
 * Eligible: a member of the paper question's group, visible to this
 * workspace, of a type papers carry — and NOT a question of this paper (the
 * student would meet it twice) nor one this sitting has already shown.
 *
 * Preferred: one this student has never answered in this workspace, then the
 * one they met longest ago, so a re-sit or a later paper does not hand back a
 * question they remember. Ties break on a hash of the rung, so the same rung
 * of the same sitting always ranks the same way.
 */
export async function pickSimilarQuestion(db: Db, key: RungKey): Promise<string | null> {
  const [question, sitting] = await Promise.all([
    db.question.findUnique({
      where: { id: key.questionId },
      select: { variantGroupId: true },
    }),
    db.studentPaper.findUnique({
      where: { id: key.studentPaperId },
      select: {
        paper: { select: { questionIds: true } },
        rungs: { select: { servedQuestionId: true } },
      },
    }),
  ]);
  if (!question?.variantGroupId || !sitting) return null;

  const excluded = [
    ...sitting.paper.questionIds,
    ...sitting.rungs.map((rung) => rung.servedQuestionId),
  ];
  const pool = await db.question.findMany({
    where: {
      variantGroupId: question.variantGroupId,
      id: { notIn: excluded },
      type: { in: [...ENABLED_QUESTION_TYPES] },
      ...visibleTo(key.tenantId),
    },
    select: { id: true },
  });
  if (pool.length === 0) return null;

  const poolIds = pool.map((row) => row.id);
  const [answered, practised] = await Promise.all([
    db.attempt.findMany({
      where: {
        servedQuestionId: { in: poolIds },
        studentPaper: { tenantId: key.tenantId, studentId: key.studentId },
      },
      select: { servedQuestionId: true, createdAt: true },
    }),
    db.practiceResult.findMany({
      where: { tenantId: key.tenantId, studentId: key.studentId, questionId: { in: poolIds } },
      select: { questionId: true, createdAt: true },
    }),
  ]);
  const lastSeen = new Map<string, number>();
  const see = (id: string | null, at: Date) => {
    if (!id) return;
    lastSeen.set(id, Math.max(lastSeen.get(id) ?? 0, at.getTime()));
  };
  for (const row of answered) see(row.servedQuestionId, row.createdAt);
  for (const row of practised) see(row.questionId, row.createdAt);

  const seed = `${key.studentPaperId}:${key.questionId}:${key.attemptIndex}`;
  const ranked = [...poolIds].sort((a, b) => {
    const seenA = lastSeen.get(a) ?? -1;
    const seenB = lastSeen.get(b) ?? -1;
    if (seenA !== seenB) return seenA - seenB; // never seen (-1) first, then oldest
    return stableHash(`${seed}:${a}`) - stableHash(`${seed}:${b}`);
  });
  return ranked[0] ?? null;
}

export interface OpenedRung {
  servedQuestionId: string;
  /** False when no similar question was left and the paper's question is asked again. */
  similar: boolean;
}

/**
 * Open a try: choose what it shows and record it, first write wins. Safe to
 * call again — a retried grade, a re-delivered job or a second tab gets the
 * question chosen the first time.
 */
export async function openRung(db: Db, key: RungKey): Promise<OpenedRung> {
  const where = {
    studentPaperId_questionId_attemptIndex: {
      studentPaperId: key.studentPaperId,
      questionId: key.questionId,
      attemptIndex: key.attemptIndex,
    },
  };
  const existing = await db.ladderRung.findUnique({ where, select: { servedQuestionId: true } });
  if (existing) {
    return {
      servedQuestionId: existing.servedQuestionId,
      similar: existing.servedQuestionId !== key.questionId,
    };
  }

  const picked = (await pickSimilarQuestion(db, key)) ?? key.questionId;
  let servedQuestionId: string;
  try {
    const row = await db.ladderRung.upsert({
      where,
      create: {
        studentPaperId: key.studentPaperId,
        questionId: key.questionId,
        attemptIndex: key.attemptIndex,
        servedQuestionId: picked,
      },
      update: {},
      select: { servedQuestionId: true },
    });
    servedQuestionId = row.servedQuestionId;
  } catch (err) {
    // Two writers raced past the read above; the other one's choice stands.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') throw err;
    const row = await db.ladderRung.findUniqueOrThrow({
      where,
      select: { servedQuestionId: true },
    });
    servedQuestionId = row.servedQuestionId;
  }
  return { servedQuestionId, similar: servedQuestionId !== key.questionId };
}

/**
 * The question a try shows, or null when that try has not been opened.
 * Try 1, and every try of a SAME_QUESTION sitting, is the paper's question.
 */
export async function servedQuestionIdFor(
  args: {
    studentPaperId: string;
    questionId: string;
    attemptIndex: number;
    journey: AttemptJourney;
  },
  db: Db = prisma,
): Promise<string | null> {
  if (args.attemptIndex <= 1 || args.journey === 'SAME_QUESTION') return args.questionId;
  const rung = await db.ladderRung.findUnique({
    where: {
      studentPaperId_questionId_attemptIndex: {
        studentPaperId: args.studentPaperId,
        questionId: args.questionId,
        attemptIndex: args.attemptIndex,
      },
    },
    select: { servedQuestionId: true },
  });
  return rung?.servedQuestionId ?? null;
}

/**
 * The question each answered try of this paper question showed, by try. Read
 * from the attempts themselves — the record of what an answer answered.
 */
export async function servedQuestionsByTry(
  studentPaperId: string,
  questionId: string,
  db: Db = prisma,
): Promise<Map<number, string>> {
  const attempts = await db.attempt.findMany({
    where: { studentPaperId, questionId },
    select: { attemptIndex: true, servedQuestionId: true },
  });
  return new Map(
    attempts.map((attempt) => [attempt.attemptIndex, attempt.servedQuestionId ?? questionId]),
  );
}
