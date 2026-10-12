/**
 * AI surface for CWY — the TypeScript port of the retired Python FastAPI service.
 *
 * Gemini is the only provider. Multimodal grading, doubt solving,
 * tutoring and paper solving all run through `providers/gemini.ts`, wrapped by
 * the two-layer guardrails in `guardrails.ts`.
 *
 * Interactive surfaces (doubt, tutor) are called in-process by `apps/api`;
 * durable and expensive ones (grading, paper solve) are called by `apps/worker`.
 */

export * from './guardrails';
export * from './textguard';
export * from './lang';
export * from './prompts';
export * from './schemas';
export * from './providers/errors';
export * from './providers/gemini';
export * from './grading';
export * from './media';
export * from './doubt';
export * from './tutor';
export * from './paper';
export * from './team';
export * from './contentIngest';
export * from './conceptTag';
