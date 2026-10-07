import type { BandLevel, BinColor, Board, Grade } from '@cwy/db';
import { academicYearOfTenant, prisma, topicsOfYearByConcept } from '@cwy/db';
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
      question: {
        select: { subtopic: { select: { topic: { select: { id: true, conceptKey: true } } } } },
      },
    },
  });

  // Group by the topic's CONCEPT, not its row: questions filed under last
  // year's copy of a chapter and this year's are one topic to the student. The
  // band is stored under the workspace's own year's topic id, which is the id
  // its pickers read it back by; a concept that year does not carry keeps the
  // question's own topic id.
  const byConcept = new Map<string, { topicId: string; results: BandInputResult[] }>();
  for (const r of results) {
    const topic = r.question.subtopic.topic;
    const entry = byConcept.get(topic.conceptKey) ?? { topicId: topic.id, results: [] };
    entry.results.push({ studentPaperId: r.studentPaperId, finalBin: r.finalBin });
    byConcept.set(topic.conceptKey, entry);
  }
  const year = byConcept.size > 0 ? await academicYearOfTenant(prisma, tenantId) : null;
  const ownYear = year
    ? await topicsOfYearByConcept(prisma, year.id, byConcept.keys())
    : new Map<string, { id: string }>();
  const byTopic = new Map<string, BandInputResult[]>();
  for (const [conceptKey, entry] of byConcept) {
    byTopic.set(ownYear.get(conceptKey)?.id ?? entry.topicId, entry.results);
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

/** A stored band, as a reader gets it. */
export interface ConfidenceBandRead {
  band: BandLevel | null;
  papersCount: number;
  computedAt: Date;
}

/**
 * A student's confidence bands in one workspace, keyed by the READER's topic
 * ids — `topics` is what the reader is showing (its own year's chapters).
 *
 * Matched by concept, because a band's `topicId` is whichever year's topic it
 * was last computed under: one stored before a school rolled over names last
 * year's chapter, and is still this year's band for the same chapter. Where two
 * years both hold one (computed before and after the rollover), the newer wins.
 */
export async function confidenceBandsFor(
  scope: { tenantId: string; studentId: string; board: Board; grade: Grade },
  topics: readonly { id: string; conceptKey: string }[],
): Promise<Map<string, ConfidenceBandRead>> {
  if (topics.length === 0) return new Map();
  const bands = await prisma.confidenceBand.findMany({
    where: {
      tenantId: scope.tenantId,
      studentId: scope.studentId,
      board: scope.board,
      grade: scope.grade,
    },
    select: { topicId: true, band: true, papersCount: true, computedAt: true },
  });
  if (bands.length === 0) return new Map();

  // ConfidenceBand.topicId has no relation, so its concept is one lookup.
  const conceptOf = new Map(
    (
      await prisma.topic.findMany({
        where: { id: { in: [...new Set(bands.map((b) => b.topicId))] } },
        select: { id: true, conceptKey: true },
      })
    ).map((t) => [t.id, t.conceptKey]),
  );
  const byConcept = new Map<string, ConfidenceBandRead>();
  for (const { topicId, ...band } of bands) {
    const conceptKey = conceptOf.get(topicId);
    if (!conceptKey) continue;
    const held = byConcept.get(conceptKey);
    if (!held || band.computedAt > held.computedAt) byConcept.set(conceptKey, band);
  }

  const out = new Map<string, ConfidenceBandRead>();
  for (const topic of topics) {
    const band = byConcept.get(topic.conceptKey);
    if (band) out.set(topic.id, band);
  }
  return out;
}
