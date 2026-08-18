import type { BinColor } from '@cwy/db';
import { PeerStatus } from '@cwy/db';
import { prisma } from '@cwy/db';
import { resolveStudentNames } from './students';
import { logger } from '@cwy/config';

/**
 * Peer pairing engine.
 *
 * For each question: if > 50% of students are struggling (PINK+ORANGE) the
 * question is flagged for reteach and skipped. Otherwise needy students
 * (PINK/ORANGE) are greedily paired 1:1 with helpers (GREEN/PURPLE); leftover
 * needy are folded into existing groups, never exceeding 4 members
 * (1 helper + max 3 learners).
 */

export const RETEACH_THRESHOLD = 0.5;
export const MAX_GROUP_SIZE = 4;
const MAX_LEARNERS = MAX_GROUP_SIZE - 1; // 3

export interface PeerGroup {
  teachStudentId: string;
  helpStudentIds: string[];
}

export interface BuildResult {
  groups: PeerGroup[];
  unpairedNeedy: string[];
}

/** Pure: build peer groups from needy + helper id pools. */
export function buildGroups(needy: string[], helpers: string[]): BuildResult {
  const needyQ = [...needy];
  const helperQ = [...helpers];
  const groups: PeerGroup[] = [];

  // Greedy 1:1.
  while (needyQ.length > 0 && helperQ.length > 0) {
    const teach = helperQ.shift()!;
    const help = needyQ.shift()!;
    groups.push({ teachStudentId: teach, helpStudentIds: [help] });
  }

  // Distribute leftover needy into existing groups (round-robin), capping size.
  if (groups.length > 0) {
    let i = 0;
    while (needyQ.length > 0) {
      const g = groups[i % groups.length];
      if (g.helpStudentIds.length < MAX_LEARNERS) {
        g.helpStudentIds.push(needyQ.shift()!);
      }
      i += 1;
      // All groups full → stop.
      if (groups.every((grp) => grp.helpStudentIds.length >= MAX_LEARNERS)) break;
    }
  }

  return { groups, unpairedNeedy: needyQ };
}

export interface QuestionPairing {
  questionId: string;
  subtopicName: string;
  reteach: boolean;
  groups: { id?: string; teach: { id: string; name: string }; help: { id: string; name: string }[] }[];
  unpairedNeedy: { id: string; name: string }[];
}

/* istanbul ignore next -- DB orchestration; pure logic is buildGroups (tested) */
export async function generatePeerPairs(
  tenantId: string,
  paperId: string,
  createdBy: string,
): Promise<QuestionPairing[]> {
  const paper = await prisma.paper.findUnique({ where: { id: paperId } });
  if (!paper) throw new Error('Paper not found');

  const results = await prisma.questionResult.findMany({
    where: { studentPaperId: { in: await submittedPaperIds(tenantId, paperId) } },
    select: {
      questionId: true,
      finalBin: true,
      studentPaper: { select: { studentId: true } },
      question: { select: { subtopic: { select: { name: true } } } },
    },
  });

  // Group results by question.
  interface QAgg {
    subtopicName: string;
    byBin: Record<BinColor, string[]>;
  }
  const byQuestion = new Map<string, QAgg>();
  for (const r of results) {
    const agg =
      byQuestion.get(r.questionId) ??
      ({ subtopicName: r.question.subtopic.name, byBin: { GREEN: [], PURPLE: [], BLUE: [], ORANGE: [], PINK: [] } } as QAgg);
    agg.byBin[r.finalBin].push(r.studentPaper.studentId);
    byQuestion.set(r.questionId, agg);
  }

  const allStudentIds = new Set<string>();
  const out: { questionId: string; agg: QAgg; reteach: boolean; built: BuildResult }[] = [];

  for (const questionId of paper.questionIds) {
    const agg = byQuestion.get(questionId);
    if (!agg) continue;
    const needy = [...agg.byBin.PINK, ...agg.byBin.ORANGE];
    const helpers = [...agg.byBin.GREEN, ...agg.byBin.PURPLE];
    const total = needy.length + helpers.length + agg.byBin.BLUE.length;
    const reteach = total > 0 && (agg.byBin.PINK.length + agg.byBin.ORANGE.length) / total > RETEACH_THRESHOLD;

    const built = reteach ? { groups: [], unpairedNeedy: needy } : buildGroups(needy, helpers);
    [...needy, ...helpers].forEach((id) => allStudentIds.add(id));
    out.push({ questionId, agg, reteach, built });
  }

  // Replace prior SUGGESTED pairs (keep ACTIVE/DONE) and persist the new set in
  // ONE transaction: concurrent generates or a retry after a crash always leave
  // exactly one suggested set — never an interleaved duplicate.
  const rows = out.flatMap((o) =>
    o.reteach
      ? []
      : o.built.groups.map((g) => ({
          tenantId,
          paperId,
          questionId: o.questionId,
          board: paper.board,
          grade: paper.grade,
          teachStudentId: g.teachStudentId,
          helpStudentIds: g.helpStudentIds,
          status: PeerStatus.SUGGESTED,
          createdBy,
        })),
  );
  await prisma.$transaction(async (tx) => {
    // Scoped to this tenant: the delete-then-recreate would otherwise wipe
    // another school's suggested pairs for the same global paper.
    await tx.peerPair.deleteMany({ where: { tenantId, paperId, status: PeerStatus.SUGGESTED } });
    if (rows.length > 0) await tx.peerPair.createMany({ data: rows });
  });

  const names = await resolveStudentNames([...allStudentIds]);
  const nm = (id: string) => ({ id, name: names.get(id) ?? id });

  logger.info('Peer pairs generated', { tenantId, paperId, questions: out.length });

  return out.map((o) => ({
    questionId: o.questionId,
    subtopicName: o.agg.subtopicName,
    reteach: o.reteach,
    groups: o.built.groups.map((g) => ({ teach: nm(g.teachStudentId), help: g.helpStudentIds.map(nm) })),
    unpairedNeedy: o.built.unpairedNeedy.map(nm),
  }));
}

/* istanbul ignore next */
async function submittedPaperIds(tenantId: string, paperId: string): Promise<string[]> {
  const sps = await prisma.studentPaper.findMany({
    where: { paperId, tenantId },
    select: { id: true },
  });
  return sps.map((s) => s.id);
}
