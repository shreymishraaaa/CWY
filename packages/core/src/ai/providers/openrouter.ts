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
export const PAPER_MAX_OUTPUT_TOKENS = 65_536;
export const MULTIMODAL_TIMEOUT_MS = 120_000;
export const PAPER_BUDGET_MS = 600_000;
const ATTEMPT_TIMEOUT_MS = 60_000;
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
  responseJsonSchema?: Record<string, unknown>;
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  model?: string;
  maxOutputTokens?: number;
  reasoningEffort?: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  timeoutMs?: number;
  deadline?: number;
  images?: AiMedia[];
  imageLabels?: readonly string[];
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

export async function generateOpenRouterJson<T>(
  args: GenerateJsonArgs<T>,
): Promise<OpenRouterJsonResult<T>> {
  return withRetryLadder(args, () => attempt(args));
}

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

export async function generateJson<T>(args: GenerateJsonArgs<T>): Promise<T> {
  const result = await generateOpenRouterJson(args);
  if (result.refused) throw new OpenRouterRefused();
  return result.value;
}

const IMAGE_MAX_OUTPUT_TOKENS = 4_096;

export interface GenerateImageArgs {
  system: string;
  user: string;
  images?: AiMedia[];
  model?: string;
  timeoutMs?: number;
  deadline?: number;
  surface?: string;
}

type OpenRouterImageResult = { refused: false; image: AiMedia } | { refused: true };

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
  const message = choice?.message as
    { refusal?: string | null; images?: { image_url?: { url?: unknown } }[] } | undefined;
  if (message?.refusal || choice?.finish_reason === 'content_filter') return { refused: true };
  const image = imageFromDataUrl(message?.images?.[0]?.image_url?.url);
  if (!image) throw new MalformedOutput('OpenRouter returned no picture.');
  return { refused: false, image };
}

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
