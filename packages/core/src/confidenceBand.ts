import type { BandLevel, BinColor, Board, Grade } from '@cwy/db';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';

/**
 * Confidence-band computation.
 *
 * MVP: bands are partitioned by board+grade — an ICSE Grade 10 Maths band is
 * entirely separate from any other (board, grade) combination. The pure
 * function below only sees one combination's results at a time.
 */

export const MIN_PAPERS_FOR_BAND = 3;

/** A QuestionResult reduced to what band computation needs. */
export interface BandInputResult {
  studentPaperId: string;
  finalBin: BinColor;
}

// Deterministic tie-break order when two bins share the top count.
const BIN_PRIORITY: BinColor[] = [
  'GREEN',
  'PURPLE',
  'BLUE',
  'ORANGE',
  'PINK',
];

const BIN_TO_BAND: Record<BinColor, BandLevel> = {
  GREEN: 'GREEN',
  PURPLE: 'GREEN',
  BLUE: 'BLUE',
  ORANGE: 'ORANGE_PINK',
  PINK: 'ORANGE_PINK',
};

export interface BandComputation {
  band: BandLevel | null;
  papersCount: number;
  dominantBin: BinColor | null;
}

/**
 * Pure: given all results for one (student, topic, board, grade), compute the
 * band. Returns band=null until the student has ≥ 3 distinct papers.
 */
export function computeBand(results: BandInputResult[]): BandComputation {
  const papers = new Set(results.map((r) => r.studentPaperId));
  const papersCount = papers.size;

  if (papersCount < MIN_PAPERS_FOR_BAND || results.length === 0) {
    return { band: null, papersCount, dominantBin: null };
  }

  const counts: Record<BinColor, number> = {
    GREEN: 0,
    PURPLE: 0,
    BLUE: 0,
    ORANGE: 0,
    PINK: 0,
  };
  for (const r of results) counts[r.finalBin] += 1;

  // Dominant bin = highest count; ties broken by BIN_PRIORITY order.
  let dominantBin: BinColor = BIN_PRIORITY[0];
  let max = -1;
  for (const bin of BIN_PRIORITY) {
    if (counts[bin] > max) {
      max = counts[bin];
      dominantBin = bin;
    }
  }

  return { band: BIN_TO_BAND[dominantBin], papersCount, dominantBin };
}

/**
 * Trigger integration: recompute and upsert all confidence bands for a student,
 * scoped to their board+grade. Call after each new QuestionResult batch.
 *
 * I/O orchestration around the pure `computeBand` above — covered by integration
 * tests rather than unit tests.
 */
/* istanbul ignore next */
export async function recomputeConfidenceBands(
  tenantId: string,
  studentId: string,
  board: Board,
  grade: Grade,
): Promise<number> {
  // Pull every result for this student within the board+grade, with topic id.
  // Scoped through StudentPaper.tenantId: a student active in two workspaces has
  // two separate bodies of work, and mixing them would compute a band from
  // papers the reader of that band never assigned.
  const results = await prisma.questionResult.findMany({
    where: {
      studentPaper: { studentId, tenantId },
      question: { board, grade },
    },
    select: {
      studentPaperId: true,
      finalBin: true,
      question: { select: { subtopic: { select: { topicId: true } } } },
    },
  });

  // Group by topicId.
  const byTopic = new Map<string, BandInputResult[]>();
  for (const r of results) {
    const topicId = r.question.subtopic.topicId;
    const list = byTopic.get(topicId) ?? [];
    list.push({ studentPaperId: r.studentPaperId, finalBin: r.finalBin });
    byTopic.set(topicId, list);
  }

  let upserts = 0;
  for (const [topicId, topicResults] of byTopic) {
    const { band, papersCount } = computeBand(topicResults);
    await prisma.confidenceBand.upsert({
      where: {
        tenantId_studentId_topicId_board_grade: { tenantId, studentId, topicId, board, grade },
      },
      create: {
        tenantId,
        studentId,
        topicId,
        board,
        grade,
        band,
        papersCount,
        computedAt: new Date(),
      },
      update: { band, papersCount, computedAt: new Date() },
    });
    upserts += 1;
  }

  logger.info('Confidence bands recomputed', { tenantId, studentId, board, grade, topics: upserts });
  return upserts;
}
