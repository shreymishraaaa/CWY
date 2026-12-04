/**
 * Setting a paper — the rules the editor, the API and the exam all read.
 *
 * Browser-safe on purpose (it imports only types): the paper editor shows the
 * same "about N min" and "answer in ≤ N words" that publish stamps on the
 * Question rows, and the exam embeds the same videos the editor said it could.
 * Each rule had a copy in the prototype with a comment saying "if one changes,
 * change both" — which is the copy that drifts. One copy, here.
 */

import type {
  CustomPaperItem,
  QuestionImageItem,
  QuestionType,
  SimilarQuestionItem,
  VideoDTO,
} from './domain';

/** A paper never carries an audio question; the editor's four types. */
export type PaperQuestionType = Exclude<QuestionType, 'AUDIO'>;

/**
 * The question types a paper may carry: options and written answers.
 *
 * Restricted at the WRITERS of `Paper.questionIds` (seed, publish, practice,
 * drills, diagnostic) and at the authoring forms, not at each reader: a paper
 * that holds supported types can use the same exam, reports and cards.
 */
export const ENABLED_QUESTION_TYPES: readonly PaperQuestionType[] = [
  'MCQ',
  'SHORT_DESC',
  'MEDIUM_DESC',
  'LONG_DESC',
];

export const isEnabledQuestionType = (type: QuestionType | null | undefined): boolean =>
  !!type && (ENABLED_QUESTION_TYPES as readonly string[]).includes(type);

// ─────────────────────────── TEAM ───────────────────────────

/**
 * The four parts of a question's support, in the client's order: a Hint (one
 * per question), Explanation (a line of theory, then the worked steps), the
 * Answer with its marking scheme, and common Mistakes.
 */
export const TEAM_PARTS = ['T', 'E', 'A', 'M'] as const;
export type TeamPart = (typeof TEAM_PARTS)[number];

export const TEAM_PART_LABEL: Record<TeamPart, string> = {
  T: 'Hint',
  E: 'Explanation',
  A: 'Answer',
  M: 'Common mistakes',
};

/** One step of a marking scheme. Steps must total the question's marks. */
export interface MarkingStepDTO {
  step: string;
  marks: number;
}

export const schemeTotal = (scheme: readonly MarkingStepDTO[] | null | undefined): number =>
  (scheme ?? []).reduce((sum, s) => sum + (Number(s.marks) || 0), 0);

const blank = (s: string | null | undefined): boolean => !s?.trim();

/** Which TEAM parts of an item still have nothing in them. */
export function blankTeamParts(item: {
  lightHint?: string | null;
  strongHint?: string | null;
  explanation?: string | null;
  answer?: string | null;
  markingScheme?: readonly MarkingStepDTO[] | null;
  mistakes?: readonly string[] | null;
}): TeamPart[] {
  return TEAM_PARTS.filter((part) => {
    switch (part) {
      case 'T':
        // One hint per question, kept in `lightHint`; `strongHint` is retired.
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

/**
 * A written question that has no marking scheme yet — what an upload drafts one
 * for while it is read, and what the editor's "Generate marking schemes" fills.
 * An MCQ is marked by its key and never has one. `type` must be resolved
 * (`questionTypeFor` on the server; the editor's rows always carry one).
 */
export function lacksMarkingScheme(item: {
  type?: string | null;
  question?: string | null;
  markingScheme?: readonly MarkingStepDTO[] | null;
}): boolean {
  return (
    item.type !== 'MCQ' &&
    !blank(item.question) &&
    !(item.markingScheme ?? []).some((s) => s.step.trim())
  );
}

// ─────────────────────────── similar questions ───────────────────────────

/**
 * How many similar questions a paper question carries: one for try 2, one for
 * try 3. A row with fewer still publishes — its missing tries ask the paper's
 * own question again — but the editor says so.
 */
export const SIMILAR_PER_QUESTION = 2;

/** Normalise a choice for comparison: case, spacing and a trailing full stop. */
const sameChoice = (option: string): string =>
  option.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '');

/**
 * Why a similar question cannot be published under this row, or null.
 *
 * The one rule, read by the paper editor, the AI drafting step (which drops a
 * draft that breaks it) and publish (which refuses one). "Similar but not the
 * same" is checked where it can be checked mechanically: a question that
 * repeats the row's wording, or an MCQ with the row's very option set, would
 * let a student carry the answer over from memory.
 *
 * Unless it shows a picture its row does not: "Identify the asana" about
 * another asana is a different question in the same words, and the same four
 * names with another one right carry nothing over. And choices that are
 * pictures are told apart by their pictures — their text is only a label, the
 * row's "Figure (a)" again — so their labels are not compared; the row's own
 * pictures under the row's own question still are the same question.
 *
 * `row.images` is what tells the row's pictures from new ones. `toDraw` is for
 * the drafting step, whose pictures are still to be drawn when it checks.
 */
export function similarQuestionProblem(
  row: {
    type: QuestionType;
    question: string;
    options?: string[] | null;
    images?: readonly QuestionImageItem[] | null;
  },
  similar: SimilarQuestionItem,
  toDraw: { picture?: boolean; choices?: boolean } = {},
): string | null {
  const question = similar.question?.trim() ?? '';
  if (!question) return 'has no question text';
  const rowKeys = new Set((row.images ?? []).map((image) => image.key));
  const images = similar.images ?? [];
  const newPicture =
    toDraw.picture || toDraw.choices || images.some((image) => !rowKeys.has(image.key));
  if (!newPicture && sameChoice(question) === sameChoice(row.question)) {
    return 'repeats the original question';
  }
  if (row.type === 'MCQ') {
    const raw = similar.options ?? [];
    const options = raw.map((o) => o.trim()).filter(Boolean);
    if (options.length < 2 || options.length > 6) return 'needs two to six options';
    // The index points into the choices as written, blanks and all — the
    // editor drops blanks only on save — so check the choice it marks.
    const idx = similar.correctOptionIdx;
    if (idx === null || idx === undefined || !Number.isInteger(idx) || !raw[idx]?.trim()) {
      return 'needs a correct choice';
    }
    const pictureChoices =
      toDraw.choices ||
      raw.every((o, i) => !o.trim() || images.some((image) => image.option === i));
    const original = new Set((row.options ?? []).map(sameChoice));
    if (
      !newPicture &&
      !pictureChoices &&
      original.size > 0 &&
      options.every((o) => original.has(sameChoice(o)))
    ) {
      return 'reuses the original options';
    }
    return null;
  }
  if (similar.options?.length) return 'has options, but the question is written-answer';
  if (!similar.answer?.trim()) return 'has no answer';
  return null;
}

// ─────────────────────────── time and length ───────────────────────────

/**
 * How long a written answer should run, in words, by type — used when the
 * teacher leaves the limit alone. The CBSE pattern (two or three sentences, a
 * paragraph, a page side). These are CWY's defaults, not a board's rule; the
 * teacher can set any question's limit. An MCQ has no written answer to limit.
 */
export const WORD_LIMIT: Record<PaperQuestionType, number | null> = {
  MCQ: null,
  SHORT_DESC: 40,
  MEDIUM_DESC: 80,
  LONG_DESC: 150,
};

/** The limit a question carries: the teacher's, else the type's default. */
export function wordLimitFor(item: {
  type?: QuestionType | null;
  wordLimit?: number | null;
}): number | null {
  const type = item.type ?? 'SHORT_DESC';
  if (type === 'MCQ' || type === 'AUDIO') return null;
  return item.wordLimit ?? WORD_LIMIT[type];
}

/**
 * The time a question gets when the teacher leaves it alone: a minute for an
 * MCQ, 90 s a mark for a written answer, between one and ten minutes.
 *
 * This is the publish rule (`questionFieldsFromItem` in `@cwy/core` reads
 * here), so leaving the editor's Time field alone changes nothing.
 */
export function defaultAllocatedSeconds(type: QuestionType, marks: number): number {
  if (type === 'MCQ') return 60;
  return Math.min(600, Math.max(60, Math.round(90 * marks)));
}

/** A question's own time: the teacher's, else the default for its type and marks. */
export function questionSeconds(item: {
  type?: QuestionType | null;
  marks?: number | null;
  allocatedSeconds?: number | null;
}): number {
  return (
    item.allocatedSeconds ?? defaultAllocatedSeconds(item.type ?? 'SHORT_DESC', item.marks ?? 1)
  );
}

/**
 * A whole paper's time: the sum of its questions' own times. Read by the
 * editor's "about N min", the printed paper's "time allowed" and publish's
 * `Paper.totalSeconds`, so all three are the same figure.
 *
 * There are exactly two clocks in an exam — this one and each question's own —
 * and nothing else. A separate reading window for written answers used to sit
 * in front of the question clock; it was removed, not hidden.
 */
export function paperSeconds(
  items: readonly {
    type?: QuestionType | null;
    marks?: number | null;
    allocatedSeconds?: number | null;
  }[],
): number {
  return items.reduce((sum, i) => sum + questionSeconds(i), 0);
}

/**
 * Words in an answer, as a limit counts them. A formula in `$…$` is one word
 * however long its LaTeX is — a student writes `$x^2 + 2x + 1$` as one
 * expression, not seven tokens.
 */
export function wordCount(text: string): number {
  const flat = text.replace(/\$\$[\s\S]+?\$\$|\$[^$]+?\$/g, ' F ');
  return flat.split(/\s+/).filter(Boolean).length;
}

// ─────────────────────────── video ───────────────────────────

/**
 * The id of the ONE video a link names — a watch, share or embed link, or a
 * bare id — and null for anything else, a search included.
 */
export function youTubeVideoId(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const match = /(?:v=|youtu\.be\/|embed\/)([\w-]{11})/.exec(ref);
  return match ? match[1]! : /^[\w-]{11}$/.test(ref) ? ref : null;
}

/**
 * The embed URL for a link that names one video, and null for anything else.
 * The exam plays the first kind in place; a search goes to the video library.
 */
export function youTubeEmbedUrl(ref: string | null | undefined): string | null {
  const id = youTubeVideoId(ref);
  return id ? `https://www.youtube.com/embed/${id}` : null;
}

/**
 * What a video link SEARCHES for — the `search_query` of a YouTube results
 * link, as `videoSearchFor` writes them — or null for anything else. A search
 * page cannot be framed, so the student's video library runs this query
 * through `GET /videos/search` and plays the videos it finds in place.
 */
export function youTubeSearchQuery(ref: string | null | undefined): string | null {
  if (!ref) return null;
  try {
    const url = new URL(ref);
    if (!/(^|\.)youtube\.com$/.test(url.hostname) || url.pathname !== '/results') return null;
    const query = url.searchParams.get('search_query')?.trim();
    return query ? query : null;
  } catch {
    return null;
  }
}

/** Search terms from a syllabus path: the parts that are there, in order. */
function searchTerms(...path: Array<string | null | undefined>): string {
  return path
    .map((p) => p?.trim().replace(/\s+/g, ' '))
    .filter((p): p is string => Boolean(p))
    .join(' ');
}

/**
 * The third-attempt video when nobody chose one: a search for the sub-topic.
 *
 * A question must not reach a student's third attempt with no video at all,
 * and a search is honest about not being a vetted pick.
 */
export function videoSearchFor(...path: Array<string | null | undefined>): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(searchTerms(...path))}`;
}

/**
 * How many videos a question carries: three — the most watched of the
 * relevant ones, the newest still widely watched, and the best of both
 * (`pickVideos` in @cwy/utilities) — so a student who finds one unhelpful has
 * two more. `min` is what a question should have: fewer makes the finder try
 * the topic and the editor say so. `max` is what one may carry; a row stored
 * when it was five reads back as its first three (`storedVideos`). A question
 * with fewer still publishes, and the exam falls back to a live search.
 */
export const QUESTION_VIDEOS = { min: 3, max: 3 } as const;

/** Where a question sits, as its video search reads it. */
export interface VideoPlace {
  boardLabel: string;
  gradeLabel: string;
  subjectName: string;
  chapterName: string;
  subtopicName: string;
}

/**
 * The YouTube searches for one question, from the most specific to the
 * broadest. `focus` is what the question itself is about — the reader's
 * concept label for it — and is searched first; the sub-topic is what every
 * question in it shares; the topic (a Chapter in the schema) is the fallback
 * when neither finds two.
 *
 * Every search opens with the board and class, which is what keeps Class 10
 * CBSE trigonometry from returning a university lecture. A part that only
 * repeats a broader one is dropped, so no search is spent twice.
 */
export function questionVideoQueries(
  place: VideoPlace,
  focus?: string | null,
): { specific: string | null; general: string; broad: string | null } {
  const lead = [place.boardLabel, `Class ${place.gradeLabel}`, place.subjectName] as const;
  const general = searchTerms(...lead, place.subtopicName || place.chapterName);
  const broad =
    place.subtopicName && place.chapterName.trim() ? searchTerms(...lead, place.chapterName) : '';
  const named = (part: string | null | undefined) => (part ?? '').trim().toLowerCase();
  const sameAsPlace =
    !named(focus) ||
    named(place.subtopicName).includes(named(focus)) ||
    named(place.chapterName).includes(named(focus));
  const specific = sameAsPlace ? '' : searchTerms(...lead, focus);
  return {
    specific: specific && specific !== general ? specific : null,
    general,
    broad: broad && broad !== general ? broad : null,
  };
}

// ─────────────────────────── the paper code ───────────────────────────

/**
 * A paper's printed code: six digits, a pure function of its id.
 *
 * Printed in boxes on the question paper and the OMR sheet, and read back by
 * whoever files or scans them, so it must be stable across reloads, devices and
 * deploys — FNV-1a over the id, nothing random. Pass the PUBLISHED paper's id
 * once there is one, so the class report and the sheets carry the same code.
 */
export function paperCodeFor(paperId: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < paperId.length; i += 1) {
    h ^= paperId.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return String((h >>> 0) % 1_000_000).padStart(6, '0');
}

// ─────────────────────────── concept tags and the bank ───────────────────────────

/** A sub-topic a question in this subject can be tagged with. */
export interface ConceptOption {
  subtopicId: string;
  name: string;
  chapterId: string;
  /** Shown as "Topic" — a Chapter in the schema. */
  chapterName: string;
  /**
   * The unit its topic sits in. Carried so a picker can group Unit › Topic:
   * two units can each hold a topic of the same name, and grouping by the
   * topic's name alone merged them into one list.
   */
  unitId: string;
  unitName: string;
}

/** One topic of a picker, under its unit, with the options filed in it. */
export interface ConceptTopicGroup {
  chapterId: string;
  chapterName: string;
  options: ConceptOption[];
}

/** One unit of a picker: its topics, in the order the options arrived. */
export interface ConceptUnitGroup {
  unitId: string;
  unitName: string;
  topics: ConceptTopicGroup[];
}

/**
 * Concept options grouped Unit › Topic, for every picker that lists them.
 *
 * Keyed by id, never by name: the same topic name in two units is two topics.
 * Order is the options' own — `subjectConcepts` returns them in syllabus order
 * (unit, then topic, then sub-topic) — so nothing here sorts.
 */
export function groupConceptsByUnit(concepts: readonly ConceptOption[]): ConceptUnitGroup[] {
  const units = new Map<string, ConceptUnitGroup>();
  const topics = new Map<string, ConceptTopicGroup>();
  for (const option of concepts) {
    let unit = units.get(option.unitId);
    if (!unit) {
      unit = { unitId: option.unitId, unitName: option.unitName, topics: [] };
      units.set(option.unitId, unit);
    }
    let topic = topics.get(option.chapterId);
    if (!topic) {
      topic = { chapterId: option.chapterId, chapterName: option.chapterName, options: [] };
      topics.set(option.chapterId, topic);
      unit.topics.push(topic);
    }
    topic.options.push(option);
  }
  return [...units.values()];
}

/**
 * Where a tagged sub-topic sits, most specific first: "HCF and LCM · Real
 * Numbers · Number Systems". A part that is empty — a tag from before units
 * were carried — is left out rather than printed as a stray separator.
 */
export function conceptPlaceLabel(
  option: Pick<ConceptOption, 'name' | 'chapterName'> & { unitName?: string | null },
): string {
  return [option.name, option.chapterName, option.unitName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' · ');
}

/** A tag, and whether anything in the question actually named it. */
export type ConceptTagResult = (ConceptOption & { sure: boolean }) | null;

/**
 * A bank question as the paper editor's picker shows it. Teacher-only: it
 * carries the answer key and scheme, which is what lets it arrive in a paper
 * with its TEAM already written.
 */
export interface BankQuestionDTO {
  id: string;
  type: PaperQuestionType;
  text: string;
  maxMarks: number;
  allocatedSeconds: number;
  subtopicId: string;
  subtopicName: string;
  chapterId: string;
  chapterName: string;
  unitName: string;
  options: string[] | null;
  correctOptionIdx: number | null;
  correctAnswer: string;
  tipsText: string;
  strongHintText: string;
  explanation: string;
  markingScheme: MarkingStepDTO[];
  mistakes: string[];
  wordLimit: number | null;
  /** Only a link someone chose; a generated search is not carried into a paper. */
  videoRef: string | null;
  /** The videos found for it, carried into a paper with the question. */
  videos: VideoDTO[];
  /** Its pictures, which a paper row picked from the bank keeps. */
  images: QuestionImageItem[];
  /** Written in this workspace, as opposed to CWY's shared bank. */
  authored: boolean;
}

export interface QuestionBankPage {
  total: number;
  results: BankQuestionDTO[];
  /** The topic filter's choices, in syllabus order, each under its unit. */
  chapters: { id: string; name: string; unitId: string; unitName: string }[];
}

/** The page size of `GET /teacher/question-bank`. */
export const BANK_PAGE = 30;

// ─────────────────────────── from your content ───────────────────────────

/** What to make of a teacher's material. "Only ticked" is the review step, not a mode. */
export type ContentIngestMode = 'FROM_CONTENT' | 'SAME' | 'SIMILAR';

/** One question read out of the material, for the teacher to tick or not. */
export interface ContentCandidate {
  key: string;
  /** Where in the material it came from, so the teacher can check it. */
  source: string;
  item: CustomPaperItem;
  /** False when nothing in the question named a sub-topic and the tag is a guess. */
  tagSure: boolean;
}

export interface ContentIngestResult {
  candidates: ContentCandidate[];
  /** Said on the page — e.g. that AI was unavailable and a plain reading stood in. */
  note: string | null;
}
