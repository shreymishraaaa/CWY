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

export interface TutorQuestion {
  prompt: string | null;
  options: string[] | null;
  topicName: string;
  subtopicName: string;
  maxMarks?: number | null;
}

export interface TutorTry {
  attemptIndex: number;
  shownQuestion?: string | null;
  shownOptions?: string[] | null;
  answer: string | null;
  method: 'OPTION' | 'TYPED' | 'SCAN' | 'AUDIO' | 'SKIPPED';
  result: 'right' | 'not right' | 'waiting for a teacher' | 'being graded';
  marks?: number | null;
  pages?: number | null;
  help?: TutorHelp | null;
}

export interface TutorHelp {
  hint?: string | null;
  strongHint?: string | null;
  theory?: string | null;
  videos?: string[] | null;
}

export interface TutorPhoto {
  attemptIndex: number;
  page: number;
  pages: number;
  media: AiMedia;
}

const STUDENT_WORK_CHARS = 8_000;
const ANSWER_CHARS = 2_000;
const HELP_CHARS = 600;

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

export const REFUSAL_OFF_TOPIC =
  'I can only help with this question here. Which part of it shall we work on?';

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

export function tutorInputTripped(turns: TutorTurn[], topic?: string | null): boolean {
  const text = turns.map((t) => t.message).join(' ');
  return screenInput(`${text} ${topic ?? ''}`, { surface: 'tutor' }).tripped;
}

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
  question?: TutorQuestion | null;
  tries?: readonly TutorTry[] | null;
  figures?: AiMedia[] | null;
  choicePictures?: AiMedia[] | null;
  photos?: readonly TutorPhoto[] | null;
}): Promise<TutorResponse> {
  const turns: TutorTurn[] = history.map((turn) => ({
    ...turn,
    message: clamp(turn.message, INPUT_LIMITS.tutor, { surface: 'tutor' }),
  }));
  const clampedTopic = topic ? clamp(topic, 200, { surface: 'tutor' }) : null;

  if (tutorInputTripped(turns, clampedTopic)) {
    return { tutorMessage: REFUSAL_TUTOR, suggestScaffold: false };
  }

  const pink = !clampedTopic;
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

  if (result.refused) {
    return { tutorMessage: REFUSAL_TUTOR, suggestScaffold: false };
  }
  const reply = result.value;

  if (pink && reply.offTopic) {
    return { tutorMessage: REFUSAL_OFF_TOPIC, suggestScaffold: false };
  }

  if (screenOutput(reply.tutorMessage, { surface: 'tutor' }).tripped) {
    return { tutorMessage: REFUSAL_TUTOR, suggestScaffold: false };
  }

  return {
    tutorMessage: reply.tutorMessage,
    suggestScaffold: reply.suggestScaffold || studentSeemsLost(turns),
  };
}
