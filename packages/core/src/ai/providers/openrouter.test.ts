/**
 * The OpenRouter provider's bounded-call contract, with the SDK mocked out.
 *
 * What is asserted is the retry ladder, not the model: a spent balance is never
 * retried, congestion is retried a finite number of times, a malformed body
 * earns exactly one re-roll, and a refusal comes back as a refusal.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { APIConnectionError, APIError } from 'openai';

const { create, constructed, env, logger } = vi.hoisted(() => ({
  create: vi.fn(),
  constructed: [] as unknown[],
  env: {
    OPENROUTER_API_KEY: 'sk-test' as string | undefined,
    OPENROUTER_MODEL: 'google/gemini-3.6-flash',
    OPENROUTER_IMAGE_MODEL: 'google/gemini-3.1-flash-image',
  },
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('@cwy/config', () => ({ env, logger }));

vi.mock('openai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('openai')>();
  class FakeOpenAI {
    chat = { completions: { create } };
    constructor(options: unknown) {
      constructed.push(options);
    }
  }
  return { ...actual, default: FakeOpenAI };
});

import {
  checkOpenRouterKey,
  generateImage,
  generateJson,
  imageFromDataUrl,
  OpenRouterRefused,
  generateOpenRouterJson,
  OpenRouterKeyRejected,
  OpenRouterNotConfigured,
  OpenRouterQuotaExhausted,
  userContent,
} from './openrouter';
import { AiNotConfigured, AiQuotaExhausted } from './errors';

const schema = z.object({ tutorMessage: z.string(), suggestScaffold: z.boolean() });
const args = {
  system: 'system text',
  user: 'user text',
  schema,
  jsonSchema: {
    name: 'tutor_reply',
    schema: {
      type: 'object',
      properties: { tutorMessage: { type: 'string' }, suggestScaffold: { type: 'boolean' } },
      required: ['tutorMessage', 'suggestScaffold'],
      additionalProperties: false,
    },
  },
  model: 'openai/gpt-6-astra',
  interactive: true,
  reasoningEffort: 'medium' as const,
  surface: 'tutor',
};

function completion(content: string | null, extra: Record<string, unknown> = {}) {
  return {
    choices: [
      { finish_reason: 'stop', message: { role: 'assistant', content, refusal: null, ...extra } },
    ],
  };
}

const okBody = JSON.stringify({ tutorMessage: 'What do you notice?', suggestScaffold: false });

const httpError = (status: number, error: Record<string, unknown> = {}) =>
  APIError.generate(status, { error: { message: 'boom', ...error } }, undefined, new Headers());

/** Run a call to completion with the backoff sleeps fast-forwarded. */
async function settle<T>(promise: Promise<T>): Promise<{ value?: T; error?: unknown }> {
  const settled = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  return settled;
}

beforeEach(() => {
  vi.useFakeTimers();
  create.mockReset();
  env.OPENROUTER_API_KEY = 'sk-test';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('generateOpenRouterJson', () => {
  it('constructs no client at import time', () => {
    expect(constructed).toHaveLength(0);
  });

  it('sends a strict json_schema request with capped output and no SDK retries', async () => {
    create.mockResolvedValueOnce(completion(okBody));

    const result = await settle(generateOpenRouterJson(args));

    expect(result.value).toEqual({
      refused: false,
      value: { tutorMessage: 'What do you notice?', suggestScaffold: false },
    });
    expect(constructed).toHaveLength(1);
    expect(constructed[0]).toMatchObject({
      apiKey: 'sk-test',
      baseURL: 'https://openrouter.ai/api/v1',
      maxRetries: 0,
    });

    const [body, options] = create.mock.calls[0]!;
    expect(body).toMatchObject({
      model: 'openai/gpt-6-astra',
      messages: [
        { role: 'system', content: 'system text' },
        { role: 'user', content: 'user text' },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'tutor_reply', strict: true },
      },
    });
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(options.maxRetries).toBe(0);
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('returns a refusal as a refusal, without retrying', async () => {
    create.mockResolvedValue(completion(null, { refusal: "I can't help with that." }));

    const result = await settle(generateOpenRouterJson(args));

    expect(result.value).toEqual({ refused: true, refusal: "I can't help with that." });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('treats a content-filter stop as a refusal', async () => {
    create.mockResolvedValue({
      choices: [{ finish_reason: 'content_filter', message: { content: null, refusal: null } }],
    });

    const result = await settle(generateOpenRouterJson(args));

    expect(result.value).toMatchObject({ refused: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('never retries insufficient_quota, and throws the provider-neutral quota error', async () => {
    create.mockRejectedValue(
      httpError(429, { code: 'insufficient_quota', type: 'insufficient_quota' }),
    );

    const result = await settle(generateOpenRouterJson(args));

    expect(result.error).toBeInstanceOf(OpenRouterQuotaExhausted);
    expect(result.error).toBeInstanceOf(AiQuotaExhausted);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('retries a rate-limit 429 and succeeds', async () => {
    create
      .mockRejectedValueOnce(httpError(429, { code: 'rate_limit_exceeded' }))
      .mockResolvedValueOnce(completion(okBody));

    const result = await settle(generateOpenRouterJson(args));

    expect(result.value).toMatchObject({ refused: false });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('retries a connection failure or timeout', async () => {
    create
      .mockRejectedValueOnce(new APIConnectionError({ message: 'socket hang up' }))
      .mockResolvedValueOnce(completion(okBody));

    const result = await settle(generateOpenRouterJson(args));

    expect(result.value).toMatchObject({ refused: false });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('gives up on a persistent 5xx after a finite number of attempts', async () => {
    create.mockRejectedValue(httpError(503));

    const result = await settle(generateOpenRouterJson(args));

    expect(result.error).toBeInstanceOf(APIError);
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 400', async () => {
    create.mockRejectedValue(httpError(400));

    const result = await settle(generateOpenRouterJson(args));

    expect(result.error).toBeInstanceOf(APIError);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('re-rolls a schema-invalid body exactly once', async () => {
    create
      .mockResolvedValueOnce(completion(JSON.stringify({ tutorMessage: 42 })))
      .mockResolvedValueOnce(completion(okBody));

    const result = await settle(generateOpenRouterJson(args));

    expect(result.value).toMatchObject({ refused: false });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('stops after one re-roll when the body stays malformed', async () => {
    create.mockResolvedValue(completion('{"tutorMessage": "unterminated'));

    const result = await settle(generateOpenRouterJson(args));

    expect(result.error).toBeInstanceOf(Error);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('treats a length-truncated body as malformed, not as success', async () => {
    create.mockResolvedValue({
      choices: [
        { finish_reason: 'length', message: { content: '{"tutorMessage":"Wh', refusal: null } },
      ],
    });

    const result = await settle(generateOpenRouterJson(args));

    expect(result.error).toBeInstanceOf(Error);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('fails fast without a key, and never reaches the SDK', async () => {
    env.OPENROUTER_API_KEY = undefined;

    const result = await settle(generateOpenRouterJson(args));

    expect(result.error).toBeInstanceOf(OpenRouterNotConfigured);
    expect(result.error).toBeInstanceOf(AiNotConfigured);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('OpenRouter multimodal and gateway failures', () => {
  it('uses the configured general model and native PDF processing', async () => {
    create.mockResolvedValueOnce(completion(okBody));
    const result = await settle(
      generateJson({
        system: 'Read the paper',
        user: 'Extract the questions',
        schema,
        responseJsonSchema: args.jsonSchema.schema,
        images: [{ data: Buffer.from('%PDF-test'), mimeType: 'application/pdf' }],
        maxOutputTokens: 32768,
        timeoutMs: 180000,
      }),
    );
    expect(result.value).toMatchObject({ tutorMessage: 'What do you notice?' });
    const [body, options] = create.mock.calls[0]!;
    expect(body.model).toBe('google/gemini-3.6-flash');
    expect(body.max_tokens).toBe(32768);
    expect(body.plugins).toEqual([{ id: 'file-parser', pdf: { engine: 'native' } }]);
    expect(body.provider).toEqual({ require_parameters: true });
    expect(body.messages[1].content[0]).toEqual({
      type: 'file',
      file: { filename: 'document-1.pdf', file_data: 'data:application/pdf;base64,JVBERi10ZXN0' },
    });
    expect(body.response_format.json_schema.strict).toBe(false);
    expect(options.timeout).toBe(180000);
  });

  it('encodes images as image_url parts and uses OpenRouter reasoning controls', async () => {
    create.mockResolvedValueOnce(completion(okBody));
    await settle(
      generateOpenRouterJson({
        ...args,
        images: [{ data: new Uint8Array([1, 2, 3]), mimeType: 'image/png' }],
      }),
    );
    const [body] = create.mock.calls[0]!;
    expect(body.messages[1].content).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } },
      { type: 'text', text: 'user text' },
    ]);
    expect(body.reasoning).toEqual({ effort: 'medium', exclude: true });
    expect(body.plugins).toBeUndefined();
  });

  it('does not retry HTTP 403', async () => {
    create.mockRejectedValue(httpError(403));
    expect((await settle(generateOpenRouterJson(args))).error).toBeInstanceOf(APIError);
    expect(create).toHaveBeenCalledTimes(1);
  });

  // As staging answered for days once its key's account was gone: every
  // upload said "try again in a few minutes", which no retry could fix.
  it('reads a rejected key (401) as no working key, and never retries it', async () => {
    create.mockRejectedValue(httpError(401, { message: 'User not found.' }));
    const { error } = await settle(generateOpenRouterJson(args));
    expect(error).toBeInstanceOf(OpenRouterKeyRejected);
    // Every route already answers these with "not available".
    expect(error).toBeInstanceOf(OpenRouterNotConfigured);
    expect(error).toBeInstanceOf(AiNotConfigured);
    expect(create).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('rejected OPENROUTER_API_KEY'),
      expect.objectContaining({ surface: 'tutor' }),
    );
  });

  it('does not retry spent OpenRouter credit (402)', async () => {
    create.mockRejectedValue(httpError(402));
    expect((await settle(generateOpenRouterJson(args))).error).toBeInstanceOf(AiQuotaExhausted);
    expect(create).toHaveBeenCalledTimes(1);
  });

  // As a local key answered once it had spent its cap: every AI surface then
  // failed as if it might work in a few minutes.
  it('does not retry a key that has spent its OpenRouter limit (403)', async () => {
    create.mockRejectedValue(
      httpError(403, {
        message: 'Key limit exceeded (total limit). $52.13 of $50.00 used; does not reset.',
      }),
    );
    expect((await settle(generateOpenRouterJson(args))).error).toBeInstanceOf(AiQuotaExhausted);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('does not read any other 403 as a spent limit', async () => {
    create.mockRejectedValue(httpError(403, { message: 'Input flagged by moderation' }));
    const { error } = await settle(generateOpenRouterJson(args));
    expect(error).toBeInstanceOf(APIError);
    expect(error).not.toBeInstanceOf(AiQuotaExhausted);
  });

  it('classifies a quota error inside HTTP 200 without retrying', async () => {
    create.mockResolvedValue({ error: { code: 402, message: 'Insufficient credits' } });
    expect((await settle(generateOpenRouterJson(args))).error).toBeInstanceOf(AiQuotaExhausted);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('retries a server error inside HTTP 200', async () => {
    create
      .mockResolvedValueOnce({ error: { code: 502, message: 'Upstream failed' } })
      .mockResolvedValueOnce(completion(okBody));
    expect((await settle(generateOpenRouterJson(args))).value).toMatchObject({ refused: false });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('keeps the four-attempt budget for non-interactive surfaces', async () => {
    create.mockRejectedValue(httpError(503));
    await settle(generateJson({ ...args, interactive: false }));
    expect(create).toHaveBeenCalledTimes(4);
  });

  it('cuts an attempt to the time left before its deadline', async () => {
    create.mockResolvedValueOnce(completion(okBody));
    const paper = { ...args, interactive: false, timeoutMs: 600_000 };
    await settle(generateJson({ ...paper, deadline: Date.now() + 90_000 }));
    expect(create.mock.calls[0]![1].timeout).toBe(90_000);
  });

  it('starts no retry that the deadline leaves too little time for', async () => {
    // The first attempt spends 80 of the 90 seconds before failing transiently.
    create.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 80_000);
      throw httpError(503);
    });
    const deadline = Date.now() + 90_000;
    const result = await settle(generateJson({ ...args, interactive: false, deadline }));
    expect(result.error).toBeInstanceOf(APIError);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('starts no call at all with too little time left', async () => {
    const result = await settle(generateJson({ ...args, deadline: Date.now() + 5_000 }));
    expect(result.error).toBeInstanceOf(Error);
    expect(create).not.toHaveBeenCalled();
  });

  it('turns a non-chat refusal into a failure without retrying', async () => {
    create.mockResolvedValue(completion(null, { refusal: 'No.' }));
    expect((await settle(generateJson(args))).error).toBeInstanceOf(OpenRouterRefused);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('accepts fenced JSON but rejects an unsupported media type before the SDK', async () => {
    create.mockResolvedValueOnce(completion('```json\n' + okBody + '\n```'));
    expect((await settle(generateJson(args))).value).toMatchObject({ suggestScaffold: false });
    create.mockClear();
    const result = await settle(
      generateJson({
        ...args,
        images: [{ data: Buffer.from('text'), mimeType: 'application/octet-stream' }],
      }),
    );
    expect(result.error).toBeInstanceOf(Error);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('generateImage', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
  const drawn = (url: unknown = dataUrl) =>
    completion('', { images: [{ type: 'image_url', image_url: { url } }] });
  const imageArgs = {
    system: 'draw',
    user: 'a person in Tadasana',
    images: [{ data: png, mimeType: 'image/png' }],
    surface: 'similar_picture',
  };

  it('asks the image model for a picture, with the reference attached, and returns its bytes', async () => {
    create.mockResolvedValueOnce(drawn());
    const result = await settle(generateImage(imageArgs));
    expect(result.value).toEqual({ data: png, mimeType: 'image/png' });
    const [body, options] = create.mock.calls[0]!;
    expect(body).toMatchObject({
      model: 'google/gemini-3.1-flash-image',
      modalities: ['image', 'text'],
      provider: { require_parameters: true },
    });
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.messages[1].content[0]).toMatchObject({ type: 'image_url' });
    expect(options).toMatchObject({ maxRetries: 0 });
  });

  it('re-rolls once when no picture comes back, then fails', async () => {
    create.mockResolvedValue(completion('Here is your picture.'));
    expect((await settle(generateImage(imageArgs))).error).toBeInstanceOf(Error);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('turns a refusal into a failure without retrying', async () => {
    create.mockResolvedValue(completion(null, { refusal: 'No.' }));
    expect((await settle(generateImage(imageArgs))).error).toBeInstanceOf(OpenRouterRefused);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('never retries spent credit', async () => {
    create.mockRejectedValue(httpError(402));
    expect((await settle(generateImage(imageArgs))).error).toBeInstanceOf(OpenRouterQuotaExhausted);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('never retries a rejected key', async () => {
    create.mockRejectedValue(httpError(401, { message: 'User not found.' }));
    expect((await settle(generateImage(imageArgs))).error).toBeInstanceOf(OpenRouterKeyRejected);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('reads only a base64 image data URL', () => {
    expect(imageFromDataUrl(dataUrl)).toEqual({ data: png, mimeType: 'image/png' });
    expect(imageFromDataUrl('https://example.com/a.png')).toBeNull();
    expect(imageFromDataUrl('data:text/html;base64,PGI+')).toBeNull();
    expect(imageFromDataUrl('data:image/png;base64,')).toBeNull();
    expect(imageFromDataUrl(42)).toBeNull();
  });
});

describe('the user turn of a call with several pictures', () => {
  const page = (n: number) => ({ data: Buffer.from(`page ${n}`), mimeType: 'image/jpeg' });

  it('names each picture just before it, in order, then gives the text', () => {
    const parts = userContent({
      user: 'Grade this.',
      images: [page(1), page(2)],
      imageLabels: ['Page 1 of 2', 'Page 2 of 2'],
    }) as { type: string; text?: string }[];
    expect(parts.map((part) => (part.type === 'text' ? part.text : part.type))).toEqual([
      'Page 1 of 2',
      'image_url',
      'Page 2 of 2',
      'image_url',
      'Grade this.',
    ]);
  });

  it('sends pictures unlabelled when no labels are given', () => {
    const parts = userContent({ user: 'Read this.', images: [page(1)] }) as { type: string }[];
    expect(parts.map((part) => part.type)).toEqual(['image_url', 'text']);
  });
});

describe('checkOpenRouterKey', () => {
  const answer = (status: number, body: unknown = {}) =>
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }));

  beforeEach(() => {
    logger.info.mockClear();
    logger.warn.mockClear();
    logger.error.mockClear();
  });
  afterEach(() => vi.restoreAllMocks());

  it('asks OpenRouter about the configured key, and says so when it is accepted', async () => {
    const fetch = answer(200, { data: { limit_remaining: null } });
    await checkOpenRouterKey();
    expect(fetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/key',
      expect.objectContaining({ headers: { Authorization: 'Bearer sk-test' } }),
    );
    expect(logger.info).toHaveBeenCalledWith('OpenRouter key accepted', { limitRemaining: null });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs a rejected key as an error, and never throws', async () => {
    answer(401, { error: { message: 'User not found.', code: 401 } });
    await expect(checkOpenRouterKey()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('rejected OPENROUTER_API_KEY'),
    );
  });

  it('logs a key that has spent its limit', async () => {
    answer(200, { data: { limit_remaining: 0 } });
    await checkOpenRouterKey();
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('spent its limit'));
  });

  it('only warns when OpenRouter cannot be reached', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));
    await expect(checkOpenRouterKey()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('Could not check the OpenRouter key', {
      err: 'getaddrinfo ENOTFOUND',
    });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('asks nothing without a key', async () => {
    env.OPENROUTER_API_KEY = undefined;
    const fetch = answer(200);
    await checkOpenRouterKey();
    expect(fetch).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not set'));
  });
});
