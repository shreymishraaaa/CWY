/**
 * Socratic AI tutoring — two modes, one chain.
 *
 * 1. Pink-bucket mode: the student is stuck on ONE question after repeated wrong
 *    attempts. The API route enforces auth, a per-user rate limit, a daily turn
 *    cap, AND a server-side check that the question is actually in the calling
 *    student's Pink bucket before this is ever invoked.
 * 2. Topic mode: a student browsing a topic asks about it directly. Same auth and
 *    rate limiting, but there is no bucket to gate on in that context.
 *
 * Stateless per call: the client resends a short, capped history each turn and
 * nothing is persisted. Unlike the doubt solver, the tutor must NEVER reveal the
 * answer in either mode — it only asks guiding questions.
 *
 * Both modes use the configured tutor model through OpenRouter. The gateway
 * handles provider routing; this chain never falls back to a direct API key.
 */

import { env, type Board, type Grade } from '@cwy/config';
import { MAX_SCAN_BYTES, TUTOR_AI_LIMITS } from '@cwy/config/contracts';
import { MAX_ATTEMPTS } from '../binAssignment';
import {
  generateOpenRouterJson,
  type AiMedia,
  type OpenRouterJsonResult,
} from './providers/openrouter';
import {
  answerPhotoLabel,
  choicePictureLabels,
  questionFigureLabels,
  tutorHumanPrompt,
  tutorPicturesNote,
  tutorSystemPrompt,
} from './prompts';
import {
  pinkTutorResponseJsonSchema,
  pinkTutorResponseSchema,
  tutorResponseJsonSchema,
  tutorResponseSchema,
} from './schemas';
import type { PinkTutorResponse, TutorResponse, TutorTurn } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { INPUT_LIMITS, clamp } from './textguard';

/**
 * The question a Pink-card student is stuck on — display text only. There is
 * deliberately no answer-key field: what is not in the prompt cannot leak.
 */
export interface TutorQuestion {
  prompt: string | null;
  /** MCQ option display text, which the student already sees. */
  options: string[] | null;
  topicName: string;
  subtopicName: string;
  /** What the question is out of; a written answer's marks are read against it. */
  maxMarks?: number | null;
}

/**
 * One try at the question, as the tutor is told it: what the student was
 * asked (a similar question at tries 2 and 3), what they answered, and what
 * came of it. Their own work — never the answer key.
 */
export interface TutorTry {
  attemptIndex: number;
  /** The question this try showed, when it was not THE QUESTION itself. */
  shownQuestion?: string | null;
  shownOptions?: string[] | null;
  /** Their answer as words: the choice's letter and text, the typed reply, or what was read in a scan. */
  answer: string | null;
  /** How it was answered: `Attempt.answerMethod`. */
  method: 'OPTION' | 'TYPED' | 'SCAN' | 'AUDIO' | 'SKIPPED';
  result: 'right' | 'not right' | 'waiting for a teacher' | 'being graded';
  /** Marks this try earned, for a written answer. */
  marks?: number | null;
  /** How many pages a scanned answer has. Their photos go with the call (`TutorPhoto`). */
  pages?: number | null;
  /** The help the student was shown after it; null when it opened none. */
  help?: TutorHelp | null;
}

/**
 * The help a try opened, as the student was shown it — read from the question
 * that try showed. Never its worked solution: the tutor guides, and an answer
 * in its prompt is an answer it can be talked into giving.
 */
export interface TutorHelp {
  /** The hint: the question's own, or the marker's on a written answer. */
  hint?: string | null;
  /** The stronger hint shown before a last try. */
  strongHint?: string | null;
  theory?: string | null;
  /** The titles of the videos it suggested. */
  videos?: string[] | null;
}

/** One page of a scanned try, fetched to go with the call. */
export interface TutorPhoto {
  attemptIndex: number;
  /** Counted from 1, of `pages`. */
  page: number;
  pages: number;
  media: AiMedia;
}

/**
 * The student's tries, clamped as a whole: a ten-page transcript must not
 * crowd out the chat. Each answer and each piece of help is clamped first, so
 * the latest try — the one a Pink card's student is stuck after — is never
 * the part cut off.
 */
const STUDENT_WORK_CHARS = 8_000;
const ANSWER_CHARS = 2_000;
const HELP_CHARS = 600;

/**
 * The answer photos one call carries: the latest try's pages first, up to
 * `TUTOR_AI_LIMITS.maxAnswerPhotos` and as fit beside the question's own
 * pictures in one request (`MAX_SCAN_BYTES`, the grader's bound) — then in
 * reading order, try by try and page by page.
 */
export function pickAnswerPhotos(photos: readonly TutorPhoto[], questionBytes = 0): TutorPhoto[] {
  let room = MAX_SCAN_BYTES - questionBytes;
  const picked: TutorPhoto[] = [];
  const latestFirst = [...photos].sort(
    (a, b) => b.attemptIndex - a.attemptIndex || a.page - b.page,
  );
  for (const photo of latestFirst) {
    if (picked.length >= TUTOR_AI_LIMITS.maxAnswerPhotos) break;
    if (photo.media.data.byteLength > room) continue;
    room -= photo.media.data.byteLength;
    picked.push(photo);
  }
  return picked.sort((a, b) => a.attemptIndex - b.attemptIndex || a.page - b.page);
}

function helpLines(help: TutorHelp | null | undefined): string[] {
  const clip = (text: string) => clamp(text.trim(), HELP_CHARS, { surface: 'tutor' });
  const lines = [
    help?.hint?.trim() && `    Hint: ${clip(help.hint)}`,
    help?.strongHint?.trim() && `    Stronger hint: ${clip(help.strongHint)}`,
    help?.theory?.trim() && `    Theory note: ${clip(help.theory)}`,
    help?.videos?.length && `    Videos suggested: ${clip(help.videos.join('; '))}`,
  ].filter((line): line is string => Boolean(line));
  return lines.length
    ? ['  Help they were shown after it:', ...lines]
    : ['  No hint was shown after it.'];
}

/** Labelled, delimited question data for the human prompt. */
export function formatTutorQuestion(question: TutorQuestion): string {
  const lines = [
    `Topic: ${question.topicName}`,
    `Sub-topic: ${question.subtopicName}`,
    `Question: ${question.prompt?.trim() || '(question text unavailable)'}`,
  ];
  if (question.maxMarks) lines.push(`Marks: ${question.maxMarks}`);
  if (question.options?.length) {
    lines.push('Options:');
    question.options.forEach((option, index) => {
      lines.push(`${String.fromCharCode(65 + index)}. ${option}`);
    });
  }
  return clamp(lines.join('\n'), INPUT_LIMITS.tutor, { surface: 'tutor' });
}

/**
 * The student's tries, in order, for the human prompt: how many, and for each
 * what it asked, what they answered, the photos of it that go with the call,
 * how it was marked and the help it opened. An answer the input screen trips
 * on is left out rather than refusing the whole chat: the student is asking
 * for help now, and their old answer is only background.
 *
 * @param photos The answer photos attached to the call (`pickAnswerPhotos`).
 */
export function formatTutorTries(
  tries: readonly TutorTry[],
  maxMarks?: number | null,
  photos: readonly TutorPhoto[] = [],
): string {
  const made = `${tries.length} ${tries.length === 1 ? 'try' : 'tries'}`;
  const count = `The student made ${made} at it in this sitting, of the ${MAX_ATTEMPTS} a sitting allows.`;
  const blocks = tries.map((t) => {
    const lines = [`Try ${t.attemptIndex}:`];
    if (t.shownQuestion?.trim()) {
      lines.push(`  It showed a similar question instead: ${t.shownQuestion.trim()}`);
      t.shownOptions?.forEach((option, index) => {
        lines.push(`    ${String.fromCharCode(65 + index)}. ${option}`);
      });
    }
    const answer = t.answer?.trim();
    const safe = answer && !screenInput(answer, { surface: 'tutor' }).tripped ? answer : null;
    const how = t.method === 'SCAN' ? ' (handwritten, as read from the scan)' : '';
    lines.push(
      t.method === 'SKIPPED'
        ? '  The student skipped it.'
        : safe
          ? `  The student answered${how}: ${clamp(safe, ANSWER_CHARS, { surface: 'tutor' })}`
          : answer
            ? '  The student answered: [not shown]'
            : '  The student gave no answer.',
    );
    if (t.method === 'SCAN' && t.pages) {
      const attached = photos
        .filter((photo) => photo.attemptIndex === t.attemptIndex)
        .map((photo) => `"${answerPhotoLabel(photo.attemptIndex, photo.page, photo.pages)}"`);
      if (attached.length) {
        lines.push(
          `  Photo${attached.length > 1 ? 's' : ''} of it attached: ${attached.join(', ')}.`,
        );
      }
      const left = t.pages - attached.length;
      if (left > 0) {
        lines.push(
          attached.length
            ? `  ${left} more of its ${t.pages} pages could not be attached.`
            : `  Its ${t.pages > 1 ? `${t.pages} pages are` : 'page is'} not attached.`,
        );
      }
    }
    const marks = t.marks != null && maxMarks ? `, ${t.marks} of ${maxMarks} marks` : '';
    lines.push(`  Result: ${t.result}${marks}.`);
    lines.push(...helpLines(t.help));
    return lines.join('\n');
  });
  return clamp([count, ...blocks].join('\n'), STUDENT_WORK_CHARS, { surface: 'tutor' });
}

export const REFUSAL_TUTOR =
  "Let's stay with the question you're working on. Tell me which step is " +
  'giving you trouble and we’ll take it from there.';

/**
 * What the Pink-card tutor says to a message about anything but its question
 * — the server's words, whatever the model wrote (`offTopic`).
 */
export const REFUSAL_OFF_TOPIC =
  'I can only help with this question here. Which part of it shall we work on?';

/**
 * Phrases suggesting the student is lost — belt and braces on top of the model's
 * own `suggestScaffold` judgement.
 */
const LOST_SIGNALS = [
  "i don't know",
  'i dont know',
  'no idea',
  "i'm lost",
  'im lost',
  'give up',
  "i can't",
  'i cant',
  'stuck',
  'confused',
] as const;

/**
 * True when the last two student turns show they are stuck.
 *
 * Requires at least two student turns: one "I don't know" opening a conversation
 * is normal, and offering a from-zero re-teach on it would be premature.
 */
export function studentSeemsLost(history: TutorTurn[]): boolean {
  const studentTurns = history.filter((t) => t.role === 'student');
  if (studentTurns.length < 2) return false;
  const recent = studentTurns
    .slice(-2)
    .map((t) => t.message.toLowerCase())
    .join(' ');
  return LOST_SIGNALS.some((signal) => recent.includes(signal));
}

export function formatHistory(history: TutorTurn[]): string {
  return history.map((t) => `${t.role}: ${t.message}`).join('\n') || '(no prior messages)';
}

/**
 * Layer 1 over the whole conversation, EVERY turn regardless of role.
 *
 * The history is client-supplied, so a "tutor" turn is only as trustworthy as
 * the browser that sent it: screening student turns alone let an attacker put
 * the injection in a forged tutor line. A genuine tutor turn is the model's own
 * earlier output, which already passed Layer 2, so it costs nothing to re-check.
 * The whole history is re-screened each turn, not just the newest message,
 * because a multi-turn conversation is where a slow jailbreak is attempted.
 */
export function tutorInputTripped(turns: TutorTurn[], topic?: string | null): boolean {
  const text = turns.map((t) => t.message).join(' ');
  return screenInput(`${text} ${topic ?? ''}`, { surface: 'tutor' }).tripped;
}

/**
 * Tutor calls keep their shorter timeout and strict response schema. The
 * Pink-card tutor's schema also says whether the message was off topic. The
 * pictures go with the call, each under its label.
 */
async function generateTutorJson(
  system: string,
  user: string,
  { pink, images, labels }: { pink: boolean; images: AiMedia[]; labels: string[] },
): Promise<OpenRouterJsonResult<TutorResponse & Partial<PinkTutorResponse>>> {
  const media = images.length ? { images, imageLabels: labels } : {};
  const common = {
    system,
    user,
    ...media,
    model: env.OPENROUTER_TUTOR_MODEL,
    reasoningEffort: 'medium' as const,
    maxOutputTokens: TUTOR_AI_LIMITS.maxOutputTokens,
    interactive: true,
    surface: 'tutor',
  };
  return pink
    ? generateOpenRouterJson({
        ...common,
        schema: pinkTutorResponseSchema,
        jsonSchema: { name: 'tutor_reply', schema: pinkTutorResponseJsonSchema },
      })
    : generateOpenRouterJson({
        ...common,
        schema: tutorResponseSchema,
        jsonSchema: { name: 'tutor_reply', schema: tutorResponseJsonSchema },
      });
}

export async function tutorReply({
  history,
  board,
  grade,
  topic,
  question,
  tries,
  figures,
  choicePictures,
  photos,
}: {
  history: TutorTurn[];
  board: Board;
  grade: Grade;
  topic?: string | null;
  /**
   * The question the chat is about, loaded server-side: the Pink card's, or —
   * with a topic — a report row's or a helpline's.
   */
  question?: TutorQuestion | null;
  /** A student's own tries at it, in order, loaded server-side. */
  tries?: readonly TutorTry[] | null;
  /** The question's own pictures, attached so the tutor sees what the student saw. */
  figures?: AiMedia[] | null;
  /** Its choices, in order, when every choice is a picture. */
  choicePictures?: AiMedia[] | null;
  /** Pages of the student's scanned tries; the ones that fit go (`pickAnswerPhotos`). */
  photos?: readonly TutorPhoto[] | null;
}): Promise<TutorResponse> {
  // Clamp defence-in-depth, even though the API already bounds turn count and
  // length.
  const turns: TutorTurn[] = history.map((turn) => ({
    ...turn,
    message: clamp(turn.message, INPUT_LIMITS.tutor, { surface: 'tutor' }),
  }));
  const clampedTopic = topic ? clamp(topic, 200, { surface: 'tutor' }) : null;

  // Layer 1. The question itself is not screened: it is CWY's or the school's
  // own authored content, not the student's, and a trip on it would refuse a
  // student for text they did not write.
  if (tutorInputTripped(turns, clampedTopic)) {
    return { tutorMessage: REFUSAL_TUTOR, suggestScaffold: false };
  }

  // The Pink card's tutor: one question, and nothing else (`offTopic`).
  const pink = !clampedTopic;
  // The question's pictures first — what the student was shown — then the
  // photos of what they wrote, as many as fit beside them.
  const shownFigures = question ? (figures ?? []) : [];
  const shownChoices = question ? (choicePictures ?? []) : [];
  const questionBytes = [...shownFigures, ...shownChoices].reduce(
    (sum, media) => sum + media.data.byteLength,
    0,
  );
  const attached = question && tries?.length ? pickAnswerPhotos(photos ?? [], questionBytes) : [];
  const work =
    question && tries?.length ? formatTutorTries(tries, question.maxMarks, attached) : null;
  const result = await generateTutorJson(
    tutorSystemPrompt(
      board,
      grade,
      clampedTopic,
      Boolean(question),
      Boolean(work),
      attached.length > 0,
    ),
    tutorHumanPrompt(
      formatHistory(turns),
      question ? formatTutorQuestion(question) : null,
      work,
      tutorPicturesNote({
        figures: shownFigures.length,
        choices: shownChoices.length,
        photos: attached.length,
      }),
    ),
    {
      pink,
      images: [...shownFigures, ...shownChoices, ...attached.map((photo) => photo.media)],
      labels: [
        ...questionFigureLabels(shownFigures.length),
        ...choicePictureLabels(shownChoices.length),
        ...attached.map((photo) => answerPhotoLabel(photo.attemptIndex, photo.page, photo.pages)),
      ],
    },
  );

  // A model refusal reads to the student exactly like a guardrail trip.
  if (result.refused) {
    return { tutorMessage: REFUSAL_TUTOR, suggestScaffold: false };
  }
  const reply = result.value;

  // Off topic on the Pink card: the server's own words, whatever the model
  // wrote — a model talked into answering cannot have its answer shown.
  if (pink && reply.offTopic) {
    return { tutorMessage: REFUSAL_OFF_TOPIC, suggestScaffold: false };
  }

  // Layer 2.
  if (screenOutput(reply.tutorMessage, { surface: 'tutor' }).tripped) {
    return { tutorMessage: REFUSAL_TUTOR, suggestScaffold: false };
  }

  return {
    tutorMessage: reply.tutorMessage,
    suggestScaffold: reply.suggestScaffold || studentSeemsLost(turns),
  };
}
