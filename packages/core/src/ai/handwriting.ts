/**
 * The platform console's handwriting reader: one picture in, the handwriting in
 * it out, read by the model the operator chose — the exam's scan model, or the
 * reader's own lighter one (`handwritingModel`).
 *
 * A tool for CWY's own super admin, not a student surface — nothing it reads is
 * graded, stored or shown to anyone else. It is still bounded like every call:
 * output capped, one deadline for the whole ladder, and the reading screened
 * (Layer 2) before it is returned.
 *
 * There is no Layer 1, as on the photo doubt: the only input is the picture, so
 * an instruction would be written INSIDE it — which is what the prompt's
 * injection guard and the output screen are for.
 */

import { env } from '@cwy/config';
import {
  ANSWER_SCAN_MODEL,
  HANDWRITING_READ_BUDGET_MS,
  type HandwritingReader,
} from '@cwy/config/contracts';
import { MULTIMODAL_TIMEOUT_MS, generateJson, type AiMedia } from './providers/openrouter';
import { handwritingHumanPrompt, handwritingSystemPrompt } from './prompts';
import { handwritingReadingJsonSchema, handwritingReadingSchema } from './schemas';
import { screenOutput } from './guardrails';

/**
 * A dense handwritten page is ~1,500 tokens of text. The rest is room for the
 * model's thinking, which counts against the same cap.
 */
const HANDWRITING_MAX_OUTPUT_TOKENS = 8_192;

/**
 * The model a reader is. `scan` is the very model the grader reads a student's
 * answer scan with (`ANSWER_SCAN_MODEL`, grading.ts), so the two cannot drift
 * apart; `handwriting` is a lighter one an operator may compare it against.
 */
export function handwritingModel(reader: HandwritingReader): string {
  return reader === 'scan' ? ANSWER_SCAN_MODEL : env.OPENROUTER_HANDWRITING_MODEL;
}

export interface HandwritingReading {
  text: string;
  /** The model's own 0–1 score for the reading as a whole; null when it gave none. */
  confidence: number | null;
  /** True when the output screen tripped, so the reading is not returned. */
  withheld: boolean;
  /** Which reader was asked. */
  reader: HandwritingReader;
  /** The model that read it, so a reading can be judged against the one that made it. */
  model: string;
}

export async function readHandwriting({
  image,
  reader = 'scan',
}: {
  image: AiMedia;
  reader?: HandwritingReader;
}): Promise<HandwritingReading> {
  const model = handwritingModel(reader);
  const result = await generateJson({
    system: handwritingSystemPrompt(),
    user: handwritingHumanPrompt(),
    schema: handwritingReadingSchema,
    jsonSchema: { name: 'handwriting_reading', schema: handwritingReadingJsonSchema },
    images: [image],
    model,
    maxOutputTokens: HANDWRITING_MAX_OUTPUT_TOKENS,
    // Reading a smudged character is a matter of resolution, not of thinking
    // longer — the same finding that set answer scans to low (grading.ts).
    reasoningEffort: 'low',
    timeoutMs: MULTIMODAL_TIMEOUT_MS,
    deadline: Date.now() + HANDWRITING_READ_BUDGET_MS,
    surface: 'handwriting',
  });

  const text = result.text.trim();
  if (screenOutput(text, { surface: 'handwriting' }).tripped) {
    return { text: '', confidence: null, withheld: true, reader, model };
  }
  return { text, confidence: result.confidence, withheld: false, reader, model };
}
