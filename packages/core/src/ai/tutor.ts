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
 */

import type { Board, Grade } from '@cwy/config';
import { generateJson } from './providers/gemini';
import { tutorHumanPrompt, tutorSystemPrompt } from './prompts';
import { tutorResponseJsonSchema, tutorResponseSchema } from './schemas';
import type { TutorResponse, TutorTurn } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { INPUT_LIMITS, clamp } from './textguard';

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
  return (
    history.map((t) => `${t.role}: ${t.message}`).join('\n') || '(no prior messages)'
  );
}

export async function tutorReply({
  history,
  board,
  grade,
  topic,
}: {
  history: TutorTurn[];
  board: Board;
  grade: Grade;
  topic?: string | null;
}): Promise<TutorResponse> {
  // Clamp defence-in-depth, even though the API already bounds turn count and
  // length.
  const turns: TutorTurn[] = history.map((turn) => ({
    ...turn,
    message: clamp(turn.message, INPUT_LIMITS.tutor, { surface: 'tutor' }),
  }));
  const clampedTopic = topic ? clamp(topic, 200, { surface: 'tutor' }) : null;

  // Layer 1 — screen every student turn plus the topic label. A multi-turn
  // conversation is the most natural place to attempt a slow jailbreak, so the
  // whole history is re-screened each turn, not just the newest message.
  const studentText = turns
    .filter((t) => t.role === 'student')
    .map((t) => t.message)
    .join(' ');
  if (screenInput(`${studentText} ${clampedTopic ?? ''}`, { surface: 'tutor' }).tripped) {
    return { tutorMessage: REFUSAL_TUTOR, suggestScaffold: false };
  }

  const reply = await generateJson({
    system: tutorSystemPrompt(board, grade, clampedTopic),
    user: tutorHumanPrompt(formatHistory(turns)),
    schema: tutorResponseSchema,
    responseJsonSchema: tutorResponseJsonSchema,
    temperature: 0.3,
    surface: 'tutor',
  });

  // Layer 2.
  if (screenOutput(reply.tutorMessage, { surface: 'tutor' }).tripped) {
    return { tutorMessage: REFUSAL_TUTOR, suggestScaffold: false };
  }

  return {
    tutorMessage: reply.tutorMessage,
    suggestScaffold: reply.suggestScaffold || studentSeemsLost(turns),
  };
}
