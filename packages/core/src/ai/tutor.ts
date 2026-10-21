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
import { TUTOR_AI_LIMITS } from '@cwy/config/contracts';
import { generateOpenRouterJson, type OpenRouterJsonResult } from './providers/openrouter';
import { tutorHumanPrompt, tutorSystemPrompt } from './prompts';
import { tutorResponseJsonSchema, tutorResponseSchema } from './schemas';
import type { TutorResponse, TutorTurn } from './schemas';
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
}

/** Labelled, delimited question data for the human prompt. */
export function formatTutorQuestion(question: TutorQuestion): string {
  const lines = [
    `Topic: ${question.topicName}`,
    `Sub-topic: ${question.subtopicName}`,
    `Question: ${question.prompt?.trim() || '(question text unavailable)'}`,
  ];
  if (question.options?.length) {
    lines.push('Options:');
    question.options.forEach((option, index) => {
      lines.push(`${String.fromCharCode(65 + index)}. ${option}`);
    });
  }
  return clamp(lines.join('\n'), INPUT_LIMITS.tutor, { surface: 'tutor' });
}

export const REFUSAL_TUTOR =
  "Let's stay with the question you're working on. Tell me which step is " +
  'giving you trouble and we’ll take it from there.';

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

/** Tutor calls keep their shorter timeout and strict response schema. */
async function generateTutorJson(
  system: string,
  user: string,
): Promise<OpenRouterJsonResult<TutorResponse>> {
  return generateOpenRouterJson({
    system,
    user,
    schema: tutorResponseSchema,
    jsonSchema: { name: 'tutor_reply', schema: tutorResponseJsonSchema },
    model: env.OPENROUTER_TUTOR_MODEL,
    reasoningEffort: 'medium',
    maxOutputTokens: TUTOR_AI_LIMITS.maxOutputTokens,
    interactive: true,
    surface: 'tutor',
  });
}

export async function tutorReply({
  history,
  board,
  grade,
  topic,
  question,
}: {
  history: TutorTurn[];
  board: Board;
  grade: Grade;
  topic?: string | null;
  /** Pink-card mode: the question the student is stuck on, loaded server-side. */
  question?: TutorQuestion | null;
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

  const result = await generateTutorJson(
    tutorSystemPrompt(board, grade, clampedTopic, Boolean(question)),
    tutorHumanPrompt(formatHistory(turns), question ? formatTutorQuestion(question) : null),
  );

  // A model refusal reads to the student exactly like a guardrail trip.
  if (result.refused) {
    return { tutorMessage: REFUSAL_TUTOR, suggestScaffold: false };
  }
  const reply = result.value;

  // Layer 2.
  if (screenOutput(reply.tutorMessage, { surface: 'tutor' }).tripped) {
    return { tutorMessage: REFUSAL_TUTOR, suggestScaffold: false };
  }

  return {
    tutorMessage: reply.tutorMessage,
    suggestScaffold: reply.suggestScaffold || studentSeemsLost(turns),
  };
}
