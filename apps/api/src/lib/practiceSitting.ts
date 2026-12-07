import { prisma } from '@cwy/db';
import { NEW_SITTING_JOURNEY } from '@cwy/core';

export async function startPracticeSitting(args: {
  tenantId: string;
  studentId: string;
  paperId: string;
  title: string;
  subjectId: string;
  board: string;
  grade: string;
  questions: readonly { id: string; maxMarks: number; allocatedSeconds: number }[];
  ownedByTenant: boolean;
  createdBy: string;
}) {
  const questionIds = args.questions.map((q) => q.id);
  const totalMarks = args.questions.reduce((a, q) => a + q.maxMarks, 0);
  const totalSeconds = args.questions.reduce((a, q) => a + q.allocatedSeconds, 0);

  const paper = await prisma.paper.upsert({
    where: { id: args.paperId },
    update: { questionIds, totalMarks, totalSeconds, title: args.title },
    create: {
      id: args.paperId,
      title: args.title,
      subjectId: args.subjectId,
      board: args.board,
      grade: args.grade,
      questionIds,
      totalMarks,
      totalSeconds,
      mode: 'PRACTICE' as const,
      timerMode: 'ADVISORY' as const,
      ...(args.ownedByTenant
        ? { visibility: 'TENANT' as const, ownerTenantId: args.tenantId }
        : {}),
      createdBy: args.createdBy,
    },
  });

  const session = await prisma.studentPaper.create({
    data: {
      tenantId: args.tenantId,
      studentId: args.studentId,
      paperId: paper.id,
      journey: NEW_SITTING_JOURNEY,
    },
  });

  return { paper, session };
}
