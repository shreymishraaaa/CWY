/**
 * The single AI gateway. Model families vary by surface, but credentials,
 * multimodal encoding, validation and the bounded retry ladder live here.
 * The OpenAI SDK is only an HTTP client for OpenRouter's compatible API.
 */
import OpenAI, { APIError } from 'openai';
import type {
  ChatCompletionContentPart,
  ChatCompletionCreateParamsNonStreaming,
} from 'openai/resources/chat/completions';
import { z } from 'zod';
import { env, logger } from '@cwy/config';
import { TUTOR_AI_LIMITS } from '@cwy/config/contracts';
import { AiNotConfigured, AiQuotaExhausted } from './errors';

export const DEFAULT_MAX_OUTPUT_TOKENS = 2_048;
// The model's own ceiling, so a long paper is never cut short by a cap of ours.
// Its thinking counts against this too: a 38-question paper spent 12.7k of it.
export const PAPER_MAX_OUTPUT_TOKENS = 65_536;
export const MULTIMODAL_TIMEOUT_MS = 120_000;
// One paper's whole extraction, retries included. That 38-question paper took
// 167s at ~150 output tokens a second, so filling the cap above takes 7–10
// minutes. Past that a retry only bills another attempt that ends the same way,
// while the serial extract queue holds every other upload behind it.
export const PAPER_BUDGET_MS = 600_000;
const ATTEMPT_TIMEOUT_MS = 60_000;
// Less than this left before a deadline is not worth a paid attempt.
const MIN_ATTEMPT_MS = 15_000;
const MAX_SCHEMA_RETRIES = 1;

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

export class OpenRouterNotConfigured extends AiNotConfigured {
  constructor(message = 'OPENROUTER_API_KEY is not configured.') {
    super('openrouter', message);
    this.name = 'OpenRouterNotConfigured';
  }
}

const KEY_REJECTED =
  'OpenRouter rejected OPENROUTER_API_KEY (401) — it is mistyped, revoked, or its account was deleted ("User not found"). Every AI call fails until a working key is set.';

/**
 * OpenRouter refused the key itself. Nothing a retry or another minute fixes,
 * so to every surface it is the same as having no key — a subclass of
 * `OpenRouterNotConfigured`, which each route already answers with "not
 * available" — and to an operator it says which. Left unclassified, a dead
 * staging key once failed every paper upload as "the AI could not read this
 * paper — try again in a few minutes", which no retry could ever fix.
 */
export class OpenRouterKeyRejected extends OpenRouterNotConfigured {
  constructor() {
    super(KEY_REJECTED);
    this.name = 'OpenRouterKeyRejected';
  }
}

export class OpenRouterQuotaExhausted extends AiQuotaExhausted {
  constructor() {
    super('openrouter', 'OpenRouter credit or key budget is exhausted. Check OpenRouter billing.');
    this.name = 'OpenRouterQuotaExhausted';
  }
}

/** Refusals must not spend the retry budget or become a fabricated answer. */
export class OpenRouterRefused extends Error {
  constructor() {
    super('The model refused this request.');
    this.name = 'OpenRouterRefused';
  }
}

let client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();
  client ??= new OpenAI({
    apiKey: env.OPENROUTER_API_KEY,
    baseURL: OPENROUTER_BASE_URL,
    maxRetries: 0,
    timeout: ATTEMPT_TIMEOUT_MS,
  });
  return client;
}

export function isOpenRouterConfigured(): boolean {
  return Boolean(env.OPENROUTER_API_KEY);
}

/**
 * Ask OpenRouter, once at start-up, whether it knows the configured key — the
 * AI counterpart of the API's `checkMailSender`. A rejected key is otherwise
 * found by the first teacher whose upload fails. Logged, never thrown: the
 * process still serves everything that needs no AI.
 */
export async function checkOpenRouterKey(): Promise<void> {
  if (!isOpenRouterConfigured()) {
    logger.warn('OPENROUTER_API_KEY is not set — every AI feature is off.');
    return;
  }
  try {
    const res = await fetch(`${OPENROUTER_BASE_URL}/key`, {
      headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401) {
      logger.error(KEY_REJECTED);
      return;
    }
    if (!res.ok) {
      logger.warn('Could not check the OpenRouter key', { status: res.status });
      return;
    }
    const { data } = (await res.json()) as { data?: { limit_remaining?: number | null } };
    // Null is a key with no spending cap.
    const remaining = data?.limit_remaining ?? null;
    if (remaining !== null && remaining <= 0) {
      logger.error('The OpenRouter key has spent its limit — every AI call will be refused.');
      return;
    }
    logger.info('OpenRouter key accepted', { limitRemaining: remaining });
  } catch (err) {
    logger.warn('Could not check the OpenRouter key', { err: (err as Error).message });
  }
}

export interface AiMedia {
  data: Buffer | Uint8Array;
  mimeType: string;
}

export interface GenerateJsonArgs<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  /** General schemas preserve the optional properties used by Gemini surfaces. */
  responseJsonSchema?: Record<string, unknown>;
  /** Strict schemas list every property in required and disallow additional ones. */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  model?: string;
  maxOutputTokens?: number;
  reasoningEffort?: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  timeoutMs?: number;
  /**
   * Epoch ms the whole ladder ends by: each attempt is cut to the time left,
   * and none starts with less than `MIN_ATTEMPT_MS` of it.
   */
  deadline?: number;
  images?: AiMedia[];
  /**
   * A label sent just before each image, in the same order — what that image
   * is ("Page 2 of 3"), so a model shown several cannot take them out of order.
   */
  imageLabels?: readonly string[];
  /** Tutors keep their existing three-attempt, 30s-per-attempt budget. */
  interactive?: boolean;
  surface?: string;
}

export type OpenRouterJsonResult<T> =
  { refused: false; value: T } | { refused: true; refusal: string };

class MalformedOutput extends Error {}
class UnsupportedMedia extends Error {}

function isQuotaError(error: unknown): boolean {
  if (error instanceof APIError) {
    if (error.status === 402) return true;
    if (error.code === 'insufficient_quota' || error.type === 'insufficient_quota') return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  // "Key limit exceeded (total limit)" is OpenRouter's 403 for a key that has
  // spent the cap set on it. Matched on its words, not its status: a 403 is
  // also a moderation refusal, which is not a spent budget.
  return /insufficient_quota|insufficient_credits|PerDay|free_tier_requests|key limit exceeded/i.test(
    message,
  );
}

function isRetryable(error: unknown): boolean {
  if (error instanceof AiNotConfigured || error instanceof UnsupportedMedia) return false;
  if (isQuotaError(error)) return false;
  if (!(error instanceof APIError) || error.status === undefined) return true;
  return error.status === 429 || (error.status >= 500 && error.status < 600);
}

/** The user turn: each attachment (after its label, when it has one), then the text. */
export function userContent(args: {
  user: string;
  images?: AiMedia[];
  imageLabels?: readonly string[];
}): string | ChatCompletionContentPart[] {
  if (!args.images?.length) return args.user;
  const parts: ChatCompletionContentPart[] = args.images.flatMap((media, index) => {
    const url = `data:${media.mimeType};base64,${Buffer.from(media.data).toString('base64')}`;
    const label = args.imageLabels?.[index]?.trim();
    const labelled: ChatCompletionContentPart[] = label ? [{ type: 'text', text: label }] : [];
    if (media.mimeType === 'application/pdf') {
      return [
        ...labelled,
        { type: 'file', file: { filename: `document-${index + 1}.pdf`, file_data: url } },
      ];
    }
    if (media.mimeType.startsWith('image/')) {
      return [...labelled, { type: 'image_url', image_url: { url } }];
    }
    throw new UnsupportedMedia(`Unsupported AI input type: ${media.mimeType}`);
  });
  return [...parts, { type: 'text', text: args.user }];
}

type OpenRouterRequest = ChatCompletionCreateParamsNonStreaming & {
  provider: { require_parameters: true };
  reasoning?: { effort: NonNullable<GenerateJsonArgs<unknown>['reasoningEffort']>; exclude: true };
  plugins?: Array<{ id: 'file-parser'; pdf: { engine: 'native' } }>;
};

async function attempt<T>(args: GenerateJsonArgs<T>): Promise<OpenRouterJsonResult<T>> {
  const sdk = getClient();
  const cap =
    args.timeoutMs ?? (args.interactive ? TUTOR_AI_LIMITS.attemptTimeoutMs : ATTEMPT_TIMEOUT_MS);
  const timeoutMs = args.deadline === undefined ? cap : Math.min(cap, args.deadline - Date.now());
  const jsonSchema = args.jsonSchema?.schema ?? args.responseJsonSchema;
  const body: OpenRouterRequest = {
    model: args.model ?? env.OPENROUTER_MODEL,
    messages: [
      { role: 'system', content: args.system },
      { role: 'user', content: userContent(args) },
    ],
    max_tokens: args.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    provider: { require_parameters: true },
    ...(args.reasoningEffort ? { reasoning: { effort: args.reasoningEffort, exclude: true } } : {}),
    // Preserve the model's native view of page layout and diagrams. Do not
    // silently switch a scanned paper to a separate text-only OCR service.
    ...(args.images?.some((media) => media.mimeType === 'application/pdf')
      ? { plugins: [{ id: 'file-parser', pdf: { engine: 'native' } }] }
      : {}),
    response_format: jsonSchema
      ? {
          type: 'json_schema',
          json_schema: {
            name: args.jsonSchema?.name ?? 'response',
            schema: jsonSchema,
            strict: Boolean(args.jsonSchema),
          },
        }
      : { type: 'json_object' },
  };
  const completion = await sdk.chat.completions.create(body, {
    signal: AbortSignal.timeout(timeoutMs),
    timeout: timeoutMs,
    maxRetries: 0,
  });

  throwEnvelopeError(completion);
  const choice = completion.choices?.[0];
  const message = choice?.message;
  if (message?.refusal) return { refused: true, refusal: message.refusal };
  if (choice?.finish_reason === 'content_filter')
    return { refused: true, refusal: 'content_filter' };
  if (choice?.finish_reason === 'length') {
    throw new MalformedOutput('OpenRouter response hit the output-token cap.');
  }
  if (!message?.content) throw new MalformedOutput('OpenRouter returned an empty response.');

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(message.content));
  } catch {
    throw new MalformedOutput('OpenRouter returned unparseable JSON.');
  }
  return { refused: false, value: args.schema.parse(parsed) };
}

/**
 * OpenRouter can report an upstream failure in a successful HTTP response.
 * Classify that error exactly like an HTTP failure instead of parsing it.
 */
function throwEnvelopeError(completion: unknown): void {
  const envelope = completion as {
    error?: { code?: number; message?: string; metadata?: unknown };
  };
  if (envelope.error) {
    throw APIError.generate(
      envelope.error.code,
      { error: envelope.error },
      envelope.error.message,
      new Headers(),
    );
  }
}

/** No SDK retries: this is the only retry ladder, including schema re-rolls. */
export async function generateOpenRouterJson<T>(
  args: GenerateJsonArgs<T>,
): Promise<OpenRouterJsonResult<T>> {
  return withRetryLadder(args, () => attempt(args));
}

/**
 * The one retry ladder, for every kind of call: a quota error is never
 * retried, a malformed answer is re-rolled once, a transient failure backs
 * off 1/2/4/8s, and no attempt starts too close to the deadline to finish.
 */
async function withRetryLadder<R>(
  args: { deadline?: number; interactive?: boolean; surface?: string },
  call: () => Promise<R>,
): Promise<R> {
  let lastError: unknown;
  let schemaRetries = 0;
  const maxAttempts = args.interactive ? TUTOR_AI_LIMITS.maxAttempts : 4;
  for (let tryNo = 1; tryNo <= maxAttempts; tryNo += 1) {
    if (args.deadline !== undefined && args.deadline - Date.now() < MIN_ATTEMPT_MS) {
      lastError ??= new Error('No time was left before this call’s deadline.');
      break;
    }
    try {
      return await call();
    } catch (error) {
      lastError = error;
      if (error instanceof APIError && error.status === 401) {
        logger.error(KEY_REJECTED, { surface: args.surface });
        throw new OpenRouterKeyRejected();
      }
      if (isQuotaError(error)) {
        logger.error('OpenRouter credit or quota exhausted', { surface: args.surface });
        throw new OpenRouterQuotaExhausted();
      }
      const schemaFailure = error instanceof z.ZodError || error instanceof MalformedOutput;
      if (schemaFailure) schemaRetries += 1;
      const retryable = schemaFailure ? schemaRetries <= MAX_SCHEMA_RETRIES : isRetryable(error);
      if (!retryable || tryNo === maxAttempts) break;
      const delay = schemaFailure ? 0 : Math.min(8_000, 1_000 * 2 ** (tryNo - 1));
      logger.warn('OpenRouter call failed; retrying', {
        surface: args.surface,
        attempt: tryNo,
        delay,
        error: error instanceof Error ? error.message : String(error),
      });
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  logger.error('OpenRouter call failed', {
    surface: args.surface,
    error: lastError instanceof Error ? lastError.message : String(lastError),
  });
  throw lastError;
}

/** Non-chat surfaces require a validated object; a refusal is a failed call. */
export async function generateJson<T>(args: GenerateJsonArgs<T>): Promise<T> {
  const result = await generateOpenRouterJson(args);
  if (result.refused) throw new OpenRouterRefused();
  return result.value;
}

/** One picture is ~1,100 output tokens; this leaves room for a line of text beside it. */
const IMAGE_MAX_OUTPUT_TOKENS = 4_096;

export interface GenerateImageArgs {
  system: string;
  user: string;
  /** Pictures to draw from — a figure whose style the new one should follow. */
  images?: AiMedia[];
  model?: string;
  timeoutMs?: number;
  deadline?: number;
  surface?: string;
}

type OpenRouterImageResult = { refused: false; image: AiMedia } | { refused: true };

/** A `data:image/…;base64,…` URL as bytes, or null when it is not one. */
export function imageFromDataUrl(url: unknown): AiMedia | null {
  if (typeof url !== 'string') return null;
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(url);
  if (!match) return null;
  const data = Buffer.from(match[2]!, 'base64');
  return data.length ? { data, mimeType: match[1]!.toLowerCase() } : null;
}

async function imageAttempt(args: GenerateImageArgs): Promise<OpenRouterImageResult> {
  const sdk = getClient();
  const cap = args.timeoutMs ?? ATTEMPT_TIMEOUT_MS;
  const timeoutMs = args.deadline === undefined ? cap : Math.min(cap, args.deadline - Date.now());
  // `modalities: ['image']` is OpenRouter's, not in the SDK's types.
  const body = {
    model: args.model ?? env.OPENROUTER_IMAGE_MODEL,
    messages: [
      { role: 'system', content: args.system },
      { role: 'user', content: userContent(args) },
    ],
    modalities: ['image', 'text'],
    max_tokens: IMAGE_MAX_OUTPUT_TOKENS,
    provider: { require_parameters: true },
  } as unknown as ChatCompletionCreateParamsNonStreaming;
  const completion = await sdk.chat.completions.create(body, {
    signal: AbortSignal.timeout(timeoutMs),
    timeout: timeoutMs,
    maxRetries: 0,
  });
  throwEnvelopeError(completion);
  const choice = completion.choices?.[0];
  // The picture comes back as `message.images`, also OpenRouter's own field.
  const message = choice?.message as
    { refusal?: string | null; images?: { image_url?: { url?: unknown } }[] } | undefined;
  if (message?.refusal || choice?.finish_reason === 'content_filter') return { refused: true };
  const image = imageFromDataUrl(message?.images?.[0]?.image_url?.url);
  if (!image) throw new MalformedOutput('OpenRouter returned no picture.');
  return { refused: false, image };
}

/**
 * One picture, drawn by the image model (`OPENROUTER_IMAGE_MODEL`), through
 * the same ladder as every other call. A refusal is a failed call: the
 * caller has nothing to show.
 */
export async function generateImage(args: GenerateImageArgs): Promise<AiMedia> {
  const result = await withRetryLadder(args, () => imageAttempt(args));
  if (result.refused) throw new OpenRouterRefused();
  return result.image;
}

export function stripJsonFence(text: string): string {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}
