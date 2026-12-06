import { createHash } from 'node:crypto';
import type {
  QuestionBankSource,
  QuestionBankSubjectNode,
  QuestionBankTreeDTO,
} from '@cwy/config/contracts';

export const QUESTION_BANK_PAPER_PREFIX = 'qbank_';

export interface BankNodeRow {
  id: string;
  name: string;
  order: number;
  conceptKey: string;
  topic: {
    id: string;
    name: string;
    order: number;
    unit: {
      id: string;
      name: string;
      order: number;
      subject: { id: string; name: string; order: number };
    };
  };
}

export interface BankQuestionRow {
  id: string;
  conceptKey: string;
  subtopicId: string;
  ownerTenantId: string | null;
  boardYears: number[];
  frequencyCount: number;
}

export interface BankPlacement {
  questionId: string;
  nodeId: string;
  fromTeacher: boolean;
}

export function placeBankQuestions(
  questions: readonly BankQuestionRow[],
  offeredByConcept: ReadonlyMap<string, string>,
): BankPlacement[] {
  const placed: BankPlacement[] = [];
  for (const q of questions) {
    const fromTeacher = q.ownerTenantId !== null;
    const nodeId = offeredByConcept.get(q.conceptKey) ?? (fromTeacher ? q.subtopicId : undefined);
    if (nodeId) placed.push({ questionId: q.id, nodeId, fromTeacher });
  }
  return placed;
}

const byOrder = <T extends { order: number; name: string }>(a: T, b: T) =>
  a.order - b.order || a.name.localeCompare(b.name);

export function buildBankTree(
  nodes: ReadonlyMap<string, BankNodeRow>,
  placements: readonly BankPlacement[],
): QuestionBankTreeDTO {
  const counts = new Map<string, { total: number; fromTeachers: number }>();
  for (const p of placements) {
    const c = counts.get(p.nodeId) ?? { total: 0, fromTeachers: 0 };
    c.total += 1;
    if (p.fromTeacher) c.fromTeachers += 1;
    counts.set(p.nodeId, c);
  }

  type Unit = BankNodeRow['topic']['unit'];
  const subjects = new Map<string, { row: Unit['subject']; units: Map<string, Unit> }>();
  const topics = new Map<string, { row: BankNodeRow['topic']; subs: BankNodeRow[] }>();
  for (const [nodeId] of counts) {
    const node = nodes.get(nodeId);
    if (!node) continue;
    const { topic } = node;
    const { unit } = topic;
    const subject = subjects.get(unit.subject.id) ?? { row: unit.subject, units: new Map() };
    subject.units.set(unit.id, unit);
    subjects.set(unit.subject.id, subject);
    const entry = topics.get(topic.id) ?? { row: topic, subs: [] };
    entry.subs.push(node);
    topics.set(topic.id, entry);
  }

  const tree: QuestionBankSubjectNode[] = [...subjects.values()]
    .sort((a, b) => byOrder(a.row, b.row))
    .map(({ row, units }) => {
      const unitNodes = [...units.values()].sort(byOrder).map((unit) => ({
        unitId: unit.id,
        name: unit.name,
        topics: [...topics.values()]
          .filter((t) => t.row.unit.id === unit.id)
          .sort((a, b) => byOrder(a.row, b.row))
          .map((t) => {
            const subtopics = [...t.subs].sort(byOrder).map((sub) => ({
              subtopicId: sub.id,
              name: sub.name,
              questionCount: counts.get(sub.id)!.total,
              fromTeachers: counts.get(sub.id)!.fromTeachers,
            }));
            return {
              topicId: t.row.id,
              name: t.row.name,
              questionCount: subtopics.reduce((sum, s) => sum + s.questionCount, 0),
              subtopics,
            };
          }),
      }));
      return {
        subjectId: row.id,
        name: row.name,
        questionCount: unitNodes
          .flatMap((u) => u.topics)
          .reduce((sum, t) => sum + t.questionCount, 0),
        units: unitNodes,
      };
    });
  return { subjects: tree };
}

export function bankSourceOf(
  question: Pick<BankQuestionRow, 'ownerTenantId' | 'boardYears'>,
  teacherPaperTitle: string | undefined,
): QuestionBankSource {
  if (question.ownerTenantId !== null && teacherPaperTitle) {
    return { kind: 'TEACHER', paperTitle: teacherPaperTitle };
  }
  if (question.boardYears.length) {
    return { kind: 'PAST_PAPER', years: [...question.boardYears].sort((a, b) => b - a) };
  }
  return { kind: 'CWY' };
}

const SOURCE_RANK: Record<QuestionBankSource['kind'], number> = {
  TEACHER: 0,
  PAST_PAPER: 1,
  CWY: 2,
};

export function bankListOrder<T extends { source: QuestionBankSource; frequencyCount: number }>(
  a: T,
  b: T,
): number {
  return (
    SOURCE_RANK[a.source.kind] - SOURCE_RANK[b.source.kind] || b.frequencyCount - a.frequencyCount
  );
}

export function bankPracticePaperId(tenantId: string, questionIds: readonly string[]): string {
  const digest = createHash('sha256')
    .update([...questionIds].sort().join(','))
    .digest('hex')
    .slice(0, 24);
  return `${QUESTION_BANK_PAPER_PREFIX}${tenantId}_${digest}`.toLowerCase();
}
