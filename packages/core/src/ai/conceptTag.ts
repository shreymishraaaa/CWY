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

export const CONCEPT_TAG_MAX_OUTPUT_TOKENS = 4_096;

export const CONCEPT_TAG_MAX_QUESTIONS = 60;
export const CONCEPT_TAG_MAX_SUBTOPICS = 300;
const QUESTION_CHARS = 600;
const OPTION_CHARS = 150;
const MAX_OPTIONS = 6;
const LABEL_CHARS = 120;

export const conceptTagResponseSchema = z.object({
  tags: z
    .array(
      z.object({
        question: z.string().trim().max(12),
        subtopic: z.string().trim().max(12).default(''),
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

export interface ConceptTagInput {
  index: number;
  question: string;
  options?: string[] | null;
}

export type ConceptTag = ConceptOption & { confidence: 'high' | 'medium' };

export interface ConceptTagPlan {
  subtopics: ConceptTagPromptSubtopic[];
  questions: ConceptTagPromptQuestion[];
  subtopicByRef: ReadonlyMap<string, ConceptOption>;
  indexByRef: ReadonlyMap<string, number>;
  screenedOut: number[];
}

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

export async function tagQuestionsWithAi(args: {
  board: Board;
  grade: Grade;
  subject: string;
  concepts: readonly ConceptOption[];
  items: readonly ConceptTagInput[];
  deadline?: number;
}): Promise<Map<number, ConceptTag>> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();
  if (args.items.length === 0 || args.concepts.length === 0) return new Map();

  const plan = planConceptTagging(args.items, args.concepts);
  if (plan.questions.length === 0) return new Map();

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

  if (screenOutput(JSON.stringify(result.tags), { surface: 'concept_tag' }).tripped) {
    return new Map();
  }
  return readConceptTags(result, plan);
}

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
