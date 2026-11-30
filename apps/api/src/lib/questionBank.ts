import { offeredSubTopicWhere, prisma, type OfferingScope } from '@cwy/db';
import { ENABLED_QUESTION_TYPES } from '@cwy/config/contracts';
import {
  SIMILAR_QUESTION_TAG,
  placeBankQuestions,
  type BankNodeRow,
  type BankPlacement,
  type BankQuestionRow,
} from '@cwy/core';
import { teacherSetPaperWhere } from './access';

/**
 * One student's question bank — what Practice → Question bank lists and what
 * a bank practice sitting may be built from. Defined once, here, so the tree,
 * a sub-topic's list and the practice route cannot disagree about it:
 *
 *  - CWY's own questions (GLOBAL) on the student's board and grade, under a
 *    sub-topic their school offers: bank sets, past board papers, authored;
 *  - the school's own questions that are on a paper a teacher set for a class
 *    the student is in NOW (enrolled, not left, year not archived) and not
 *    withdrawn. Never a question of a paper set for another class, and never
 *    another school's.
 *
 * Similar questions are not the bank's: each is asked only at a try of the
 * question it stands in for, so listing it would hand out that try.
 */
export interface BankStudent {
  tenant: OfferingScope;
  studentId: string;
  membershipId: string;
  board: string;
  grade: string;
}

/** A teacher's paper set for the student's class, and whether they have sat it. */
export interface ClassPaper {
  id: string;
  title: string;
  questionIds: string[];
  sat: boolean;
}

export interface StudentBank {
  /** Every sub-topic a question is listed under, by id. */
  nodes: Map<string, BankNodeRow>;
  questions: Map<string, BankQuestionRow>;
  placements: BankPlacement[];
  classPapers: ClassPaper[];
}

const NODE_SELECT = {
  id: true,
  name: true,
  order: true,
  conceptKey: true,
  topic: {
    select: {
      id: true,
      name: true,
      order: true,
      unit: {
        select: {
          id: true,
          name: true,
          order: true,
          subject: { select: { id: true, name: true, order: true } },
        },
      },
    },
  },
} as const;

export async function loadStudentBank(s: BankStudent): Promise<StudentBank> {
  const [offered, papers] = await Promise.all([
    prisma.subTopic.findMany({
      // AND, not a spread: the offering filter carries its own `topic` key,
      // which would silently replace the cohort's.
      where: {
        AND: [
          { topic: { subject: { board: s.board, grade: s.grade } } },
          offeredSubTopicWhere(s.tenant),
        ],
      },
      select: NODE_SELECT,
    }),
    prisma.paper.findMany({
      where: {
        ...teacherSetPaperWhere,
        ownerTenantId: s.tenant.id,
        withdrawnAt: null,
        board: s.board,
        grade: s.grade,
        // The paper's audience is its class, and only while the student is in it.
        classroom: {
          tenantId: s.tenant.id,
          archivedAt: null,
          enrollments: { some: { membershipId: s.membershipId, leftAt: null } },
        },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        questionIds: true,
        studentPapers: {
          where: { tenantId: s.tenant.id, studentId: s.studentId, status: 'submitted' },
          select: { id: true },
          take: 1,
        },
      },
    }),
  ]);

  const classPapers: ClassPaper[] = papers.map((p) => ({
    id: p.id,
    title: p.title,
    questionIds: p.questionIds,
    sat: p.studentPapers.length > 0,
  }));
  const classQuestionIds = [...new Set(classPapers.flatMap((p) => p.questionIds))];
  const offeredByConcept = new Map(offered.map((n) => [n.conceptKey, n.id]));

  const rows = await prisma.question.findMany({
    where: {
      board: s.board,
      grade: s.grade,
      // What the exam ladder can ask.
      type: { in: [...ENABLED_QUESTION_TYPES] },
      NOT: { tags: { has: SIMILAR_QUESTION_TAG } },
      OR: [
        { visibility: 'GLOBAL', conceptKey: { in: [...offeredByConcept.keys()] } },
        ...(classQuestionIds.length
          ? [{ ownerTenantId: s.tenant.id, id: { in: classQuestionIds } }]
          : []),
      ],
    },
    select: {
      id: true,
      conceptKey: true,
      subtopicId: true,
      ownerTenantId: true,
      boardYears: true,
      frequencyCount: true,
    },
  });

  const placements = placeBankQuestions(rows, offeredByConcept);
  const nodes = new Map<string, BankNodeRow>(offered.map((n) => [n.id, n]));
  // A teacher's question filed under a node of the school's own (an upload's
  // chapter) is listed there, so that node joins the tree.
  const strays = [...new Set(placements.map((p) => p.nodeId))].filter((id) => !nodes.has(id));
  if (strays.length) {
    const extra = await prisma.subTopic.findMany({
      where: { id: { in: strays } },
      select: NODE_SELECT,
    });
    for (const n of extra) nodes.set(n.id, n);
  }

  return {
    nodes,
    questions: new Map(rows.map((q) => [q.id, q])),
    placements: placements.filter((p) => nodes.has(p.nodeId)),
    classPapers,
  };
}

/** The class paper a school question is on, for its label and its lock. */
export function classPaperOf(bank: StudentBank, questionId: string): ClassPaper | undefined {
  return bank.classPapers.find((p) => p.questionIds.includes(questionId));
}
