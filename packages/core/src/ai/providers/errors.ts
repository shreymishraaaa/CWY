export type AiProvider = 'openrouter';

export class AiNotConfigured extends Error {
  readonly provider: AiProvider;
  constructor(provider: AiProvider, message: string) {
    super(message);
    this.name = 'AiNotConfigured';
    this.provider = provider;
  }
}

export class AiQuotaExhausted extends Error {
  readonly provider: AiProvider;
  constructor(provider: AiProvider, message: string) {
    super(message);
    this.name = 'AiQuotaExhausted';
    this.provider = provider;
  }
}
