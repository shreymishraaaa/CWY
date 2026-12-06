import type {
  ConceptOption,
  ContentCandidate,
  ContentIngestMode,
  CustomPaperItem,
} from '@cwy/config/contracts';
import { tagConcept } from './paperAuthoring';

export interface ReadQuestion {
  question: string;
  answer: string;
  source: string;
  marks?: number | null;
  type?: 'SHORT_DESC' | 'MEDIUM_DESC' | 'LONG_DESC';
}

const QUESTION_LINE = /^\s*(?:Q\s*)?\d+[.)]\s+|\?\s*$/i;
const NUMBER_PREFIX = /^\s*(?:Q\s*)?\d+[.)]\s+/i;

export function questionsIn(text: string): string[] {
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 8 && QUESTION_LINE.test(l))
    .map((l) => l.replace(NUMBER_PREFIX, '').trim());
}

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

function hash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function varyQuestion(q: string, seed: string): string {
  let i = 0;
  const moved = q.replace(/\d+(\.\d+)?/g, (n) => {
    i += 1;
    const next = Number(n) + 2 + (hash(`${seed}:${i}`) % 8);
    return Number.isInteger(Number(n)) ? String(next) : next.toFixed(1);
  });
  return moved !== q ? moved : `With a different example of your own: ${q}`;
}

export function readPlainly(text: string, mode: ContentIngestMode): ReadQuestion[] {
  if (mode === 'FROM_CONTENT') return factsIn(text).map((f) => ({ ...askFact(f), source: f }));
  const asked = questionsIn(text);
  return mode === 'SAME'
    ? asked.map((q) => ({ question: q, answer: '', source: q }))
    : asked.map((q, i) => ({ question: varyQuestion(q, `${q}:${i}`), answer: '', source: q }));
}

export function nothingFoundNote(mode: ContentIngestMode): string {
  return mode === 'FROM_CONTENT'
    ? 'Nothing in that text is a full sentence to ask about — paste the notes themselves, not headings.'
    : 'That text asks no questions — nothing is numbered or ends in "?". Try "Questions from this content" instead.';
}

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
