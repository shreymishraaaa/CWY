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

const HANDWRITING_MAX_OUTPUT_TOKENS = 8_192;

export function handwritingModel(reader: HandwritingReader): string {
  return reader === 'scan' ? ANSWER_SCAN_MODEL : env.OPENROUTER_HANDWRITING_MODEL;
}

export interface HandwritingReading {
  text: string;
  confidence: number | null;
  withheld: boolean;
  reader: HandwritingReader;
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
