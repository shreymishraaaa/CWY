/**
 * Setting a paper — the parts of the teacher's editor the product does not have.
 *
 * The product's editor (`CustomPaperPanel`) carries a light hint, a strong hint,
 * a model answer and a free-text concept, and its AI fill writes only into blank
 * fields and switches itself off once they are full. The client asked for more:
 *
 *  - a **TEAM** section per question — Tips, Explanation, the Answer with its
 *    marking scheme, common Mistakes — drafted by AI, editable, re-draftable;
 *  - a **time** the teacher sets, not only one derived at publish;
 *  - a **word limit** per question type;
 *  - a **concept tag** that points at the syllabus and can be re-tagged;
 *  - a way to pull questions **from the bank** into a paper.
 *
 * Everything here is the prototype's model of that, shared by the editor and
 * the mock routes so the two cannot disagree. Storing it is [backend]: the
 * product's `CustomPaperItem` has none of these fields.
 */
import type { Board, CustomPaperItem, Grade, QuestionType } from '@cwy/config/contracts';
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

// ─────────────────────────── time and length ───────────────────────────

/**
 * How long a student's answer should run, in words, by type.
 *
 * The CBSE pattern: a short answer is two or three sentences, a medium one a
 * paragraph, a long one a page side. An MCQ has no written answer to limit.
 * These are the prototype's defaults, not the client's — a teacher can set
 * a different limit on any question.
 */
export const WORD_LIMIT: Record<PaperQuestionType, number | null> = {
  MCQ: null,
  SHORT_DESC: 40,
  MEDIUM_DESC: 80,
  LONG_DESC: 150,
};

/**
 * The time a question gets when the teacher leaves it alone.
 *
 * The product's rule, `allocatedSecondsFor` in
 * `packages/core/src/teacherOverview.ts` — what publish stamps on every
 * question today. Copied rather than imported because that module imports
 * Prisma at the top and cannot load in a browser; if one changes, change both.
 */
export function defaultAllocatedSeconds(type: PaperQuestionType, marks: number): number {
  if (type === 'MCQ') return 60;
  return Math.min(600, Math.max(60, Math.round(90 * marks)));
}

/**
 * How long the answer box stays shut on this question, in seconds.
 *
 * Subjective questions only — the client asked for a reading window on written
 * answers, where a student who starts typing at once is writing before they
 * have read. Zero means the box opens with the question.
 */
export function readingSeconds(item: {
  type?: QuestionType | null;
  answerUnlockSeconds?: number | null;
}): number {
  if (item.type === 'MCQ') return 0;
  return Math.max(0, Math.round(item.answerUnlockSeconds ?? 0));
}

/**
 * A whole paper's time: each question's own time plus its reading window.
 *
 * One definition, read by the editor's "about N min" and by publish, so the
 * figure a teacher sees is the one the student's clock counts down from.
 */
export function paperSeconds(items: TeamItem[]): number {
  return items.reduce(
    (sum, i) =>
      sum +
      (i.allocatedSeconds ?? defaultAllocatedSeconds(i.type ?? 'SHORT_DESC', i.marks ?? 1)) +
      readingSeconds(i),
    0,
  );
}

/**
 * A link the exam can play in place, or null.
 *
 * The exam panel embeds only a link that names one video — a watch, share or
 * embed URL — and silently shows nothing for anything else, a search included.
 * That is `youTubeEmbed` in `components/exam/AnswerPanel.tsx`, restated because
 * the product keeps it private; if one changes, change both.
 */
export function embeddableVideo(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const id = /(?:v=|youtu\.be\/|embed\/)([\w-]{11})/.exec(ref)?.[1];
  return id ?? (/^[\w-]{11}$/.test(ref) ? ref : null);
}

/**
 * Words in an answer, as a limit counts them.
 *
 * A formula in `$…$` is one word however long its LaTeX is — a student writes
 * `$x^2 + 2x + 1$` as one expression, not seven tokens.
 */
export function wordCount(text: string): number {
  const flat = text.replace(/\$\$[\s\S]+?\$\$|\$[^$]+?\$/g, ' F ');
  return flat.split(/\s+/).filter(Boolean).length;
}

// ─────────────────────────── the item ───────────────────────────

export const TEAM_PARTS = ['T', 'E', 'A', 'M'] as const;
export type TeamPart = (typeof TEAM_PARTS)[number];

export const TEAM_PART_LABEL: Record<TeamPart, string> = {
  T: 'Tips',
  E: 'Explanation',
  A: 'Answer',
  M: 'Common mistakes',
};

/** The product's item, plus what the client's editor adds. */
export interface TeamItem extends CustomPaperItem {
  /** E — a line of theory, then the worked steps, one per line. */
  explanation?: string;
  /** A — where the marks are. Must total the question's marks. */
  markingScheme?: { step: string; marks: number }[];
  /** M — the slips this question invites, most common first. */
  mistakes?: string[];
  /** Set by the teacher. Absent or null means `defaultAllocatedSeconds`. */
  allocatedSeconds?: number | null;
  /** Absent or null means `WORD_LIMIT` for the type. */
  wordLimit?: number | null;
  /** The reading window before the answer box opens. See `readingSeconds`. */
  answerUnlockSeconds?: number | null;
  /** A video the teacher chose for the third-attempt lifeline. Blank means the sub-topic's. */
  videoRef?: string | null;
  /** The sub-topic the concept names — the tag, as opposed to its label. */
  subtopicId?: string | null;
  /** The bank question this row was taken from, so the bank can say "in this paper". */
  bankId?: string | null;
  /** Parts the AI wrote and the teacher has not touched since — shown as a draft. */
  aiDrafted?: TeamPart[];
}

const blank = (s: string | null | undefined): boolean => !s?.trim();

/** Which TEAM parts still have nothing in them. */
export function blankParts(item: TeamItem): TeamPart[] {
  return TEAM_PARTS.filter((part) => {
    switch (part) {
      case 'T':
        return blank(item.lightHint) || blank(item.strongHint);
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

// ─────────────────────────── concept tagging ───────────────────────────

export interface ConceptOption {
  subtopicId: string;
  name: string;
  chapterName: string;
}

/** Every sub-topic a paper in this subject can be tagged with, in syllabus order. */
export function conceptsFor(subjectId: string): ConceptOption[] {
  const subject = subjectById.get(subjectId);
  return (subject?.units ?? []).flatMap((u) =>
    u.chapters.flatMap((c) =>
      c.subtopics.map((st) => ({ subtopicId: st.id, name: st.name, chapterName: c.name })),
    ),
  );
}

/**
 * The words that say nothing about which sub-topic a question is on.
 *
 * A stoplist rather than a length cut: the short words are often the whole
 * signal — HCF, LCM, GST, AP — and dropping everything under four letters
 * tagged "Find the HCF and LCM of 12 and 18" as grouped data.
 */
const STOPWORDS = new Set(
  // The short words matter most: without "of" here, "Zeroes of a polynomial"
  // matched nearly every question in the subject, and called it a sure match.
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

/**
 * The "AI" tag: the sub-topic whose name shares most words with the question.
 *
 * `sure` is false when nothing overlapped and the pick is a guess, so the editor
 * can say "check this one" rather than presenting a guess as a reading.
 */
export function tagConcept(
  text: string,
  subjectId: string,
  /** Only this topic's sub-topics — when the teacher has said which topic the material is. */
  chapterId?: string,
): (ConceptOption & { sure: boolean }) | null {
  const inTopic = chapterId ? chapterById.get(chapterId)?.name : undefined;
  const options = conceptsFor(subjectId).filter((c) => !inTopic || c.chapterName === inTopic);
  if (options.length === 0) return null;
  const asked = words(text);
  let best = options[0];
  let bestScore = 0;
  // A word counts if it is part of a name's word, or the other way round, at
  // four letters or more: "rational" has to find "Irrational numbers", and
  // whole-word matching sent it to Zeroes of a polynomial.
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

// ─────────────────────────── drafting TEAM ───────────────────────────

/*
 * Three wordings of each part, so "Regenerate" visibly regenerates. The light
 * hint points at the method and the strong one names the next step — the
 * product's `HINT_LADDER_RULES` distinction, kept in the prototype's copy.
 */
const LIGHT = [
  (t: string) => `Start from the definition of ${t} before substituting any numbers.`,
  (t: string) => `Name the idea this tests — ${t} — before you write anything else.`,
  (t: string) => `Underline what is given and what is asked; ${t} is what links the two.`,
];
const STRONG = [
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

/**
 * What the "AI" writes for the parts asked, for one question.
 *
 * `variant` picks a wording, so each regenerate produces a different draft;
 * the caller counts it. An MCQ's key is never guessed — the teacher picks the
 * correct option; the draft only writes out what that option says.
 */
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
    out.lightHint = LIGHT[v](topic);
    out.strongHint = STRONG[v](topic);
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

// ─────────────────────────── the bank ───────────────────────────

/**
 * Questions authored this session, which the bank then offers back.
 *
 * `POST /admin/questions` used to answer with an id and keep nothing, so the
 * bank was write-only: a teacher could add to it and never see the result.
 *
 * Each carries the workspace it was written in. A school teacher's question
 * goes into THAT school's bank, not CWY's shared one — the shared bank is
 * CWY's content, and one school's authoring must not appear in another's.
 */
export const AUTHORED: { question: MockQuestion; workspace: string | null; author: string }[] = [];

/**
 * A question as the Author page saves it, in the bank's own shape.
 *
 * The explanation's first line is the theory reference and each line after it
 * is a worked step — the same split the TEAM editor writes, so a question
 * authored here reads back the same when a paper pulls it from the bank.
 */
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
  // The two lifelines a question must never arrive without. A paper read off
  // a PDF has no explanation and no video, so both fall back to the sub-topic
  // — the same reference every bank question carries — rather than to nothing.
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
    answerUnlockSeconds: readingSeconds(p) || null,
  };
}

/** A bank question as the teacher's picker shows it — the answer key included, teacher-only. */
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
  answerUnlockSeconds: number | null;
  /** Only a link someone chose — the generated sub-topic search is not carried into a paper. */
  videoRef: string | null;
  authored: boolean;
}

function toBank(q: MockQuestion, authored: boolean): BankQuestion | null {
  const st = subtopicById.get(q.subtopicId);
  const chapter = st ? chapterById.get(st.chapterId) : undefined;
  if (!st || !chapter) return null;
  return {
    id: q.id,
    // A paper has no audio type; the editor has always read one as a short answer.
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
    answerUnlockSeconds: q.answerUnlockSeconds ?? null,
    videoRef: embeddableVideo(q.videoRef) ? (q.videoRef ?? null) : null,
    authored,
  };
}

export const BANK_PAGE = 30;

/**
 * Search the bank within one subject.
 *
 * Authored questions first — a teacher looking for the one she wrote this
 * morning should not have to page for it — then the bank in syllabus order.
 */
export function searchBank(args: {
  subjectId: string;
  /** The workspace asking — only its own authored questions come back. */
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
    if (args.type && b.type !== args.type) return false;
    if (!needle) return true;
    return `${b.text} ${b.subtopicName} ${b.chapterName}`.toLowerCase().includes(needle);
  });
  return { total: pool.length, results: pool.slice(0, BANK_PAGE) };
}

/** A mock question as a paper row, TEAM and all — how a published paper reads. */
export function itemFromQuestion(q: MockQuestion, index: number): TeamItem {
  const b = toBank(q, false);
  if (!b) throw new Error(`Question ${q.id} is not in the curriculum tree.`);
  return bankToItem(b, index);
}

/** A bank question as a new paper row, TEAM and all. */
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
    lightHint: b.tipsText,
    strongHint: b.strongHintText,
    concept: b.subtopicName,
    subtopicId: b.subtopicId,
    options: b.options,
    correctOptionIdx: b.correctOptionIdx,
    explanation: b.explanation,
    markingScheme: b.markingScheme,
    mistakes: b.mistakes,
    allocatedSeconds: null,
    wordLimit: null,
    answerUnlockSeconds: b.answerUnlockSeconds,
    videoRef: b.videoRef,
    bankId: b.id,
    aiDrafted: [],
  };
}

// ─────────────────────────── publishing ───────────────────────────

/**
 * A teacher's paper as a student will sit it: a paper, and its questions in the
 * bank's shape, each carrying exactly what the editor last saved.
 *
 * A question nobody tagged is tagged here, from its own text — every report
 * groups by sub-topic, and an untagged one would fall out of all of them.
 */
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
      subtopicId:
        item.subtopicId ?? tagConcept(item.question, args.subjectId)?.subtopicId ?? '',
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
