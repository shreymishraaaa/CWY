import type { TeamItem } from '~/mock/paperAuthoring';
import { tagConcept } from '~/mock/paperAuthoring';
import { ALL_QUESTIONS, chapterById, pick } from '~/mock/data';

export type IngestMode = 'FROM_CONTENT' | 'SAME' | 'SIMILAR';

export interface Candidate {
  key: string;
  source: string;
  item: TeamItem;
  tagSure: boolean;
}

export interface IngestResult {
  candidates: Candidate[];
  note: string | null;
}

const QUESTION_LINE = /^\s*(?:Q\s*)?\d+[.)]\s+|\?\s*$/i;

export function questionsIn(text: string): string[] {
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 8 && QUESTION_LINE.test(l))
    .map((l) => l.replace(/^\s*(?:Q\s*)?\d+[.)]\s+/i, '').trim());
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
      question: `What ${is[2].toLowerCase()} ${is[1].replace(/^the\s+/i, 'the ')}?`,
      answer,
    };
  const because = /^(.+?)\s+because\s+/i.exec(answer);
  if (because)
    return { question: `Why ${because[1].charAt(0).toLowerCase()}${because[1].slice(1)}?`, answer };
  return { question: `Explain, with an example: ${answer}`, answer };
}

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
