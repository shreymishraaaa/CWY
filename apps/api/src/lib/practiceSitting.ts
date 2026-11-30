import { prisma } from '@cwy/db';
import { NEW_SITTING_JOURNEY } from '@cwy/core';

/**
 * A practice sitting: a REUSABLE practice Paper (deterministic id, upserted)
 * plus a fresh StudentPaper, answered on the exam ladder — so it runs the same
 * journey as an exam and counts to mastery the same way (`finalizeAttempt`
 * writes the result and the task card whatever the paper's mode).
 *
 * One definition for every practice entrance — by topic, and from the question
 * bank — so they cannot start sittings differently.
 *
 * Reusing the paper avoids unbounded Paper growth on every start; session
 * history lives in the StudentPaper rows. The upsert rewrites the question list
 * under every OPEN sitting on that paper, so `paperId` must name everything
 * that decides the list.
 */
export async function startPracticeSitting(args: {
  tenantId: string;
  studentId: string;
  paperId: string;
  title: string;
  subjectId: string;
  board: string;
  grade: string;
  questions: readonly { id: string; maxMarks: number; allocatedSeconds: number }[];
  /**
   * A paper built from one workspace's selection or its own questions belongs
   * to it. Left GLOBAL, any workspace could open it by id.
   */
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

  // Answered on the exam ladder, so it runs the same journey as an exam.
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
