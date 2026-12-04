import { prisma, visibleTo } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  MAX_IMAGE_BYTES,
  TUTOR_AI_LIMITS,
  scanKeysOf,
  storedQuestionImages,
  type AnswerMethod,
  type AttemptJourney,
  type SupportPayload,
} from '@cwy/config/contracts';
import { figureMediaFor, supportAfterAttempt, supportPayloadFor } from '@cwy/core';
import {
  mimeForKey,
  type AiMedia,
  type TutorHelp,
  type TutorPhoto,
  type TutorQuestion,
  type TutorTry,
} from '@cwy/core/ai';
import { getObjectBytes } from '@cwy/utilities';

export interface TutorQuestionContext {
  question: TutorQuestion;
  figures: AiMedia[];
  choicePictures: AiMedia[];
}

export async function loadTutorQuestion(
  tenantId: string,
  questionId: string,
): Promise<TutorQuestionContext | null> {
  const row = await prisma.question.findFirst({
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
  const options = Array.isArray(row.options) ? row.options.map(String) : null;
  const images = storedQuestionImages(row.images);
  const { figures = [], choicePictures = [] } = images.length
    ? await figureMediaFor({ images, figures: [], options: options ?? [] })
    : {};
  return {
    question: {
      prompt: row.prompt,
      options,
      topicName: row.subtopic.topic.name,
      subtopicName: row.subtopic.name,
      maxMarks: row.maxMarks,
    },
    figures,
    choicePictures: choicePictures.map((choice) => choice.media),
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
  s3Key: string | null;
  scanKeys: string[];
}

interface ServedQuestion {
  id: string;
  type: string;
  prompt: string | null;
  options: unknown;
  tipsText: string | null;
  strongHintText: string | null;
  theoryRef: string | null;
  videos: unknown;
}

export interface SittingLadder {
  journey: AttemptJourney;
  rungs?: readonly { attemptIndex: number; servedQuestionId: string }[];
}

function tutorHelpOf(content: SupportPayload['content'] | undefined): TutorHelp | null {
  if (!content) return null;
  const help: TutorHelp = {
    hint: content.tipsText?.trim() || null,
    strongHint: content.strongHintText?.trim() || null,
    theory: content.theoryRef?.trim() || null,
    videos: (Array.isArray(content.videos) ? content.videos : [])
      .map((video) => video?.title?.trim())
      .filter((title): title is string => Boolean(title)),
  };
  return help.hint || help.strongHint || help.theory || help.videos?.length ? help : null;
}

function helpAfterTry(
  questionId: string,
  attempt: AttemptRow,
  attempts: readonly AttemptRow[],
  byId: ReadonlyMap<string, ServedQuestion>,
  ladder: SittingLadder,
): TutorHelp | null {
  if (attempt.isCorrect === null || attempt.answerMethod === 'SKIPPED') return null;
  const tier = supportAfterAttempt(ladder.journey, attempt.attemptIndex, attempt.isCorrect);
  if (!tier) return null;
  const shownId = attempt.servedQuestionId ?? questionId;
  const shown = byId.get(shownId);
  if (!shown) return null;
  const nextIndex = attempt.attemptIndex + 1;
  const next = attempts.find((a) => a.attemptIndex === nextIndex);
  const nextId = next
    ? (next.servedQuestionId ?? questionId)
    : (ladder.rungs?.find((rung) => rung.attemptIndex === nextIndex)?.servedQuestionId ??
      (ladder.journey === 'SAME_QUESTION' ? questionId : null));
  const payload = supportPayloadFor(
    shown as unknown as Record<string, unknown>,
    tier,
    nextId === shownId,
    shown.type !== 'MCQ' ? attempt.aiHint : null,
  );
  return tutorHelpOf(payload?.content);
}

export function triesFromAttempts(
  questionId: string,
  attempts: readonly AttemptRow[],
  served: readonly ServedQuestion[],
  ladder: SittingLadder,
): TutorTry[] {
  const byId = new Map(served.map((q) => [q.id, q]));
  const inOrder = [...attempts].sort((a, b) => a.attemptIndex - b.attemptIndex);
  return inOrder.map((a): TutorTry => {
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
      ...(a.answerMethod === 'SCAN' ? { pages: scanKeysOf(a).length } : {}),
      help: helpAfterTry(questionId, a, inOrder, byId, ladder),
    };
  });
}

export function answerPageRefs(
  attempts: readonly Pick<AttemptRow, 'attemptIndex' | 'answerMethod' | 's3Key' | 'scanKeys'>[],
): { attemptIndex: number; page: number; pages: number; key: string }[] {
  return [...attempts]
    .filter((a) => a.answerMethod === 'SCAN')
    .sort((a, b) => b.attemptIndex - a.attemptIndex)
    .flatMap((a) => {
      const keys = scanKeysOf(a);
      return keys.map((key, i) => ({
        attemptIndex: a.attemptIndex,
        page: i + 1,
        pages: keys.length,
        key,
      }));
    })
    .slice(0, TUTOR_AI_LIMITS.maxAnswerPhotos);
}

async function fetchAnswerPhotos(refs: ReturnType<typeof answerPageRefs>): Promise<TutorPhoto[]> {
  const fetched = await Promise.all(
    refs.map(async ({ key, ...place }): Promise<TutorPhoto | null> => {
      const mimeType = mimeForKey(key);
      if (!mimeType) return null;
      try {
        return { ...place, media: { data: await getObjectBytes(key, MAX_IMAGE_BYTES), mimeType } };
      } catch (err) {
        logger.warn('answer photo could not be read for the tutor', {
          err: err instanceof Error ? err.name : String(err),
        });
        return null;
      }
    }),
  );
  return fetched.filter((photo): photo is TutorPhoto => photo !== null);
}

export interface StudentWork {
  tries: TutorTry[];
  photos: TutorPhoto[];
}

export async function loadStudentTries(args: {
  tenantId: string;
  studentId: string;
  questionId: string;
  studentPaperId?: string | null;
}): Promise<StudentWork> {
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
      s3Key: true,
      scanKeys: true,
    },
  });
  const sitting = attempts[0]?.studentPaperId;
  if (!sitting) return { tries: [], photos: [] };
  const ofSitting = attempts.filter((a) => a.studentPaperId === sitting);
  const [served, session, rungs, photos] = await Promise.all([
    prisma.question.findMany({
      where: {
        id: { in: [...new Set(ofSitting.map((a) => a.servedQuestionId ?? args.questionId))] },
      },
      select: {
        id: true,
        type: true,
        prompt: true,
        options: true,
        tipsText: true,
        strongHintText: true,
        theoryRef: true,
        videos: true,
      },
    }),
    prisma.studentPaper.findUnique({ where: { id: sitting }, select: { journey: true } }),
    prisma.ladderRung.findMany({
      where: { studentPaperId: sitting, questionId: args.questionId },
      select: { attemptIndex: true, servedQuestionId: true },
    }),
    fetchAnswerPhotos(answerPageRefs(ofSitting)),
  ]);
  return {
    tries: triesFromAttempts(args.questionId, ofSitting, served, {
      journey: session?.journey ?? 'SAME_QUESTION',
      rungs,
    }),
    photos,
  };
}
