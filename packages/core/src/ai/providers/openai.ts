/**
 * OpenAI client and bounded JSON invocation — for the two student tutors ONLY.
 *
 * The topic tutor and the Pink-card tutor run here; grading, doubt solving,
 * paper extraction, TEAM drafting and content reading stay on Gemini
 * (`./gemini.ts`). A new surface goes on Gemini unless that decision is made
 * again, deliberately.
 *
 * The contract mirrors `generateJson()` in `./gemini.ts`, tightened for a
 * surface a student is sitting in front of:
 *
 * - The caller clamps input before building the prompt; this module only sends.
 * - Output is capped by `max_completion_tokens`, which on a reasoning model
 *   covers the reasoning tokens too — so reasoning effort is pinned low.
 * - Every attempt carries its own `AbortSignal.timeout`, and the SDK's internal
 *   retry loop is switched off (`maxRetries: 0`) so the ladder below is the only
 *   one. Two nested ladders is how a "3 attempts" budget silently becomes nine.
 * - Transient failures (timeout/network, 429, any 5xx) retry with exponential
 *   backoff. `insufficient_quota` is a spent balance, not congestion: it is
 *   never retried and surfaces as `OpenAiQuotaExhausted`.
 * - Structured Outputs (`json_schema`, `strict: true`) constrain the shape, and
 *   the result is still Zod-validated. A malformed or truncated body earns one
 *   immediate re-roll, not the transient budget.
 * - A refusal (`message.refusal`, or a content-filter stop) is returned as such,
 *   never retried — the caller maps it to its fixed refusal string.
 */

import OpenAI, { APIError } from 'openai';
import { z } from 'zod';
import { env, logger } from '@cwy/config';
import { AiNotConfigured, AiQuotaExhausted } from './errors';

/** A tutor turn is 2–4 sentences; this leaves room for low-effort reasoning. */
const TUTOR_MAX_COMPLETION_TOKENS = 2_048;
/** Three tries at 1s → 2s backoff: a student waits ~1.5 minutes at the very worst. */
const MAX_ATTEMPTS = 3;
const MAX_SCHEMA_RETRIES = 1;
const ATTEMPT_TIMEOUT_MS = 30_000;
const BACKOFF_MIN_MS = 1_000;
const BACKOFF_MAX_MS = 4_000;

/** Thrown when a tutor is used without `OPENAI_API_KEY` configured. */
export class OpenAiNotConfigured extends AiNotConfigured {
  constructor() {
    super('openai', 'OPENAI_API_KEY is not configured.');
    this.name = 'OpenAiNotConfigured';
  }
}

/** Thrown when the OpenAI account's quota or credit is spent — never retried. */
export class OpenAiQuotaExhausted extends AiQuotaExhausted {
  constructor(message: string) {
    super('openai', message);
    this.name = 'OpenAiQuotaExhausted';
  }
}

let client: OpenAI | null = null;

/** Lazy so importing this module never requires a key or opens a socket. */
function getClient(): OpenAI {
  if (!env.OPENAI_API_KEY) throw new OpenAiNotConfigured();
  client ??= new OpenAI({
    apiKey: env.OPENAI_API_KEY,
    maxRetries: 0,
    timeout: ATTEMPT_TIMEOUT_MS,
  });
  return client;
}

export function isOpenAiConfigured(): boolean {
  return Boolean(env.OPENAI_API_KEY);
}

/**
 * A strict Structured Outputs schema. Strict mode rejects a schema unless every
 * property is listed in `required` and `additionalProperties` is false, so the
 * Gemini-side JSON Schemas (which leave fields optional) cannot be reused.
 */
export interface OpenAiStrictJsonSchema {
  /** a-z, A-Z, 0-9, underscores and dashes; at most 64 characters. */
  name: string;
  schema: Record<string, unknown>;
}

export interface OpenAiJsonArgs<T> {
  system: string;
  user: string;
  /** What actually validates the output. */
  schema: z.ZodType<T>;
  /** What constrains the model. */
  jsonSchema: OpenAiStrictJsonSchema;
  /** Defaults to `OPENAI_TUTOR_MODEL`. */
  model?: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
  /** Labels log lines only. */
  surface?: string;
}

export type OpenAiJsonResult<T> = { refused: false; value: T } | { refused: true; refusal: string };

/** A body that parsed as nothing usable. One re-roll, then give up. */
class MalformedOutput extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MalformedOutput';
  }
}

function isQuotaError(error: unknown): boolean {
  if (error instanceof APIError) {
    if (error.code === 'insufficient_quota' || error.type === 'insufficient_quota') return true;
  }
  const text = error instanceof Error ? error.message : String(error);
  return text.includes('insufficient_quota');
}

/**
 * True when another try could help. An `APIError` with no status is a
 * connection failure, a timeout or our own abort; anything that is not an
 * `APIError` at all is unclassifiable and treated the same way, as Gemini does.
 * A non-429 4xx is a bad request or a bad key and would fail identically.
 */
function isRetryable(error: unknown): boolean {
  if (error instanceof AiNotConfigured) return false;
  if (isQuotaError(error)) return false;
  if (!(error instanceof APIError)) return true;
  const status = error.status;
  if (status === undefined) return true;
  return status === 429 || (status >= 500 && status < 600);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** One attempt, hard-capped by its own abort signal. */
async function attempt<T>(args: OpenAiJsonArgs<T>): Promise<OpenAiJsonResult<T>> {
  const timeoutMs = args.timeoutMs ?? ATTEMPT_TIMEOUT_MS;
  const completion = await getClient().chat.completions.create(
    {
      model: args.model ?? env.OPENAI_TUTOR_MODEL,
      messages: [
        { role: 'system', content: args.system },
        { role: 'user', content: args.user },
      ],
      max_completion_tokens: args.maxOutputTokens ?? TUTOR_MAX_COMPLETION_TOKENS,
      reasoning_effort: 'low',
      response_format: {
        type: 'json_schema',
        json_schema: { name: args.jsonSchema.name, schema: args.jsonSchema.schema, strict: true },
      },
    },
    { signal: AbortSignal.timeout(timeoutMs), timeout: timeoutMs, maxRetries: 0 },
  );

  const choice = completion.choices[0];
  const message = choice?.message;
  if (message?.refusal) return { refused: true, refusal: message.refusal };
  if (choice?.finish_reason === 'content_filter') {
    return { refused: true, refusal: 'content_filter' };
  }
  // A length stop truncates the JSON mid-object; parsing it would fail anyway,
  // but naming it makes the log line say why.
  if (choice?.finish_reason === 'length') {
    throw new MalformedOutput('OpenAI response hit the output-token cap.');
  }
  const raw = message?.content;
  if (!raw) throw new MalformedOutput('OpenAI returned an empty response.');

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new MalformedOutput('OpenAI returned unparseable JSON.');
  }
  return { refused: false, value: args.schema.parse(parsed) };
}

/** Generate a JSON object under the bounded retry ladder, and validate it. */
export async function generateOpenAiJson<T>(args: OpenAiJsonArgs<T>): Promise<OpenAiJsonResult<T>> {
  let lastError: unknown;
  let schemaRetries = 0;

  for (let tryNo = 1; tryNo <= MAX_ATTEMPTS; tryNo += 1) {
    try {
      return await attempt(args);
    } catch (error) {
      lastError = error;

      if (isQuotaError(error)) {
        logger.error('OpenAI quota exhausted', { surface: args.surface });
        throw new OpenAiQuotaExhausted(
          'The OpenAI account has no remaining quota. Top up billing or use a key ' +
            'with remaining credit, then retry.',
        );
      }

      const schemaFailure = error instanceof z.ZodError || error instanceof MalformedOutput;
      if (schemaFailure) schemaRetries += 1;

      const retryable = schemaFailure ? schemaRetries <= MAX_SCHEMA_RETRIES : isRetryable(error);
      if (!retryable || tryNo === MAX_ATTEMPTS) break;

      const delay = schemaFailure ? 0 : Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** (tryNo - 1));
      logger.warn('OpenAI call failed; retrying', {
        surface: args.surface,
        attempt: tryNo,
        delay,
        error: error instanceof Error ? error.message : String(error),
      });
      await sleep(delay);
    }
  }

  logger.error('OpenAI call failed', {
    surface: args.surface,
    error: lastError instanceof Error ? lastError.message : String(lastError),
  });
  throw lastError;
}
