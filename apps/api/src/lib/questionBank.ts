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

export interface BankStudent {
  tenant: OfferingScope;
  studentId: string;
  membershipId: string;
  board: string;
  grade: string;
}

export interface ClassPaper {
  id: string;
  title: string;
  questionIds: string[];
  sat: boolean;
}

export interface StudentBank {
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

export function classPaperOf(bank: StudentBank, questionId: string): ClassPaper | undefined {
  return bank.classPapers.find((p) => p.questionIds.includes(questionId));
}
