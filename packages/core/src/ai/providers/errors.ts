/**
 * Provider-neutral failures a route has to tell apart from "the model call
 * failed".
 *
 * Two providers now sit behind the AI surface — Gemini for everything except
 * the two student tutors, which run on OpenAI — and a route should not need to
 * know which one a surface happens to use to answer "this is not configured" or
 * "the paid quota is spent" correctly. Each provider throws its own subclass, so
 * a log line still says which key is missing; routes match on these bases.
 */

export type AiProvider = 'gemini' | 'openai';

/** A surface was used without its provider's API key configured. */
export class AiNotConfigured extends Error {
  readonly provider: AiProvider;
  constructor(provider: AiProvider, message: string) {
    super(message);
    this.name = 'AiNotConfigured';
    this.provider = provider;
  }
}

/**
 * The provider's paid or free-tier quota is spent. Permanent until it resets or
 * billing is topped up, so it is never retried. The message is for operators,
 * not for a student.
 */
export class AiQuotaExhausted extends Error {
  readonly provider: AiProvider;
  constructor(provider: AiProvider, message: string) {
    super(message);
    this.name = 'AiQuotaExhausted';
    this.provider = provider;
  }
}
