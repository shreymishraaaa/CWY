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
          // Null on a decision saved as a bucket alone, before marks were asked
          // for: that one earns the bucket's share, as it did when it was made.
          teacherMarks: attempt.teacherMarks,
          markedById: attempt.reviewedById,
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

/**
 * A teacher's marks in place of what a written question earned — the AI's, or
 * an earlier teacher's. Only the marks change: the bucket, the review card and
 * its schedule record how the question was reached, which a re-mark does not
 * alter, so nothing here re-runs the ladder (re-running `finalizeAttempt`
 * would reset the card's SM-2 schedule).
 *
 * Idempotent: it sets a value, so a retry or a double-click writes the same
 * row twice. The tenant is part of the lookup. Null when the question has no
 * result in this workspace — not graded yet, or waiting for a review.
 */
export async function setQuestionMarks(input: {
  tenantId: string;
  studentPaperId: string;
  questionId: string;
  marks: number;
  teacherId: string;
}) {
  const changed = await prisma.questionResult.updateMany({
    where: {
      studentPaperId: input.studentPaperId,
      questionId: input.questionId,
      studentPaper: { tenantId: input.tenantId },
    },
    data: { earnedMarks: input.marks, markedById: input.teacherId, markedAt: new Date() },
  });
  if (changed.count === 0) return null;
  return prisma.questionResult.findUniqueOrThrow({
    where: {
      studentPaperId_questionId: {
        studentPaperId: input.studentPaperId,
        questionId: input.questionId,
      },
    },
  });
}
