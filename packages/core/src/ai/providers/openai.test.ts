/**
 * The OpenAI provider's bounded-call contract, with the SDK mocked out.
 *
 * What is asserted is the retry ladder, not the model: a spent balance is never
 * retried, congestion is retried a finite number of times, a malformed body
 * earns exactly one re-roll, and a refusal comes back as a refusal.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { APIConnectionError, APIError } from 'openai';

const { create, constructed, env } = vi.hoisted(() => ({
  create: vi.fn(),
  constructed: [] as unknown[],
  env: {
    OPENAI_API_KEY: 'sk-test' as string | undefined,
    OPENAI_TUTOR_MODEL: 'gpt-5.4-mini',
  },
}));

vi.mock('@cwy/config', () => ({
  env,
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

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

import { generateOpenAiJson, OpenAiNotConfigured, OpenAiQuotaExhausted } from './openai';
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
  env.OPENAI_API_KEY = 'sk-test';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('generateOpenAiJson', () => {
  it('constructs no client at import time', () => {
    expect(constructed).toHaveLength(0);
  });

  it('sends a strict json_schema request with capped output and no SDK retries', async () => {
    create.mockResolvedValueOnce(completion(okBody));

    const result = await settle(generateOpenAiJson(args));

    expect(result.value).toEqual({
      refused: false,
      value: { tutorMessage: 'What do you notice?', suggestScaffold: false },
    });
    expect(constructed).toHaveLength(1);
    expect(constructed[0]).toMatchObject({ apiKey: 'sk-test', maxRetries: 0 });

    const [body, options] = create.mock.calls[0]!;
    expect(body).toMatchObject({
      model: 'gpt-5.4-mini',
      messages: [
        { role: 'system', content: 'system text' },
        { role: 'user', content: 'user text' },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'tutor_reply', strict: true },
      },
    });
    expect(body.max_completion_tokens).toBeGreaterThan(0);
    expect(options.maxRetries).toBe(0);
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('returns a refusal as a refusal, without retrying', async () => {
    create.mockResolvedValue(completion(null, { refusal: "I can't help with that." }));

    const result = await settle(generateOpenAiJson(args));

    expect(result.value).toEqual({ refused: true, refusal: "I can't help with that." });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('treats a content-filter stop as a refusal', async () => {
    create.mockResolvedValue({
      choices: [{ finish_reason: 'content_filter', message: { content: null, refusal: null } }],
    });

    const result = await settle(generateOpenAiJson(args));

    expect(result.value).toMatchObject({ refused: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('never retries insufficient_quota, and throws the provider-neutral quota error', async () => {
    create.mockRejectedValue(
      httpError(429, { code: 'insufficient_quota', type: 'insufficient_quota' }),
    );

    const result = await settle(generateOpenAiJson(args));

    expect(result.error).toBeInstanceOf(OpenAiQuotaExhausted);
    expect(result.error).toBeInstanceOf(AiQuotaExhausted);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('retries a rate-limit 429 and succeeds', async () => {
    create
      .mockRejectedValueOnce(httpError(429, { code: 'rate_limit_exceeded' }))
      .mockResolvedValueOnce(completion(okBody));

    const result = await settle(generateOpenAiJson(args));

    expect(result.value).toMatchObject({ refused: false });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('retries a connection failure or timeout', async () => {
    create
      .mockRejectedValueOnce(new APIConnectionError({ message: 'socket hang up' }))
      .mockResolvedValueOnce(completion(okBody));

    const result = await settle(generateOpenAiJson(args));

    expect(result.value).toMatchObject({ refused: false });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('gives up on a persistent 5xx after a finite number of attempts', async () => {
    create.mockRejectedValue(httpError(503));

    const result = await settle(generateOpenAiJson(args));

    expect(result.error).toBeInstanceOf(APIError);
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 400', async () => {
    create.mockRejectedValue(httpError(400));

    const result = await settle(generateOpenAiJson(args));

    expect(result.error).toBeInstanceOf(APIError);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('re-rolls a schema-invalid body exactly once', async () => {
    create
      .mockResolvedValueOnce(completion(JSON.stringify({ tutorMessage: 42 })))
      .mockResolvedValueOnce(completion(okBody));

    const result = await settle(generateOpenAiJson(args));

    expect(result.value).toMatchObject({ refused: false });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('stops after one re-roll when the body stays malformed', async () => {
    create.mockResolvedValue(completion('{"tutorMessage": "unterminated'));

    const result = await settle(generateOpenAiJson(args));

    expect(result.error).toBeInstanceOf(Error);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('treats a length-truncated body as malformed, not as success', async () => {
    create.mockResolvedValue({
      choices: [
        { finish_reason: 'length', message: { content: '{"tutorMessage":"Wh', refusal: null } },
      ],
    });

    const result = await settle(generateOpenAiJson(args));

    expect(result.error).toBeInstanceOf(Error);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('fails fast without a key, and never reaches the SDK', async () => {
    env.OPENAI_API_KEY = undefined;

    const result = await settle(generateOpenAiJson(args));

    expect(result.error).toBeInstanceOf(OpenAiNotConfigured);
    expect(result.error).toBeInstanceOf(AiNotConfigured);
    expect(create).not.toHaveBeenCalled();
  });
});
