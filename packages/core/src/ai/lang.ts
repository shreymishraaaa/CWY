import { logger } from '@cwy/config';

const DEVANAGARI = /\p{Script=Devanagari}/u;

export function containsDevanagari(text: string): boolean {
  return DEVANAGARI.test(text);
}

export interface DhruvaStubResult {
  provider: string;
  status: string;
  message: string;
  echo: string;
}

export function routeDhruvaStub(text: string): DhruvaStubResult {
  logger.info('Devanagari input detected; routing to AI4Bharat Dhruva stub');
  return {
    provider: 'ai4bharat-dhruva',
    status: 'stub',
    message: 'Hindi grading is not available in v1; routed to AI4Bharat Dhruva (placeholder).',
    echo: text.slice(0, 200),
  };
}
