import type { Board, CustomPaperItem, Grade, QuestionType } from '@cwy/config/contracts';
import { isEnabledQuestionType, paperSeconds } from '@cwy/config/contracts';
import {
  ALL_QUESTIONS,
  chapterById,
  markingSchemeFor,
  pick,
  subjectById,
  subtopicById,
  videoSearchFor,
  type MockPaper,
  type MockQuestion,
} from '~/mock/data';

export type PaperQuestionType = Exclude<QuestionType, 'AUDIO'>;

export const WORD_LIMIT: Record<PaperQuestionType, number | null> = {
  MCQ: null,
  SHORT_DESC: 40,
  MEDIUM_DESC: 80,
  LONG_DESC: 150,
};

export function defaultAllocatedSeconds(type: PaperQuestionType, marks: number): number {
  if (type === 'MCQ') return 60;
  return Math.min(600, Math.max(60, Math.round(90 * marks)));
}

export { paperSeconds };

export function embeddableVideo(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const id = /(?:v=|youtu\.be\/|embed\/)([\w-]{11})/.exec(ref)?.[1];
  return id ?? (/^[\w-]{11}$/.test(ref) ? ref : null);
}

export function wordCount(text: string): number {
  const flat = text.replace(/\$\$[\s\S]+?\$\$|\$[^$]+?\$/g, ' F ');
  return flat.split(/\s+/).filter(Boolean).length;
}

export const PDF_READ_MS = 30_000;

export const TEAM_PARTS = ['T', 'E', 'A', 'M'] as const;
export type TeamPart = (typeof TEAM_PARTS)[number];

export const TEAM_PART_LABEL: Record<TeamPart, string> = {
  T: 'Hint',
  E: 'Explanation',
  A: 'Answer',
  M: 'Common mistakes',
};

export interface TeamItem extends CustomPaperItem {
  explanation?: string;
  markingScheme?: { step: string; marks: number }[];
  mistakes?: string[];
  allocatedSeconds?: number | null;
  wordLimit?: number | null;
  videoRef?: string | null;
  subtopicId?: string | null;
  bankId?: string | null;
  aiDrafted?: TeamPart[];
}

const blank = (s: string | null | undefined): boolean => !s?.trim();

export function blankParts(item: TeamItem): TeamPart[] {
  return TEAM_PARTS.filter((part) => {
    switch (part) {
      case 'T':
        return blank(item.lightHint);
      case 'E':
        return blank(item.explanation);
      case 'A':
        return blank(item.answer) || !item.markingScheme?.length;
      case 'M':
        return !item.mistakes?.some((m) => m.trim());
    }
  });
}

export const schemeTotal = (scheme: TeamItem['markingScheme']): number =>
  (scheme ?? []).reduce((sum, s) => sum + (Number(s.marks) || 0), 0);

export interface ConceptOption {
  subtopicId: string;
  name: string;
  chapterName: string;
  unitName: string;
}

export function conceptsFor(subjectId: string): ConceptOption[] {
  const subject = subjectById.get(subjectId);
  return (subject?.units ?? []).flatMap((u) =>
    u.chapters.flatMap((c) =>
      c.subtopics.map((st) => ({
        subtopicId: st.id,
        name: st.name,
        chapterName: c.name,
        unitName: u.name,
      })),
    ),
  );
}

const STOPWORDS = new Set(
  'of an as is its to in on by at or it be if we us so do no up how why who all any are was were has have had can may not '
    .concat(
      'the and for with from that this what which find show prove give given state explain derive define write following true false about into their there them then than your each also only both when where does using used example examples diagram labelled relevant result assumptions make answer parts hence',
    )
    .split(' '),
);

const words = (s: string): Set<string> =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1 && !/^\d+$/.test(w) && !STOPWORDS.has(w)),
  );

export function tagConcept(
  text: string,
  subjectId: string,
  chapterId?: string,
): (ConceptOption & { sure: boolean }) | null {
  const inTopic = chapterId ? chapterById.get(chapterId)?.name : undefined;
  const options = conceptsFor(subjectId).filter((c) => !inTopic || c.chapterName === inTopic);
  if (options.length === 0) return null;
  const asked = words(text);
  let best = options[0];
  let bestScore = 0;
  const meets = (a: string, n: string) =>
    a === n || (a.length >= 4 && n.includes(a)) || (n.length >= 4 && a.includes(n));
  for (const option of options) {
    const named = [...words(`${option.name} ${option.chapterName}`)];
    const score = [...asked].filter((a) => named.some((n) => meets(a, n))).length;
    if (score > bestScore) {
      best = option;
      bestScore = score;
    }
  }
  if (bestScore === 0) best = options[pick(`tag:${text}`, 0, options.length - 1)];
  return { ...best, sure: bestScore > 0 };
}

const HINT = [
  (t: string) =>
    `Write down what is given and what is asked, then apply ${t} directly. The step most miss is the unit conversion.`,
  (t: string) =>
    `Set up ${t} with the given values first, and check the condition it needs before you solve.`,
  (t: string) => `List the data, write the ${t} relation in symbols, then substitute and simplify.`,
];
const EXPLAIN = [
  (t: string, where: string) =>
    `${where}\n1. Read the given — list every quantity the question hands you.\n2. Choose the relation — ${t} is what connects them.\n3. Substitute and solve — keep units consistent throughout.`,
  (t: string, where: string) =>
    `${where}\n1. State ${t} in one line, in words.\n2. Match each quantity in the question to a term in it.\n3. Work it through, then say what the number means.`,
  (t: string, where: string) =>
    `${where}\n1. Recognise the ${t} pattern in how the question is worded.\n2. Write the standard form and put the data in.\n3. Solve, then check the answer against the condition.`,
];
const ANSWER = [
  (t: string) =>
    `A complete answer states ${t}, applies it to the given data, and closes with the result.`,
  (t: string) =>
    `Define ${t}, show the working step by step on the given values, and state the final result with units.`,
  (t: string) => `Name ${t}, substitute the data into it, and finish with a one-line conclusion.`,
];
const MISTAKES = [
  ['Skipped the unit conversion', 'Used the formula without checking the condition'],
  ['Stopped at the working and never stated the result', 'Confused it with a neighbouring idea'],
  ['Copied a value from the question wrongly', 'Lost a sign while rearranging'],
];

export function draftTeam(
  item: TeamItem,
  parts: readonly TeamPart[],
  variant: number,
  subjectId: string | null,
): Partial<TeamItem> {
  const tag =
    item.subtopicId && subtopicById.get(item.subtopicId)
      ? { subtopicId: item.subtopicId, name: subtopicById.get(item.subtopicId)!.name }
      : subjectId
        ? tagConcept(item.question, subjectId)
        : null;
  const topic = (item.concept?.trim() || tag?.name || 'this idea').toLowerCase();
  const st = tag ? subtopicById.get(tag.subtopicId) : undefined;
  const chapter = st ? chapterById.get(st.chapterId) : undefined;
  const subject = chapter ? subjectById.get(chapter.subjectId) : undefined;
  const where = [subject?.name, chapter?.name, st?.name].filter(Boolean).join(' · ') || 'Theory';
  const v = ((variant % 3) + 3) % 3;
  const marks = item.marks ?? 1;

  const out: Partial<TeamItem> = {};
  if (parts.includes('T')) {
    out.lightHint = HINT[v](topic);
    out.strongHint = '';
  }
  if (parts.includes('E')) out.explanation = EXPLAIN[v](topic, where);
  if (parts.includes('A')) {
    const option =
      item.type === 'MCQ' && item.correctOptionIdx !== null && item.correctOptionIdx !== undefined
        ? item.options?.[item.correctOptionIdx]
        : undefined;
    out.answer = item.type === 'MCQ' ? (option ?? item.answer) : ANSWER[v](topic);
    out.markingScheme = markingSchemeFor(topic, marks);
  }
  if (parts.includes('M')) out.mistakes = [...MISTAKES[v]];
  if (!item.concept?.trim() && tag) {
    out.concept = tag.name;
    out.subtopicId = tag.subtopicId;
  }
  return out;
}

export const AUTHORED: { question: MockQuestion; workspace: string | null; author: string }[] = [];

export function authoredQuestion(
  p: TeamItem & {
    id: string;
    subtopicId: string;
    board: MockQuestion['board'];
    grade: MockQuestion['grade'];
    tags: string[];
  },
): MockQuestion {
  const st = subtopicById.get(p.subtopicId);
  const chapter = st ? chapterById.get(st.chapterId) : undefined;
  const subject = chapter ? subjectById.get(chapter.subjectId) : undefined;
  const [theoryRef = '', ...steps] = (p.explanation ?? '').split('\n').filter((l) => l.trim());
  const type = p.type ?? 'SHORT_DESC';
  const where = [subject?.name, chapter?.name, st?.name].filter(Boolean).join(' · ');
  return {
    id: p.id,
    subtopicId: p.subtopicId,
    board: p.board,
    grade: p.grade,
    type,
    allocatedSeconds: p.allocatedSeconds ?? defaultAllocatedSeconds(type, p.marks ?? 1),
    maxMarks: p.marks ?? 1,
    text: p.question,
    options: type === 'MCQ' ? (p.options ?? undefined) : undefined,
    correctOptionIdx: type === 'MCQ' ? (p.correctOptionIdx ?? undefined) : undefined,
    correctAnswer: p.answer,
    tipsText: p.lightHint ?? '',
    strongHintText: p.strongHint ?? '',
    theoryRef: theoryRef || where,
    videoRef:
      p.videoRef?.trim() ||
      (subject && chapter && st ? videoSearchFor(subject.name, chapter.name, st.name) : null),
    topicName: chapter?.name ?? '',
    subtopicName: st?.name ?? p.concept ?? '',
    frequencyCount: 0,
    workedExamples: steps.map((line) => {
      const [step, ...rest] = line.replace(/^\d+\.\s*/, '').split(' — ');
      return { step: step.trim(), explanation: rest.join(' — ').trim() };
    }),
    markingScheme: p.markingScheme ?? [],
    commonErrors: (p.mistakes ?? []).map((description) => ({ description, frequency: 0 })),
    tags: p.tags,
  };
}

export interface BankQuestion {
  id: string;
  type: PaperQuestionType;
  text: string;
  maxMarks: number;
  allocatedSeconds: number;
  subtopicId: string;
  subtopicName: string;
  chapterId: string;
  chapterName: string;
  options: string[] | null;
  correctOptionIdx: number | null;
  correctAnswer: string;
  tipsText: string;
  strongHintText: string;
  explanation: string;
  markingScheme: { step: string; marks: number }[];
  mistakes: string[];
  videoRef: string | null;
  authored: boolean;
}

function toBank(q: MockQuestion, authored: boolean): BankQuestion | null {
  const st = subtopicById.get(q.subtopicId);
  const chapter = st ? chapterById.get(st.chapterId) : undefined;
  if (!st || !chapter) return null;
  return {
    id: q.id,
    type: q.type === 'AUDIO' ? 'SHORT_DESC' : q.type,
    text: q.text,
    maxMarks: q.maxMarks,
    allocatedSeconds: q.allocatedSeconds,
    subtopicId: st.id,
    subtopicName: st.name,
    chapterId: chapter.id,
    chapterName: chapter.name,
    options: q.options ?? null,
    correctOptionIdx: q.correctOptionIdx ?? null,
    correctAnswer: q.correctAnswer,
    tipsText: q.tipsText ?? '',
    strongHintText: q.strongHintText ?? '',
    explanation: [
      q.theoryRef,
      ...q.workedExamples.map((w, i) => `${i + 1}. ${w.step} — ${w.explanation}`),
    ]
      .filter(Boolean)
      .join('\n'),
    markingScheme: q.markingScheme,
    mistakes: q.commonErrors.map((e) => e.description),
    videoRef: embeddableVideo(q.videoRef) ? (q.videoRef ?? null) : null,
    authored,
  };
}

export const BANK_PAGE = 30;

export function searchBank(args: {
  subjectId: string;
  workspace?: string | null;
  q?: string;
  chapterId?: string;
  type?: string;
}): { total: number; results: BankQuestion[] } {
  const needle = args.q?.trim().toLowerCase() ?? '';
  const pool = [
    ...AUTHORED.filter((a) => a.workspace === (args.workspace ?? null)).map((a) =>
      toBank(a.question, true),
    ),
    ...ALL_QUESTIONS.map((q) => toBank(q, false)),
  ].filter((b): b is BankQuestion => {
    if (!b) return false;
    if (chapterById.get(b.chapterId)?.subjectId !== args.subjectId) return false;
    if (args.chapterId && b.chapterId !== args.chapterId) return false;
    if (!isEnabledQuestionType(b.type)) return false;
    if (args.type && b.type !== args.type) return false;
    if (!needle) return true;
    return `${b.text} ${b.subtopicName} ${b.chapterName}`.toLowerCase().includes(needle);
  });
  return { total: pool.length, results: pool.slice(0, BANK_PAGE) };
}

export function itemFromQuestion(q: MockQuestion, index: number): TeamItem {
  const b = toBank(q, false);
  if (!b) throw new Error(`Question ${q.id} is not in the curriculum tree.`);
  return bankToItem(b, index);
}

export function bankToItem(b: BankQuestion, index: number): TeamItem {
  return {
    index,
    type: b.type,
    question: b.text,
    answer:
      b.type === 'MCQ' && b.options && b.correctOptionIdx !== null
        ? b.options[b.correctOptionIdx]
        : b.correctAnswer,
    marks: b.maxMarks,
    lightHint: b.tipsText || b.strongHintText,
    strongHint: '',
    concept: b.subtopicName,
    subtopicId: b.subtopicId,
    options: b.options,
    correctOptionIdx: b.correctOptionIdx,
    explanation: b.explanation,
    markingScheme: b.markingScheme,
    mistakes: b.mistakes,
    allocatedSeconds: null,
    wordLimit: null,
    videoRef: b.videoRef,
    bankId: b.id,
    aiDrafted: [],
  };
}

export function publishedPaper(args: {
  id: string;
  title: string;
  subjectId: string;
  subjectName: string;
  board: Board;
  grade: Grade;
  classroomId: string;
  items: TeamItem[];
}): { paper: MockPaper; questions: MockQuestion[] } {
  const questions = args.items.map((item, i) =>
    authoredQuestion({
      ...item,
      id: `${args.id}_q${i + 1}`,
      subtopicId: item.subtopicId ?? tagConcept(item.question, args.subjectId)?.subtopicId ?? '',
      board: args.board,
      grade: args.grade,
      tags: [],
    }),
  );
  return {
    paper: {
      id: args.id,
      title: args.title,
      subjectId: args.subjectId,
      subjectName: args.subjectName,
      board: args.board,
      grade: args.grade,
      questionIds: questions.map((q) => q.id),
      totalMarks: questions.reduce((sum, q) => sum + q.maxMarks, 0),
      totalSeconds: paperSeconds(args.items),
      timerMode: 'ENFORCED',
      mode: 'EXAM',
      examYear: null,
      source: 'teacher',
      createdAt: new Date().toISOString(),
      classroomId: args.classroomId,
    },
    questions,
  };
}
