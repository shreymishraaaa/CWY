import type {
  CustomPaperItem,
  QuestionImageItem,
  QuestionType,
  SimilarQuestionItem,
  VideoDTO,
} from './domain';

export type PaperQuestionType = Exclude<QuestionType, 'AUDIO'>;

export const ENABLED_QUESTION_TYPES: readonly PaperQuestionType[] = [
  'MCQ',
  'SHORT_DESC',
  'MEDIUM_DESC',
  'LONG_DESC',
];

export const isEnabledQuestionType = (type: QuestionType | null | undefined): boolean =>
  !!type && (ENABLED_QUESTION_TYPES as readonly string[]).includes(type);

export const TEAM_PARTS = ['T', 'E', 'A', 'M'] as const;
export type TeamPart = (typeof TEAM_PARTS)[number];

export const TEAM_PART_LABEL: Record<TeamPart, string> = {
  T: 'Hint',
  E: 'Explanation',
  A: 'Answer',
  M: 'Common mistakes',
};

export interface MarkingStepDTO {
  step: string;
  marks: number;
}

export const schemeTotal = (scheme: readonly MarkingStepDTO[] | null | undefined): number =>
  (scheme ?? []).reduce((sum, s) => sum + (Number(s.marks) || 0), 0);

const blank = (s: string | null | undefined): boolean => !s?.trim();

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

export const SIMILAR_PER_QUESTION = 2;

const sameChoice = (option: string): string =>
  option.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '');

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

export const WORD_LIMIT: Record<PaperQuestionType, number | null> = {
  MCQ: null,
  SHORT_DESC: 40,
  MEDIUM_DESC: 80,
  LONG_DESC: 150,
};

export function wordLimitFor(item: {
  type?: QuestionType | null;
  wordLimit?: number | null;
}): number | null {
  const type = item.type ?? 'SHORT_DESC';
  if (type === 'MCQ' || type === 'AUDIO') return null;
  return item.wordLimit ?? WORD_LIMIT[type];
}

export function defaultAllocatedSeconds(type: QuestionType, marks: number): number {
  if (type === 'MCQ') return 60;
  return Math.min(600, Math.max(60, Math.round(90 * marks)));
}

export function questionSeconds(item: {
  type?: QuestionType | null;
  marks?: number | null;
  allocatedSeconds?: number | null;
}): number {
  return (
    item.allocatedSeconds ?? defaultAllocatedSeconds(item.type ?? 'SHORT_DESC', item.marks ?? 1)
  );
}

export function paperSeconds(
  items: readonly {
    type?: QuestionType | null;
    marks?: number | null;
    allocatedSeconds?: number | null;
  }[],
): number {
  return items.reduce((sum, i) => sum + questionSeconds(i), 0);
}

export function wordCount(text: string): number {
  const flat = text.replace(/\$\$[\s\S]+?\$\$|\$[^$]+?\$/g, ' F ');
  return flat.split(/\s+/).filter(Boolean).length;
}

export function youTubeVideoId(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const match = /(?:v=|youtu\.be\/|embed\/)([\w-]{11})/.exec(ref);
  return match ? match[1]! : /^[\w-]{11}$/.test(ref) ? ref : null;
}

export function youTubeEmbedUrl(ref: string | null | undefined): string | null {
  const id = youTubeVideoId(ref);
  return id ? `https://www.youtube.com/embed/${id}` : null;
}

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

function searchTerms(...path: Array<string | null | undefined>): string {
  return path
    .map((p) => p?.trim().replace(/\s+/g, ' '))
    .filter((p): p is string => Boolean(p))
    .join(' ');
}

export function videoSearchFor(...path: Array<string | null | undefined>): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(searchTerms(...path))}`;
}

export const QUESTION_VIDEOS = { min: 3, max: 3 } as const;

export interface VideoPlace {
  boardLabel: string;
  gradeLabel: string;
  subjectName: string;
  chapterName: string;
  subtopicName: string;
}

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

export function paperCodeFor(paperId: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < paperId.length; i += 1) {
    h ^= paperId.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return String((h >>> 0) % 1_000_000).padStart(6, '0');
}

export interface ConceptOption {
  subtopicId: string;
  name: string;
  chapterId: string;
  chapterName: string;
  unitId: string;
  unitName: string;
}

export interface ConceptTopicGroup {
  chapterId: string;
  chapterName: string;
  options: ConceptOption[];
}

export interface ConceptUnitGroup {
  unitId: string;
  unitName: string;
  topics: ConceptTopicGroup[];
}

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

export function conceptPlaceLabel(
  option: Pick<ConceptOption, 'name' | 'chapterName'> & { unitName?: string | null },
): string {
  return [option.name, option.chapterName, option.unitName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' · ');
}

export type ConceptTagResult = (ConceptOption & { sure: boolean }) | null;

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
  videoRef: string | null;
  videos: VideoDTO[];
  images: QuestionImageItem[];
  authored: boolean;
}

export interface QuestionBankPage {
  total: number;
  results: BankQuestionDTO[];
  chapters: { id: string; name: string; unitId: string; unitName: string }[];
}

export const BANK_PAGE = 30;

export type ContentIngestMode = 'FROM_CONTENT' | 'SAME' | 'SIMILAR';

export interface ContentCandidate {
  key: string;
  source: string;
  item: CustomPaperItem;
  tagSure: boolean;
}

export interface ContentIngestResult {
  candidates: ContentCandidate[];
  note: string | null;
}
