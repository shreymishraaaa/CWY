import {
  blankTeamParts,
  gradeLabel,
  questionSeconds,
  schemeTotal,
  similarQuestionImages,
  storedVideos,
  storedQuestionImages,
  videoSearchFor,
  wordLimitFor,
  youTubeEmbedUrl,
  type BankQuestionDTO,
  type ConceptOption,
  type ConceptTagResult,
  type CustomPaperItem,
  type MarkingStepDTO,
  type PaperQuestionType,
  type QuestionType,
  type SimilarQuestionItem,
  type TeamPart,
  type VideoPlace,
} from '@cwy/config/contracts';
import { questionWithoutChoices } from './mcqChoices';
import { formatMarkingScheme, parseMarkingScheme } from './reports/markingScheme';
import { toSourceNotation, usesLatex } from './ai/plainMath';

export interface WorkedStep {
  step: string;
  explanation: string;
}

const STEP_SEPARATOR = ' — ';
const NUMBERED = /^\s*\d+[.)]\s*/;

function inlineSteps(line: string): string[] {
  const marker = (n: number, from: number): number => {
    const found = new RegExp(`(^|\\s)${n}\\.\\s+(?=\\D)`).exec(line.slice(from));
    return found ? from + found.index + found[1]!.length : -1;
  };
  const starts: number[] = [];
  for (let n = 1, from = 0; ; n += 1) {
    const at = marker(n, from);
    if (at < 0) break;
    starts.push(at);
    from = at + String(n).length + 1;
  }
  if (starts.length < 2) return [line];
  const head = line.slice(0, starts[0]).trim();
  const steps = starts.map((start, i) => line.slice(start, starts[i + 1]).trim());
  return head ? [head, ...steps] : steps;
}

export function explanationToSupport(
  explanation: string | null | undefined,
  fallbackTheory: string,
): { theoryRef: string; workedExamples: WorkedStep[] } {
  const [first = '', ...rest] = (explanation ?? '')
    .split('\n')
    .flatMap((line) => inlineSteps(line.trim()))
    .map((line) => line.trim())
    .filter(Boolean);
  const lines = NUMBERED.test(first) ? [first, ...rest] : rest;
  const theoryRef = first && !NUMBERED.test(first) ? first : fallbackTheory;
  return {
    theoryRef,
    workedExamples: lines.map((line, i) => {
      const flat = line.replace(NUMBERED, '');
      const at = flat.indexOf(STEP_SEPARATOR);
      return at > 0
        ? {
            step: flat.slice(0, at).trim(),
            explanation: flat.slice(at + STEP_SEPARATOR.length).trim(),
          }
        : { step: `Step ${i + 1}`, explanation: flat };
    }),
  };
}

export function supportToExplanation(
  theoryRef: string | null | undefined,
  workedExamples: unknown[] | null | undefined,
): string {
  const steps = (workedExamples ?? []).flatMap((raw, i) => {
    if (!raw || typeof raw !== 'object') return [];
    const { step, explanation } = raw as { step?: unknown; explanation?: unknown };
    const body = String(explanation ?? '')
      .replace(/\s*\n\s*/g, ' ')
      .trim();
    const head = String(step ?? '').trim();
    if (!body && !head) return [];
    return [
      head && head !== `Step ${i + 1}`
        ? `${i + 1}. ${head}${STEP_SEPARATOR}${body}`
        : `${i + 1}. ${body}`,
    ];
  });
  return [theoryRef?.trim(), ...steps].filter(Boolean).join('\n');
}

export interface CommonErrorRow {
  description: string;
  weight: number;
}

export function mistakesToCommonErrors(
  mistakes: readonly string[] | null | undefined,
): CommonErrorRow[] {
  return (mistakes ?? [])
    .map((m) => m.trim())
    .filter(Boolean)
    .map((description) => ({ description, weight: 1 }));
}

export function commonErrorsToMistakes(rows: unknown[] | null | undefined): string[] {
  return (rows ?? [])
    .map((row) =>
      typeof row === 'string'
        ? row
        : row && typeof row === 'object'
          ? String((row as { description?: unknown }).description ?? '')
          : '',
    )
    .map((m) => m.trim())
    .filter(Boolean);
}

export function fitScheme(steps: readonly MarkingStepDTO[], marks: number): MarkingStepDTO[] {
  const clean = steps.filter((s) => s.step.trim());
  if (clean.length === 0 || marks <= 0) return [];
  const total = schemeTotal(clean);
  if (total === marks) return clean.map((s) => ({ step: s.step.trim(), marks: s.marks }));

  const half = (n: number) => Math.round(n * 2) / 2;
  const scaled = clean.map((s) => ({
    step: s.step.trim(),
    marks: total > 0 ? Math.max(0.5, half((s.marks / total) * marks)) : half(marks / clean.length),
  }));
  const room = Math.max(1, Math.floor(marks * 2));
  const kept = scaled.slice(0, room);
  const others = schemeTotal(kept.slice(0, -1));
  const last = kept[kept.length - 1]!;
  last.marks = half(marks - others);
  if (last.marks <= 0) {
    kept.pop();
    return fitScheme(kept, marks);
  }
  return kept;
}

export interface TeamDraft {
  lightHint?: string;
  strongHint?: string;
  explanation?: string;
  answer?: string;
  markingScheme?: MarkingStepDTO[];
  mistakes?: string[];
}

export function partsToDraft(
  item: CustomPaperItem,
  asked: readonly TeamPart[],
  mode: 'fill' | 'rewrite',
): TeamPart[] {
  if (mode === 'rewrite') return [...new Set(asked)];
  const blanks = blankTeamParts(item);
  return asked.filter((part, i) => blanks.includes(part) && asked.indexOf(part) === i);
}

const correctOptionText = (item: CustomPaperItem): string | undefined =>
  item.type === 'MCQ' && item.correctOptionIdx !== null && item.correctOptionIdx !== undefined
    ? item.options?.[item.correctOptionIdx]?.trim() || undefined
    : undefined;

export function applyTeamDraft(
  item: CustomPaperItem,
  draft: TeamDraft,
  parts: readonly TeamPart[],
  mode: 'fill' | 'rewrite',
): CustomPaperItem {
  if (parts.length === 0) return item;
  const keep = (current: string | null | undefined, next: string | undefined): string =>
    mode === 'fill' && current?.trim() ? current : (next?.trim() ?? current ?? '');
  const marks = item.marks ?? 1;
  const out: CustomPaperItem = { ...item };

  if (parts.includes('T')) {
    out.lightHint = keep(item.lightHint, draft.lightHint);
    out.strongHint = keep(item.strongHint, draft.strongHint);
  }
  if (parts.includes('E')) out.explanation = keep(item.explanation, draft.explanation);
  if (parts.includes('A')) {
    const mcqAnswer = correctOptionText(item);
    out.answer =
      item.type === 'MCQ'
        ? mcqAnswer
          ? keep(item.answer, mcqAnswer)
          : item.answer
        : keep(item.answer, draft.answer);
    const hasScheme = Boolean(item.markingScheme?.length);
    if (!(mode === 'fill' && hasScheme) && draft.markingScheme?.length) {
      out.markingScheme = fitScheme(draft.markingScheme, marks);
    }
  }
  if (parts.includes('M')) {
    const hasMistakes = Boolean(item.mistakes?.some((m) => m.trim()));
    if (!(mode === 'fill' && hasMistakes) && draft.mistakes?.length) {
      out.mistakes = draft.mistakes.map((m) => m.trim()).filter(Boolean);
    }
  }
  out.aiDrafted = [...new Set([...(item.aiDrafted ?? []), ...parts])];
  return out;
}

const STOPWORDS = new Set(
  (
    'of an as is its to in on by at or it be if we us so do no up how why who all any are was were has have had can may not ' +
    'the and for with from that this what which find show prove give given state explain derive define write following true false ' +
    'about into their there them then than your each also only both when where does using used example examples diagram labelled ' +
    'relevant result assumptions make answer parts hence calculate value'
  ).split(' '),
);

const wordsOf = (s: string): Set<string> =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1 && !/^\d+$/.test(w) && !STOPWORDS.has(w)),
  );

const meets = (asked: string, named: string): boolean =>
  asked === named ||
  (asked.length >= 4 && named.includes(asked)) ||
  (named.length >= 4 && asked.includes(named));

export function tagConcept(
  text: string,
  options: readonly ConceptOption[],
  chapterId?: string,
): ConceptTagResult {
  const pool = chapterId ? options.filter((o) => o.chapterId === chapterId) : options;
  const asked = [...wordsOf(text)];
  let best: ConceptOption | null = null;
  let bestScore = 0;
  for (const option of pool) {
    const named = [...wordsOf(`${option.name} ${option.chapterName}`)];
    const score = asked.filter((a) => named.some((n) => meets(a, n))).length;
    if (score > bestScore) {
      best = option;
      bestScore = score;
    }
  }
  return best ? { ...best, sure: bestScore >= 2 } : null;
}

export type QuestionPlace = VideoPlace;

export function placeOf(
  board: string,
  grade: string,
  subjectName: string,
  fallbackChapter: string,
  tagged: Pick<ConceptOption, 'name' | 'chapterName'> | undefined,
  concept: string,
): QuestionPlace {
  return {
    boardLabel: board,
    gradeLabel: gradeLabel(grade),
    subjectName,
    chapterName: tagged?.chapterName ?? fallbackChapter,
    subtopicName: tagged?.name ?? concept,
  };
}

export function questionFieldsFromItem(
  item: CustomPaperItem,
  type: QuestionType,
  place: QuestionPlace,
) {
  const marks = item.marks ?? 1;
  const answer = item.answer.trim();
  const steps = (item.markingScheme ?? []).filter((s) => s.step.trim());
  const support = explanationToSupport(item.explanation, place.subtopicName || place.chapterName);
  const video =
    item.videoRef?.trim() ||
    videoSearchFor(
      place.boardLabel,
      `Class ${place.gradeLabel}`,
      place.subjectName,
      place.chapterName,
      place.subtopicName,
    );
  const isMcq = type === 'MCQ';
  return {
    type,
    maxMarks: marks,
    allocatedSeconds: questionSeconds({ type, marks, allocatedSeconds: item.allocatedSeconds }),
    wordLimit: wordLimitFor({ type, wordLimit: item.wordLimit }),
    prompt: (isMcq
      ? questionWithoutChoices(item.question, item.options ?? [])
      : item.question
    ).trim(),
    correctAnswer: answer,
    markingScheme: steps.length ? formatMarkingScheme(steps) : answer,
    tipsText: (item.lightHint ?? '').trim() || null,
    strongHintText: (item.strongHint ?? '').trim() || null,
    theoryRef: support.theoryRef || null,
    workedExamples: support.workedExamples,
    commonErrors: mistakesToCommonErrors(item.mistakes),
    videoRef: video,
    videos: storedVideos(item.videos),
    images: storedQuestionImages(item.images).filter(
      (image) => image.option == null || (isMcq && image.option < (item.options?.length ?? 0)),
    ),
    ...(isMcq ? { options: item.options ?? [], correctOptionIdx: item.correctOptionIdx ?? 0 } : {}),
  };
}

export function itemInSourceNotation(item: CustomPaperItem): CustomPaperItem {
  const latex = usesLatex([item.question, ...(item.options ?? [])].join(' '));
  const text = (value: string): string => toSourceNotation(value, latex);
  const maybe = (value: string | undefined): string | undefined =>
    value === undefined ? undefined : text(value);
  const steps = (scheme: { step: string; marks: number }[] | undefined) =>
    scheme?.map((s) => ({ ...s, step: text(s.step) }));
  return {
    ...item,
    answer: text(item.answer ?? ''),
    lightHint: maybe(item.lightHint),
    strongHint: maybe(item.strongHint),
    explanation: maybe(item.explanation),
    markingScheme: steps(item.markingScheme),
    mistakes: item.mistakes?.map(text),
    similar: item.similar?.map((s) => ({
      ...s,
      question: text(s.question ?? ''),
      answer: text(s.answer ?? ''),
      options: s.options ? s.options.map(text) : s.options,
      lightHint: maybe(s.lightHint),
      explanation: maybe(s.explanation),
      markingScheme: steps(s.markingScheme),
      mistakes: s.mistakes?.map(text),
    })),
  };
}

export function refersToFigure(question: string): boolean {
  return /\b(figures?|fig\.|diagrams?|graphs?|pictures?|(shown|given|drawn) (below|above|alongside|here)|adjoining)\b/i.test(
    question,
  );
}

export const SIMILAR_QUESTION_TAG = 'similar_question';

export function similarAsItem(row: CustomPaperItem, similar: SimilarQuestionItem): CustomPaperItem {
  const images = similarQuestionImages(similar.images);
  const own = images.filter((image) => image.option == null);
  const choices = images.filter((image) => image.option != null);
  return {
    ...row,
    question: similar.question,
    answer: similar.answer,
    options: similar.options ?? null,
    correctOptionIdx: similar.correctOptionIdx ?? null,
    lightHint: similar.lightHint ?? '',
    strongHint: '',
    explanation: similar.explanation ?? '',
    markingScheme: similar.markingScheme ?? [],
    mistakes: similar.mistakes ?? [],
    images: [
      ...(own.length
        ? own
        : refersToFigure(similar.question)
          ? (row.images ?? []).filter((image) => image.option == null)
          : []),
      ...choices,
    ],
    similar: undefined,
    aiDrafted: undefined,
    bankId: null,
  };
}

export interface BankRow {
  id: string;
  type: QuestionType;
  prompt: string | null;
  maxMarks: number;
  allocatedSeconds: number;
  options: unknown;
  correctOptionIdx: number | null;
  correctAnswer: string | null;
  tipsText: string | null;
  strongHintText: string | null;
  theoryRef: string | null;
  workedExamples: unknown[];
  markingScheme: string | null;
  commonErrors: unknown[];
  videoRef: string | null;
  videos: unknown[];
  images: unknown[];
  wordLimit: number | null;
  ownerTenantId: string | null;
  subtopic: {
    id: string;
    name: string;
    topic: { id: string; name: string; unit: { name: string } };
  };
}

export function bankQuestionFrom(row: BankRow): BankQuestionDTO {
  const type: PaperQuestionType = row.type === 'AUDIO' ? 'SHORT_DESC' : row.type;
  const options = Array.isArray(row.options) ? (row.options as unknown[]).map(String) : null;
  return {
    id: row.id,
    type,
    text: row.prompt ?? '',
    maxMarks: row.maxMarks,
    allocatedSeconds: row.allocatedSeconds,
    subtopicId: row.subtopic.id,
    subtopicName: row.subtopic.name,
    chapterId: row.subtopic.topic.id,
    chapterName: row.subtopic.topic.name,
    unitName: row.subtopic.topic.unit.name,
    options: type === 'MCQ' ? options : null,
    correctOptionIdx: type === 'MCQ' ? row.correctOptionIdx : null,
    correctAnswer: row.correctAnswer ?? '',
    tipsText: row.tipsText ?? '',
    strongHintText: row.strongHintText ?? '',
    explanation: supportToExplanation(row.theoryRef, row.workedExamples),
    markingScheme: parseMarkingScheme(row.markingScheme, row.maxMarks),
    mistakes: commonErrorsToMistakes(row.commonErrors),
    wordLimit: row.wordLimit,
    videoRef: youTubeEmbedUrl(row.videoRef) ? row.videoRef : null,
    videos: storedVideos(row.videos),
    images: storedQuestionImages(row.images),
    authored: row.ownerTenantId !== null,
  };
}
