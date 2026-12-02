/**
 * What the AI Tutor is told about the question a chat is on — so it never has
 * to ask the student what the question was, or what they answered.
 *
 *   - THE QUESTION: its words, its choices, its marks and its figure — as the
 *     student was shown it, never its answer key.
 *   - A student's tries at it: what each try asked (a similar question at
 *     tries 2 and 3), what they answered (the choice, the typed reply, or
 *     what was read in their scan), right or not, the marks, and the hint they
 *     were shown after it.
 *
 * Loaded here, on the server, from rows the caller has already been allowed to
 * read; the browser sends ids, never content.
 */
import { prisma, visibleTo } from '@cwy/db';
import { storedQuestionImages, type AnswerMethod } from '@cwy/config/contracts';
import { figureMediaFor } from '@cwy/core';
import type { AiMedia, TutorQuestion, TutorTry } from '@cwy/core/ai';

export interface TutorQuestionContext {
  question: TutorQuestion;
  figures: AiMedia[];
}

/** THE QUESTION, if this workspace can see it, with its own pictures fetched for the model. */
export async function loadTutorQuestion(
  tenantId: string,
  questionId: string,
): Promise<TutorQuestionContext | null> {
  const row = await prisma.question.findFirst({
    // The select is the redaction: display text, marks and pictures only.
    where: { id: questionId, ...visibleTo(tenantId) },
    select: {
      prompt: true,
      options: true,
      maxMarks: true,
      images: true,
      subtopic: { select: { name: true, topic: { select: { name: true } } } },
    },
  });
  if (!row) return null;
  const own = storedQuestionImages(row.images).filter((image) => image.option == null);
  // Never throws: a figure that cannot be fetched is a chat without it.
  const { figures = [] } = own.length
    ? await figureMediaFor({ images: own, figures: [], options: [] })
    : {};
  return {
    question: {
      prompt: row.prompt,
      options: Array.isArray(row.options) ? row.options.map(String) : null,
      topicName: row.subtopic.topic.name,
      subtopicName: row.subtopic.name,
      maxMarks: row.maxMarks,
    },
    figures,
  };
}

interface AttemptRow {
  studentPaperId: string;
  attemptIndex: number;
  servedQuestionId: string | null;
  answerMethod: AnswerMethod;
  submittedAnswer: string | null;
  isCorrect: boolean | null;
  partialMarks: number | null;
  teacherMarks: number | null;
  scanTranscript: string | null;
  reviewReason: string | null;
  aiHint: string | null;
}

interface ServedQuestion {
  id: string;
  prompt: string | null;
  options: unknown;
}

/**
 * One sitting's tries at a question, as the tutor reads them. Pure, so the
 * reading is tested on its own. An option is named by its letter and words,
 * from the question that try showed — an index means nothing to the tutor.
 */
export function triesFromAttempts(
  questionId: string,
  attempts: readonly AttemptRow[],
  served: readonly ServedQuestion[],
): TutorTry[] {
  const byId = new Map(served.map((q) => [q.id, q]));
  return [...attempts]
    .sort((a, b) => a.attemptIndex - b.attemptIndex)
    .map((a): TutorTry => {
      const shownId = a.servedQuestionId ?? questionId;
      const shown = byId.get(shownId);
      const options = Array.isArray(shown?.options) ? shown.options.map(String) : null;
      const answer =
        a.answerMethod === 'OPTION' && a.submittedAnswer && /^\d+$/.test(a.submittedAnswer)
          ? (() => {
              const index = Number(a.submittedAnswer);
              const text = options?.[index];
              return `${String.fromCharCode(65 + index)}${text ? `. ${text}` : ''}`;
            })()
          : a.answerMethod === 'SCAN'
            ? a.scanTranscript
            : a.submittedAnswer;
      return {
        attemptIndex: a.attemptIndex,
        ...(shownId !== questionId
          ? { shownQuestion: shown?.prompt ?? null, shownOptions: options }
          : {}),
        answer,
        method: a.answerMethod,
        result:
          a.isCorrect === true
            ? 'right'
            : a.isCorrect === false
              ? 'not right'
              : a.reviewReason
                ? 'waiting for a teacher'
                : 'being graded',
        marks: a.answerMethod === 'OPTION' ? null : (a.teacherMarks ?? a.partialMarks),
        hint: a.aiHint,
      };
    });
}

/**
 * A student's tries at a question (the PAPER's question, as attempts key on),
 * in one sitting: the one named, or else their latest with tries at it. Empty
 * when they have none.
 */
export async function loadStudentTries(args: {
  tenantId: string;
  studentId: string;
  questionId: string;
  studentPaperId?: string | null;
}): Promise<TutorTry[]> {
  const attempts = await prisma.attempt.findMany({
    where: {
      questionId: args.questionId,
      studentPaper: {
        tenantId: args.tenantId,
        studentId: args.studentId,
        ...(args.studentPaperId ? { id: args.studentPaperId } : {}),
      },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      studentPaperId: true,
      attemptIndex: true,
      servedQuestionId: true,
      answerMethod: true,
      submittedAnswer: true,
      isCorrect: true,
      partialMarks: true,
      teacherMarks: true,
      scanTranscript: true,
      reviewReason: true,
      aiHint: true,
    },
  });
  const sitting = attempts[0]?.studentPaperId;
  if (!sitting) return [];
  const ofSitting = attempts.filter((a) => a.studentPaperId === sitting);
  const served = await prisma.question.findMany({
    where: {
      id: { in: [...new Set(ofSitting.map((a) => a.servedQuestionId ?? args.questionId))] },
    },
    select: { id: true, prompt: true, options: true },
  });
  return triesFromAttempts(args.questionId, ofSitting, served);
}
