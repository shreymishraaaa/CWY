/**
 * Filing a paper's questions under the syllabus — the model call.
 *
 * Every report groups by sub-topic, so a question nobody tagged falls out of
 * all of them, and a GLOBAL paper refuses to publish with one. After a PDF is
 * read, this files each question under one of its subject's real sub-topics in
 * ONE bounded call per paper; the operator (or teacher) reviews every tag in
 * the editor before anything is published.
 *
 * Bounded per rule 8: every string is clamped and the lists are capped before
 * the prompt is built, output tokens are capped, the provider's retry ladder is
 * finite and never retries a quota error, and both guardrail layers run —
 * Layer 1 PER QUESTION, so one poisoned question is left untagged instead of
 * costing the whole paper its tags.
 *
 * The model sees short refs ("Q3", "S12"), never ids. Its answer is read back
 * through the same ref table, so only a sub-topic that was actually offered
 * can come out; an unknown ref, a duplicate, an empty answer or a "low"
 * confidence leaves the row untagged for a person to choose. A guess is worse
 * than no tag: a question filed under the wrong sub-topic stays there.
 *
 * When the model is unavailable the deterministic word-match in
 * `../paperAuthoring` stands in, sure matches only — see `applyConceptTags`.
 */

import { z } from 'zod';
import type { Board, Grade } from '@cwy/config';
import type { ConceptOption } from '@cwy/config/contracts';
import { tagConcept } from '../paperAuthoring';
import {
  OpenRouterNotConfigured,
  generateJson,
  isOpenRouterConfigured,
} from './providers/openrouter';
import {
  conceptTagHumanPrompt,
  conceptTagSystemPrompt,
  type ConceptTagPromptQuestion,
  type ConceptTagPromptSubtopic,
} from './prompts';
import { screenInput, screenOutput } from './guardrails';

/** Sixty short tag objects fit comfortably; a runaway response is cut, not billed. */
export const CONCEPT_TAG_MAX_OUTPUT_TOKENS = 4_096;

/** A paper's cap (`MAX_ITEMS` in ./paper) — nothing longer is ever stored. */
export const CONCEPT_TAG_MAX_QUESTIONS = 60;
/** A subject's whole tree is a few dozen sub-topics; this is a ceiling, not a target. */
export const CONCEPT_TAG_MAX_SUBTOPICS = 300;
const QUESTION_CHARS = 600;
const OPTION_CHARS = 150;
const MAX_OPTIONS = 6;
const LABEL_CHARS = 120;

// The JSON Schema constrains what the model emits; the Zod schema is what
// actually validates it. Kept adjacent so the two cannot drift apart.
export const conceptTagResponseSchema = z.object({
  tags: z
    .array(
      z.object({
        question: z.string().trim().max(12),
        subtopic: z.string().trim().max(12).default(''),
        // An unrecognised confidence is read as the lowest, never the highest.
        confidence: z.enum(['high', 'medium', 'low']).catch('low'),
      }),
    )
    .max(CONCEPT_TAG_MAX_QUESTIONS * 2)
    .default([]),
});
export type ConceptTagResponse = z.infer<typeof conceptTagResponseSchema>;

export const conceptTagJsonSchema = {
  type: 'object',
  properties: {
    tags: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          subtopic: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: ['question', 'subtopic', 'confidence'],
      },
    },
  },
  required: ['tags'],
} as const;

const clamp = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n);

/** A row as the tagger reads it: its number, its text and its options (display text only). */
export interface ConceptTagInput {
  index: number;
  question: string;
  options?: string[] | null;
}

/** A tag the model chose, and how sure it said it was. */
export type ConceptTag = ConceptOption & { confidence: 'high' | 'medium' };

/** The prompt's ref tables, built once and used to read the answer back. */
export interface ConceptTagPlan {
  subtopics: ConceptTagPromptSubtopic[];
  questions: ConceptTagPromptQuestion[];
  subtopicByRef: ReadonlyMap<string, ConceptOption>;
  indexByRef: ReadonlyMap<string, number>;
  /** Rows Layer 1 kept out of the prompt; they come back untagged. */
  screenedOut: number[];
}

/**
 * Clamp, cap and number everything that goes into the prompt, and screen each
 * question on its own. Pure apart from the trip log, so it is tested directly.
 */
export function planConceptTagging(
  items: readonly ConceptTagInput[],
  concepts: readonly ConceptOption[],
): ConceptTagPlan {
  const subtopicByRef = new Map<string, ConceptOption>();
  const subtopics = concepts.slice(0, CONCEPT_TAG_MAX_SUBTOPICS).map((c, i) => {
    const ref = `S${i + 1}`;
    subtopicByRef.set(ref, c);
    return { ref, topic: clamp(c.chapterName, LABEL_CHARS), name: clamp(c.name, LABEL_CHARS) };
  });

  const indexByRef = new Map<string, number>();
  const questions: ConceptTagPromptQuestion[] = [];
  const screenedOut: number[] = [];
  for (const item of items.slice(0, CONCEPT_TAG_MAX_QUESTIONS)) {
    const text = clamp(item.question ?? '', QUESTION_CHARS);
    if (!text) continue;
    const options = (item.options ?? [])
      .slice(0, MAX_OPTIONS)
      .map((o) => clamp(String(o), OPTION_CHARS))
      .filter(Boolean);
    // Layer 1, per question: an extracted PDF is content from outside this
    // prompt, and one hostile row must not cost the others their tags.
    if (screenInput([text, ...options].join('\n'), { surface: 'concept_tag' }).tripped) {
      screenedOut.push(item.index);
      continue;
    }
    const ref = `Q${questions.length + 1}`;
    indexByRef.set(ref, item.index);
    questions.push({ ref, text, options });
  }
  return { subtopics, questions, subtopicByRef, indexByRef, screenedOut };
}

/**
 * Read the model's answer back through the plan's ref tables.
 *
 * Only an offered sub-topic, for an offered question, said with "high" or
 * "medium" confidence, becomes a tag. The first answer for a question wins; a
 * second is ignored rather than allowed to overwrite it.
 */
export function readConceptTags(
  response: ConceptTagResponse,
  plan: ConceptTagPlan,
): Map<number, ConceptTag> {
  const out = new Map<number, ConceptTag>();
  for (const entry of response.tags) {
    const index = plan.indexByRef.get(entry.question.toUpperCase());
    if (index === undefined || out.has(index)) continue;
    if (entry.confidence === 'low') continue;
    const option = plan.subtopicByRef.get(entry.subtopic.toUpperCase());
    if (!option) continue;
    out.set(index, { ...option, confidence: entry.confidence });
  }
  return out;
}

/**
 * One call: a sub-topic per question, by row index, for the rows the model was
 * sure enough about. Rows it was not, and rows Layer 1 screened out, are simply
 * absent from the map.
 *
 * Throws `OpenRouterNotConfigured` without a key and the provider's errors once its
 * retries are spent; callers fall back to `applyConceptTags(…, null)`.
 */
export async function tagQuestionsWithAi(args: {
  board: Board;
  grade: Grade;
  subject: string;
  concepts: readonly ConceptOption[];
  items: readonly ConceptTagInput[];
  /** A paper extraction's, so tagging spends only what the solve left of it. */
  deadline?: number;
}): Promise<Map<number, ConceptTag>> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();
  if (args.items.length === 0 || args.concepts.length === 0) return new Map();

  const plan = planConceptTagging(args.items, args.concepts);
  if (plan.questions.length === 0) return new Map();

  // The syllabus is CWY's own (or a school's own node) — still content from
  // outside this prompt, and screened like any other.
  const syllabus = plan.subtopics.map((s) => `${s.topic} ${s.name}`).join('\n');
  if (screenInput(syllabus, { surface: 'concept_tag' }).tripped) return new Map();

  const result = await generateJson({
    system: conceptTagSystemPrompt(args.board, args.grade),
    user: conceptTagHumanPrompt({
      subject: clamp(args.subject, LABEL_CHARS),
      subtopics: plan.subtopics,
      questions: plan.questions,
    }),
    schema: conceptTagResponseSchema,
    responseJsonSchema: conceptTagJsonSchema,
    maxOutputTokens: CONCEPT_TAG_MAX_OUTPUT_TOKENS,
    reasoningEffort: 'low',
    deadline: args.deadline,
    surface: 'concept_tag',
  });

  // Layer 2 over the whole answer: it is refs and three words, so a trip means
  // the model was talked into saying something else, and none of it is used.
  if (screenOutput(JSON.stringify(result.tags), { surface: 'concept_tag' }).tripped) {
    return new Map();
  }
  return readConceptTags(result, plan);
}

/**
 * File each untagged row under a sub-topic, never touching a row that already
 * has one.
 *
 * `aiTags` is the model's answer, or null when the model could not be asked —
 * then the deterministic word-match stands in, and only where it is SURE (two
 * or more words shared): an unsure match is a lead for a person, not a tag.
 * When the model WAS asked, a row it left out stays untagged; the word-match
 * does not overrule its "I'm not sure".
 */
export function applyConceptTags<
  T extends { index: number; question: string; subtopicId?: string | null; concept?: string },
>(
  items: readonly T[],
  concepts: readonly ConceptOption[],
  aiTags: ReadonlyMap<number, ConceptOption> | null,
): T[] {
  return items.map((item) => {
    if (item.subtopicId) return item;
    if (aiTags) {
      const tag = aiTags.get(item.index);
      return tag ? { ...item, subtopicId: tag.subtopicId, concept: tag.name } : item;
    }
    const guess = tagConcept(item.question, concepts);
    return guess?.sure ? { ...item, subtopicId: guess.subtopicId, concept: guess.name } : item;
  });
}
