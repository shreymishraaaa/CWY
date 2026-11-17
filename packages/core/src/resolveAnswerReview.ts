import { prisma } from '@cwy/db';
import { finalizeAttempt } from './finalizeAttempt';

/** Apply a teacher's saved decision once, including after the paper was submitted. */
export async function resolveAnswerReview(tenantId: string, attemptId: string) {
  return prisma.$transaction(async (tx) => {
    const attempt = await tx.attempt.findFirst({
      where: { id: attemptId, studentPaper: { tenantId } },
      include: {
        studentPaper: {
          select: {
            id: true,
            tenantId: true,
            studentId: true,
            paperId: true,
            journey: true,
            paper: { select: { board: true, grade: true } },
          },
        },
      },
    });
    if (!attempt) throw new Error('Review not found in this tenant');
    if (!attempt.teacherBin || !attempt.reviewReason) throw new Error('No teacher decision saved');

    // UPDATE locks this row. Concurrent consumers re-check reviewedAt after the
    // first commits, so only one can touch the result or the card's due date.
    const claimed = await tx.attempt.updateMany({
      where: { id: attemptId, reviewedAt: null, isCorrect: null },
      data: { reviewedAt: new Date() },
    });
    const key = { studentPaperId: attempt.studentPaperId, questionId: attempt.questionId };
    let result = await tx.questionResult.findUnique({ where: { studentPaperId_questionId: key } });
    if (claimed.count === 0) {
      if (!result) throw new Error('Completed review has no result');
    } else {
      if (result) throw new Error('Question already has a result');
      const question = await tx.question.findUniqueOrThrow({
        where: { id: attempt.questionId },
        select: { allocatedSeconds: true, maxMarks: true },
      });
      await finalizeAttempt(
        {
          tenantId,
          ...key,
          studentId: attempt.studentPaper.studentId,
          attemptIndex: attempt.attemptIndex,
          isCorrect: attempt.teacherBin !== 'PINK',
          secondsTaken: attempt.secondsTaken,
          answerMethod: attempt.answerMethod,
          submittedAnswer: attempt.submittedAnswer,
          gradedBy: 'human',
          // Decides only whether the scaffold opens with the bucket the teacher chose.
          journey: attempt.studentPaper.journey,
          allocatedSeconds: question.allocatedSeconds,
          maxMarks: question.maxMarks,
          teacherBin: attempt.teacherBin,
        },
        tx,
      );
      result = await tx.questionResult.findUniqueOrThrow({
        where: { studentPaperId_questionId: key },
      });
    }
    return { result, session: attempt.studentPaper };
  });
}
