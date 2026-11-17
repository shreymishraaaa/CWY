/**
 * The guidance for any subject and class without a file of its own.
 *
 * Boards, grades and subjects are data: an operator can add a class or a
 * subject at any time, and it must still get similar questions. So a missing
 * file is never an error — it is this.
 */
export const GENERIC_GUIDANCE = [
  '- Keep the idea being tested and the skill asked for (recall, explain, apply, calculate) exactly as in the source; change the example, the numbers or the context.',
  '- Keep the answer the same length and depth as the source: a one-mark question stays a one-line answer.',
  '- Use the terminology and notation of the source and of the textbook for this class.',
  '- Never test a fact or method from a later class.',
  '- For a calculation, choose values that give a clean answer, then solve it twice before writing it down.',
  '- For a multiple-choice question, make every wrong choice the result of a real misconception or slip on this idea, never a random value; exactly one choice may be right.',
].join('\n');
