/**
 * AI surface for CWY — the TypeScript port of the retired Python FastAPI service.
 *
 * Multimodal grading, doubt solving, paper solving and content drafting run
 * through `providers/gemini.ts`; the two student tutors (topic and Pink-card)
 * run through `providers/openai.ts`. Both are wrapped by the two-layer
 * guardrails in `guardrails.ts`.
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
export * from './providers/openai';
export * from './grading';
export * from './media';
export * from './doubt';
export * from './tutor';
export * from './paper';
export * from './team';
export * from './contentIngest';
export * from './videoHint';
export * from './theoryHint';
export * from './scaffoldSteps';
export * from './conceptTag';
