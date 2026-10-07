/**
 * Upload content → questions: a chapter, a set of notes, a 3–4 page booklet.
 *
 * Different from the PDF upload beside it, which reads a finished question
 * paper. Here the input is teaching material, and the teacher chooses what to
 * make of it — the client's four options, as agreed with the user:
 *
 *  - FROM_CONTENT — new questions written from what the material says;
 *  - SAME         — the questions already in it, as written;
 *  - SIMILAR      — variants of those, with new numbers or a new example;
 *  - only ticked  — nothing goes into the paper that the teacher did not tick
 *                   (the review step on the page, not a mode here).
 *
 * **What the prototype can honestly read.** Pasted text is read for real:
 * questions are found, and facts become questions. A PDF or image cannot be
 * read in a browser without an OCR the prototype does not have, so for a file
 * it stands the named topic's bank in for what a reader would have found, and
 * the page says so. The real reader is [backend] — Gemini, like paper
 * extraction.
 */
import type { TeamItem } from '~/mock/paperAuthoring';
import { tagConcept } from '~/mock/paperAuthoring';
import { ALL_QUESTIONS, chapterById, pick } from '~/mock/data';

export type IngestMode = 'FROM_CONTENT' | 'SAME' | 'SIMILAR';

export interface Candidate {
  key: string;
  /** Where in the material it came from, so the teacher can check it. */
  source: string;
  item: TeamItem;
  /** False when nothing in the question named a sub-topic and the tag is a guess. */
  tagSure: boolean;
}

export interface IngestResult {
  candidates: Candidate[];
  /** Said on the page when the prototype is standing in for a reader. */
  note: string | null;
}

const QUESTION_LINE = /^\s*(?:Q\s*)?\d+[.)]\s+|\?\s*$/i;

/** Questions the material already asks — numbered lines, or lines ending in "?". */
export function questionsIn(text: string): string[] {
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 8 && QUESTION_LINE.test(l))
    .map((l) => l.replace(/^\s*(?:Q\s*)?\d+[.)]\s+/i, '').trim());
}

/**
 * What the material states — sentences long enough to carry an idea, not asked
 * as questions.
 *
 * Headings go first: a short line with no closing punctuation is a title, and
 * joined into the prose it glued itself to the next sentence — "Real numbers —
 * class notes The HCF of two numbers is…". Other lines are joined, because a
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
      question: `What ${is[2].toLowerCase()} ${is[1].replace(/^the\s+/i, 'the ')}?`,
      answer,
    };
  const because = /^(.+?)\s+because\s+/i.exec(answer);
  if (because)
    return { question: `Why ${because[1].charAt(0).toLowerCase()}${because[1].slice(1)}?`, answer };
  return { question: `Explain, with an example: ${answer}`, answer };
}

/**
 * A similar question: every number moved, or — when there are none — the same
 * question asked of a new example. Deterministic, so the review list does not
 * reshuffle while the teacher is ticking it.
 */
export function varyQuestion(q: string, seed: string): string {
  let i = 0;
  const moved = q.replace(/\d+(\.\d+)?/g, (n) => {
    i += 1;
    const next = Number(n) + pick(`${seed}:${i}`, 2, 9);
    return String(Number.isInteger(Number(n)) ? next : next.toFixed(1));
  });
  return moved !== q ? moved : `With a different example of your own: ${q}`;
}

function item(question: string, answer: string, index: number): TeamItem {
  const words = answer.split(/\s+/).length;
  const type = words > 40 ? 'MEDIUM_DESC' : 'SHORT_DESC';
  return {
    index,
    type,
    question,
    answer,
    marks: type === 'MEDIUM_DESC' ? 3 : 2,
    lightHint: '',
    strongHint: '',
    concept: '',
    options: null,
    correctOptionIdx: null,
    explanation: '',
    markingScheme: [],
    mistakes: [],
    allocatedSeconds: null,
    wordLimit: null,
    subtopicId: null,
    aiDrafted: [],
  };
}

export function readContent(args: {
  text?: string;
  fileNames?: string[];
  subjectId: string;
  chapterId?: string;
  mode: IngestMode;
  count: number;
}): IngestResult {
  const { subjectId, chapterId, mode, count } = args;
  const text = args.text?.trim() ?? '';
  let raw: { question: string; answer: string; source: string }[];
  let note: string | null = null;

  if (text) {
    const asked = questionsIn(text);
    const facts = factsIn(text);
    raw =
      mode === 'FROM_CONTENT'
        ? facts.map((f) => ({ ...askFact(f), source: f }))
        : mode === 'SAME'
          ? asked.map((q) => ({ question: q, answer: '', source: q }))
          : asked.map((q, i) => ({
              question: varyQuestion(q, `${q}:${i}`),
              answer: '',
              source: q,
            }));
    if (raw.length === 0) {
      note =
        mode === 'FROM_CONTENT'
          ? 'Nothing in that text is a full sentence to ask about — paste the notes themselves, not headings.'
          : 'That text asks no questions — nothing is numbered or ends in "?". Try "Questions from this content" instead.';
    }
  } else {
    // A file: the prototype cannot read it, so the topic's own bank stands in
    // for what the reader would have found — and the page says so.
    const topic = chapterId ? chapterById.get(chapterId) : undefined;
    const bank = ALL_QUESTIONS.filter(
      (q) => q.type !== 'MCQ' && topic?.subtopics.some((st) => st.id === q.subtopicId),
    );
    raw = bank.map((q, i) => ({
      question:
        mode === 'SIMILAR'
          ? varyQuestion(q.text, `${q.id}:${i}`)
          : mode === 'FROM_CONTENT'
            ? `From your notes on ${q.subtopicName?.toLowerCase()}: ${q.text}`
            : q.text,
      answer: mode === 'SAME' ? q.correctAnswer : '',
      source: q.subtopicName ?? '',
    }));
    note = `The prototype cannot read ${args.fileNames?.join(', ') || 'the file'} — a real reader would. These stand in from the bank for ${topic?.name ?? 'the topic you named'}.`;
  }

  const candidates = raw.slice(0, count).map((r, i): Candidate => {
    const base = item(r.question, r.answer, i + 1);
    const tag = tagConcept(r.question, subjectId, chapterId);
    return {
      key: `${mode}:${i}:${r.question.slice(0, 40)}`,
      source: r.source,
      item: tag ? { ...base, concept: tag.name, subtopicId: tag.subtopicId } : base,
      tagSure: tag?.sure ?? false,
    };
  });
  return { candidates, note };
}
