/**
 * The student's question bank — the pure half: where each question is filed,
 * the tree the student browses, where a question came from, the order a
 * sub-topic lists in, and the practice paper a selection is sat on. The API
 * (`apps/api/src/lib/questionBank.ts`) loads the rows; nothing here reads the
 * database, so the rules are tested without one.
 */
import { createHash } from 'node:crypto';
import type {
  QuestionBankSource,
  QuestionBankSubjectNode,
  QuestionBankTreeDTO,
} from '@cwy/config/contracts';

/**
 * Paper ids a bank practice sitting is sat on. Not `practice_`: the topic
 * common errors are built from Practice by topic alone, by that prefix.
 */
export const QUESTION_BANK_PAPER_PREFIX = 'qbank_';

/** One sub-topic of the student's tree, with the path above it. */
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

/** What placing and labelling a question reads of it. */
export interface BankQuestionRow {
  id: string;
  conceptKey: string;
  subtopicId: string;
  /** Null for CWY's own; the school's id for a question of a teacher's paper. */
  ownerTenantId: string | null;
  boardYears: number[];
  frequencyCount: number;
}

export interface BankPlacement {
  questionId: string;
  /** The sub-topic of the student's own tree it is listed under. */
  nodeId: string;
  fromTeacher: boolean;
}

/**
 * Where each question is listed. CWY's questions are filed by concept, so a
 * question written against any year's tree lists under the student's year's
 * sub-topic for it. A teacher's question lists there too when its concept is
 * one the school offers, and otherwise under the sub-topic it was published
 * into — a node of the school's own, such as an upload's own chapter.
 */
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

/** Subject · unit · topic · sub-topic, holding only branches with a question. */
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

/** Where a question came from: a teacher's paper, a past board paper, or CWY's bank. */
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

/**
 * The order a sub-topic lists in: the class's own teachers' questions first,
 * then past board papers, then CWY's bank — each most-asked first.
 */
export function bankListOrder<T extends { source: QuestionBankSource; frequencyCount: number }>(
  a: T,
  b: T,
): number {
  return (
    SOURCE_RANK[a.source.kind] - SOURCE_RANK[b.source.kind] || b.frequencyCount - a.frequencyCount
  );
}

/**
 * The practice paper a selection is sat on. Named by the workspace and the
 * exact questions, so the same selection reuses its paper, and the upsert
 * that rewrites an open sitting's list only ever rewrites it to itself.
 */
export function bankPracticePaperId(tenantId: string, questionIds: readonly string[]): string {
  const digest = createHash('sha256')
    .update([...questionIds].sort().join(','))
    .digest('hex')
    .slice(0, 24);
  return `${QUESTION_BANK_PAPER_PREFIX}${tenantId}_${digest}`.toLowerCase();
}
