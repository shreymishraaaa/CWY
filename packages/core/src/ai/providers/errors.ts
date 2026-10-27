/**
 * Provider-neutral failures a route has to tell apart from "the model call
 * failed".
 *
 * All model families use OpenRouter. Routes match these base classes so key
 * and credit failures stay distinct from an upstream generation failure.
 */

export type AiProvider = 'openrouter';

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
