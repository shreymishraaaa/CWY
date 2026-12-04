/**
 * What the AI Tutor is told about the question a chat is on — so it never has
 * to ask the student what the question was, what they answered, or what help
 * they have already had.
 *
 *   - THE QUESTION: its words, its choices, its marks and its pictures (its
 *     figure, and its choices when they are pictures) — as the student was
 *     shown it, never its answer key.
 *   - A student's tries at it: how many, what each asked (a similar question at
 *     tries 2 and 3), what they answered (the choice, the typed reply, or what
 *     was read in their scan — with photos of the scan's pages), right or not,
 *     the marks, and the help it opened: the hint, the stronger hint, the
 *     theory note and the videos, as the exam showed them.
 *
 * Loaded here, on the server, from rows the caller has already been allowed to
 * read; the browser sends ids, never content.
 */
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
  /** Its choices, in order, when every one is a picture. */
  choicePictures: AiMedia[];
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
  const options = Array.isArray(row.options) ? row.options.map(String) : null;
  const images = storedQuestionImages(row.images);
  // Never throws: a picture that cannot be fetched is a chat without it.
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

/**
 * A question a try showed, with the help it carries. No `workedExamples`: the
 * tutor is never handed a worked solution, so the help read from this row
 * cannot carry one.
 */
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

/** How the sitting ran: its journey, and the question each later try was set to show. */
export interface SittingLadder {
  journey: AttemptJourney;
  rungs?: readonly { attemptIndex: number; servedQuestionId: string }[];
}

/** The help as the tutor is told it: the words, and the videos by title. */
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

/**
 * The help a try opened, exactly as the exam built it (`supportAfterAttempt`,
 * `supportPayloadFor`): none for an ungraded or skipped try, and a written
 * answer's own hint in place of the stored one. Whether the try's question was
 * asked again decides that — the next try's question, or the rung opened for
 * it; with neither, the question closed after this try.
 */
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
      // The original ladder asks the same question again after every help.
      (ladder.journey === 'SAME_QUESTION' ? questionId : null));
  const payload = supportPayloadFor(
    shown as unknown as Record<string, unknown>,
    tier,
    nextId === shownId,
    shown.type !== 'MCQ' ? attempt.aiHint : null,
  );
  return tutorHelpOf(payload?.content);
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

/**
 * The scanned pages worth fetching for one call: the latest try's first, page
 * by page, as many as a call can carry (`TUTOR_AI_LIMITS.maxAnswerPhotos`).
 */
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

/** Fetch the pages; one that cannot be read is a call without it, never a failed chat. */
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
  /** Photos of the scanned tries' pages; `tutorReply` attaches the ones that fit. */
  photos: TutorPhoto[];
}

/**
 * A student's tries at a question (the PAPER's question, as attempts key on),
 * in one sitting: the one named, or else their latest with tries at it — with
 * photos of what they wrote. Empty when they have none.
 */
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
