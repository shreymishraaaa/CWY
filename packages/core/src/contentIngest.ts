/**
 * "From your content" — a teacher's own material in, candidate questions out.
 *
 * Different from the PDF upload, which reads a finished question paper. Here
 * the input is teaching material — pasted notes, a chapter summary, a
 * worksheet — and the teacher chooses what to make of it:
 *
 *  - FROM_CONTENT — new questions written from what the material says;
 *  - SAME         — the questions it already asks, as written;
 *  - SIMILAR      — those again, with new numbers or a new example;
 *  - only ticked  — the review step on the page, not a mode: nothing reaches
 *                   the paper that the teacher did not tick.
 *
 * Gemini does the reading (`ai/contentIngest.ts`). This module is the plain
 * reading that stands in when AI is unavailable, plus the shaping both share.
 * The plain reading is deliberately naive — "similar" moves numbers, which can
 * change the answer — and the page says so; that is what the ticking is for.
 */

import type {
  ConceptOption,
  ContentCandidate,
  ContentIngestMode,
  CustomPaperItem,
} from '@cwy/config/contracts';
import { tagConcept } from './paperAuthoring';

/** One question read out of the material, before it is shaped into a paper row. */
export interface ReadQuestion {
  question: string;
  /** The model answer — the material itself, when it states the answer. Blank otherwise. */
  answer: string;
  /** The line it came from, so the teacher can check it. */
  source: string;
  marks?: number | null;
  type?: 'SHORT_DESC' | 'MEDIUM_DESC' | 'LONG_DESC';
}

const QUESTION_LINE = /^\s*(?:Q\s*)?\d+[.)]\s+|\?\s*$/i;
const NUMBER_PREFIX = /^\s*(?:Q\s*)?\d+[.)]\s+/i;

/** Questions the material already asks — numbered lines, or lines ending in "?". */
export function questionsIn(text: string): string[] {
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 8 && QUESTION_LINE.test(l))
    .map((l) => l.replace(NUMBER_PREFIX, '').trim());
}

/**
 * What the material states — sentences long enough to carry an idea.
 *
 * Headings go first: a short line with no closing punctuation is a title, and
 * joined into the prose it glued itself to the next sentence ("Real numbers —
 * class notes The HCF of two numbers is…"). Other lines are joined, because a
 * sentence in pasted notes often wraps.
 */
export function factsIn(text: string): string[] {
  const isHeading = (line: string) => !/[.!?:;]$/.test(line) && line.split(/\s+/).length < 8;
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l && !isHeading(l) && !QUESTION_LINE.test(l))
    .join(' ')
    .split(/(?<=[.!])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).length >= 6 && !s.endsWith('?') && !QUESTION_LINE.test(s));
}

/**
 * A fact, asked. "X is Y." becomes "What is X?"; "… because …" becomes a why;
 * anything else is asked to be explained. The answer is the sentence itself —
 * the material is the answer key.
 */
export function askFact(fact: string): { question: string; answer: string } {
  const answer = fact.replace(/\s+/g, ' ');
  const is = /^(.{3,80}?)\s+(is|are)\s+(.+)$/i.exec(answer.replace(/[.!]$/, ''));
  if (is)
    return {
      question: `What ${is[2]!.toLowerCase()} ${is[1]!.replace(/^the\s+/i, 'the ')}?`,
      answer,
    };
  const because = /^(.+?)\s+because\s+/i.exec(answer);
  if (because) {
    return {
      question: `Why ${because[1]!.charAt(0).toLowerCase()}${because[1]!.slice(1)}?`,
      answer,
    };
  }
  return { question: `Explain, with an example: ${answer}`, answer };
}

/** FNV-1a, so "similar" is a pure function of the question and the review list never reshuffles. */
function hash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A similar question: every number moved, or — when there are none — asked of a new example. */
export function varyQuestion(q: string, seed: string): string {
  let i = 0;
  const moved = q.replace(/\d+(\.\d+)?/g, (n) => {
    i += 1;
    const next = Number(n) + 2 + (hash(`${seed}:${i}`) % 8);
    return Number.isInteger(Number(n)) ? String(next) : next.toFixed(1);
  });
  return moved !== q ? moved : `With a different example of your own: ${q}`;
}

/** The plain reading: no AI, just the shape of the text. */
export function readPlainly(text: string, mode: ContentIngestMode): ReadQuestion[] {
  if (mode === 'FROM_CONTENT') return factsIn(text).map((f) => ({ ...askFact(f), source: f }));
  const asked = questionsIn(text);
  return mode === 'SAME'
    ? asked.map((q) => ({ question: q, answer: '', source: q }))
    : asked.map((q, i) => ({ question: varyQuestion(q, `${q}:${i}`), answer: '', source: q }));
}

/** Why a plain reading found nothing — said on the page instead of an empty list. */
export function nothingFoundNote(mode: ContentIngestMode): string {
  return mode === 'FROM_CONTENT'
    ? 'Nothing in that text is a full sentence to ask about — paste the notes themselves, not headings.'
    : 'That text asks no questions — nothing is numbered or ends in "?". Try "Questions from this content" instead.';
}

/**
 * Read questions as review rows: a paper item each, tagged against the
 * subject's real sub-topics (inside the named topic, when there is one).
 */
export function toCandidates(
  read: readonly ReadQuestion[],
  args: {
    mode: ContentIngestMode;
    count: number;
    concepts: readonly ConceptOption[];
    chapterId?: string;
  },
): ContentCandidate[] {
  return read.slice(0, args.count).map((r, i): ContentCandidate => {
    const words = r.answer.split(/\s+/).filter(Boolean).length;
    const type = r.type ?? (words > 40 ? 'MEDIUM_DESC' : 'SHORT_DESC');
    const tag = tagConcept(r.question, args.concepts, args.chapterId);
    const item: CustomPaperItem = {
      index: i + 1,
      type,
      question: r.question.trim(),
      answer: r.answer.trim(),
      marks: r.marks ?? (type === 'SHORT_DESC' ? 2 : type === 'MEDIUM_DESC' ? 3 : 5),
      lightHint: '',
      strongHint: '',
      concept: tag?.name ?? '',
      subtopicId: tag?.subtopicId ?? null,
      options: null,
      correctOptionIdx: null,
      explanation: '',
      markingScheme: [],
      mistakes: [],
      allocatedSeconds: null,
      wordLimit: null,
      answerUnlockSeconds: null,
      videoRef: null,
      bankId: null,
      aiDrafted: [],
    };
    return {
      key: `${args.mode}:${i}:${hash(r.question)}`,
      source: r.source,
      item,
      tagSure: tag?.sure ?? false,
    };
  });
}
