/**
 * Gemini client and resilient invocation.
 *
 * Gemini 3.6 Flash runs every AI surface except the two student tutors, which
 * run on OpenAI (`./openai.ts`). In the old stack GPT-4o handled photo-doubt and
 * Google Cloud Vision handled scan OCR; consolidating those onto one natively
 * multimodal model removed both exceptions along with two sets of credentials.
 *
 * Resilience therefore comes from bounded retries against Gemini itself, not
 * cross-provider failover:
 *
 * - Every attempt is hard-capped by its own AbortSignal timeout. The Python
 *   original needed this because langchain-google-genai ran an internal retry
 *   loop that ignored `max_retries`; it is kept because an attempt cap is the
 *   only thing that stops a wedged stream from burning minutes while the caller
 *   times out first.
 * - Transient failures (timeout/network, per-minute 429, any 5xx) are retried
 *   with exponential backoff, 1s → 2s → 4s → 8s.
 * - A daily free-tier quota 429 is permanent until the quota resets, so it fails
 *   fast rather than burning retries, and callers surface a clear message.
 *
 * Structured output is a genuine improvement over the port's source: the Python
 * chains asked for JSON in the prompt and parsed whatever came back (stripping
 * markdown fences by hand). Here `responseMimeType: 'application/json'` plus a
 * response schema makes the model emit conforming JSON, and the result is still
 * validated with Zod before anything downstream sees it.
 */

import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { z } from 'zod';
import { env, logger } from '@cwy/config';
import { AiNotConfigured, AiQuotaExhausted } from './errors';

export { ThinkingLevel };

export const GEMINI_MODEL = 'gemini-3.6-flash';

/** Default output cap. An unbounded response is a runaway bill and a slow one. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 2_048;
/**
 * A full solved paper needs far more room; see the paper chain. Doubled from
 * 16k when every row gained a worked explanation: a cap is a ceiling, not a
 * charge, and a 60-question paper cut off mid-JSON fails the whole upload.
 */
export const PAPER_MAX_OUTPUT_TOKENS = 32_768;

const MAX_ATTEMPTS = 4;
/**
 * A malformed-but-parseable response is not a transient fault, so it does not
 * deserve the transient budget. One re-roll covers the genuinely borderline case
 * (sampling is low-temperature but not deterministic); beyond that the prompt or
 * the schema is wrong and every further attempt burns another full timeout while
 * a student watches a spinner.
 */
const MAX_SCHEMA_RETRIES = 1;
const ATTEMPT_TIMEOUT_MS = 60_000;
export const MULTIMODAL_TIMEOUT_MS = 120_000;
export const PDF_TIMEOUT_MS = 180_000;
const BACKOFF_MIN_MS = 1_000;
const BACKOFF_MAX_MS = 8_000;

/** Thrown when an AI surface is used without `GEMINI_API_KEY` configured. */
export class GeminiNotConfigured extends AiNotConfigured {
  constructor() {
    super('gemini', 'GEMINI_API_KEY is not configured.');
    this.name = 'GeminiNotConfigured';
  }
}

/** Thrown when the daily free-tier quota is exhausted — never retried. */
export class GeminiQuotaExhausted extends AiQuotaExhausted {
  constructor(message: string) {
    super('gemini', message);
    this.name = 'GeminiQuotaExhausted';
  }
}

let client: GoogleGenAI | null = null;

/** Lazy so importing this module never requires a key. */
function getClient(): GoogleGenAI {
  if (!env.GEMINI_API_KEY) throw new GeminiNotConfigured();
  client ??= new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return client;
}

export function isGeminiConfigured(): boolean {
  return Boolean(env.GEMINI_API_KEY);
}

function statusCode(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const record = error as Record<string, unknown>;
  for (const key of ['status', 'statusCode', 'httpStatus', 'code']) {
    const value = record[key];
    if (typeof value === 'number') return value;
  }
  const response = record.response as Record<string, unknown> | undefined;
  if (response && typeof response.status === 'number') return response.status;
  return null;
}

/**
 * True for a PERMANENT quota 429 — Gemini's daily free-tier cap. Unlike a
 * per-minute rate limit, retrying never helps: the quota resets on Google's
 * schedule, so we fail fast and say so.
 */
export function isQuotaExhausted(error: unknown): boolean {
  const text = String(
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : JSON.stringify(error),
  );
  return (
    text.includes('PerDay') ||
    text.includes('free_tier_requests') ||
    text.includes('insufficient_quota')
  );
}

/**
 * True when a retry could help: timeout/network (no status), rate limit (429),
 * or any server error (5xx). A non-429 4xx is a bad request — retrying would
 * fail identically.
 */
export function isTransient(error: unknown): boolean {
  const code = statusCode(error);
  if (code === null) return true;
  return code === 429 || (code >= 500 && code < 600);
}

function isRetryable(error: unknown): boolean {
  // No key is not congestion. Without this a missing key carries no status,
  // reads as transient, and every call waited out the full backoff ladder
  // before failing with the error it had on the first attempt.
  if (error instanceof GeminiNotConfigured) return false;
  if (isQuotaExhausted(error)) return false;
  return isTransient(error);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface GeminiImage {
  /** Raw multimodal bytes (student image or teacher PDF). */
  data: Buffer | Uint8Array;
  mimeType: string;
}

export interface GenerateJsonArgs<T> {
  system: string;
  user: string;
  /** Validates the model's output. The call fails if the response does not conform. */
  schema: z.ZodType<T>;
  /** JSON Schema handed to the model so it emits conforming output. */
  responseJsonSchema?: unknown;
  /** Retained for source compatibility; Gemini 3.6 deprecates sampling parameters. */
  temperature?: number;
  maxOutputTokens?: number;
  /**
   * How much the model may think before answering. Omitted means the model's own
   * default, which on Flash is generous enough to dominate wall-clock latency on
   * a short, well-constrained turn. Set it per surface: an interactive one that a
   * student is waiting on wants LOW, a long analytical one wants the default.
   */
  thinkingLevel?: ThinkingLevel;
  /** Still bounded, but images and full PDFs need more time than text-only turns. */
  timeoutMs?: number;
  /** Attached to the user turn, for multimodal surfaces (images and PDFs). */
  images?: GeminiImage[];
  /** Labels log lines only. */
  surface?: string;
}

function toBase64(data: Buffer | Uint8Array): string {
  return Buffer.from(data).toString('base64');
}

/** One attempt, hard-capped by its own abort signal. */
async function attemptGenerate<T>(args: GenerateJsonArgs<T>): Promise<string> {
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  for (const image of args.images ?? []) {
    parts.push({ inlineData: { mimeType: image.mimeType, data: toBase64(image.data) } });
  }
  parts.push({ text: args.user });

  const response = await getClient().models.generateContent({
    model: GEMINI_MODEL,
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction: args.system,
      maxOutputTokens: args.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      responseMimeType: 'application/json',
      ...(args.responseJsonSchema ? { responseJsonSchema: args.responseJsonSchema } : {}),
      ...(args.thinkingLevel ? { thinkingConfig: { thinkingLevel: args.thinkingLevel } } : {}),
      abortSignal: AbortSignal.timeout(args.timeoutMs ?? ATTEMPT_TIMEOUT_MS),
    },
  });

  const text = response.text;
  if (!text) throw new Error('Gemini returned an empty response.');
  return text;
}

/**
 * Generate a JSON object, with retries, and validate it.
 *
 * Even with a response schema the output is Zod-parsed: a schema constrains the
 * model, it does not guarantee semantics, and the callers downstream treat these
 * objects as trusted.
 */
export async function generateJson<T>(args: GenerateJsonArgs<T>): Promise<T> {
  let lastError: unknown;
  let schemaRetries = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const raw = await attemptGenerate(args);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // Belt and braces: the response schema should prevent fences, but a
        // model that wraps its JSON anyway should not fail the request.
        parsed = JSON.parse(stripJsonFence(raw));
      }
      return args.schema.parse(parsed);
    } catch (error) {
      lastError = error;

      if (isQuotaExhausted(error)) {
        logger.error('Gemini daily quota exhausted', { surface: args.surface });
        throw new GeminiQuotaExhausted(
          'The Gemini daily quota is exhausted. It resets on Google’s schedule; ' +
            'enable billing or use a key with remaining quota, then retry.',
        );
      }

      // A Zod failure means the model produced conforming-shaped nonsense. That
      // is a deterministic-ish fault, not congestion: re-roll once, immediately,
      // and stop. Spending the transient budget on it is how a single bad
      // response turned into four sequential 60s calls.
      const schemaFailure = error instanceof z.ZodError;
      if (schemaFailure) schemaRetries += 1;

      const retryable = schemaFailure ? schemaRetries <= MAX_SCHEMA_RETRIES : isRetryable(error);
      if (!retryable || attempt === MAX_ATTEMPTS) break;

      const delay = schemaFailure
        ? 0
        : Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** (attempt - 1));
      logger.warn('Gemini call failed; retrying', {
        surface: args.surface,
        attempt,
        delay,
        error: error instanceof Error ? error.message : String(error),
      });
      await sleep(delay);
    }
  }

  logger.error('Gemini call failed after all attempts', {
    surface: args.surface,
    attempts: MAX_ATTEMPTS,
    error: lastError instanceof Error ? lastError.message : String(lastError),
  });
  throw lastError;
}

/** Remove a ```json … ``` wrapper if the model added one. */
export function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('```')) return trimmed;
  return trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}
