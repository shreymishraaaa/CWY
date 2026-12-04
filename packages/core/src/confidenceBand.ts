import type { BandLevel, BinColor, Board, Grade } from '@cwy/db';
import { academicYearOfTenant, prisma, topicsOfYearByConcept } from '@cwy/db';
import { logger } from '@cwy/config';

export const MIN_PAPERS_FOR_BAND = 3;

export interface BandInputResult {
  studentPaperId: string;
  finalBin: BinColor;
}

const BIN_PRIORITY: BinColor[] = ['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK'];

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

/* istanbul ignore next */
export async function recomputeConfidenceBands(
  tenantId: string,
  studentId: string,
  board: Board,
  grade: Grade,
): Promise<number> {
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

  logger.info('Confidence bands recomputed', {
    tenantId,
    studentId,
    board,
    grade,
    topics: upserts,
  });
  return upserts;
}

export interface ConfidenceBandRead {
  band: BandLevel | null;
  papersCount: number;
  computedAt: Date;
}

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
