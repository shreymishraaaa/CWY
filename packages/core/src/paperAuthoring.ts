/**
 * Setting a paper, server side: how an editor row becomes a Question, how a
 * Question comes back as an editor row, how TEAM drafts merge into what a
 * teacher wrote, and how a question is tagged with the syllabus.
 *
 * Pure functions over plain data, so they are tested without a database. The
 * browser-safe half of the same rules (word limits, default times, the paper
 * code) lives in `@cwy/config/contracts` (`contracts/authoring.ts`), because
 * the editor has to show the same numbers publish stamps.
 *
 * The two storage formats this module owns, defined once:
 *
 *  - **Explanation ⇄ theoryRef + workedExamples.** The editor's E part is one
 *    text: the first line is the theory reference, each further line a worked
 *    step written `1. Step — what it means`. Stored the way the seeded bank
 *    stores it: `theoryRef` a string, `workedExamples` `{ step, explanation }[]`.
 *  - **Mistakes ⇄ commonErrors.** One line per slip in the editor;
 *    `{ description, weight }[]` in the column, `weight: 1` as the seed writes
 *    a bare string (`asCommonErrors` in `packages/db/prisma/seed.ts`).
 *
 * The marking scheme's text form is NOT defined here — it is the board's
 * step-marking notation, read and written by `reports/markingScheme.ts`.
 */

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

// ─────────────────────────── explanation ───────────────────────────

export interface WorkedStep {
  step: string;
  explanation: string;
}

const STEP_SEPARATOR = ' — ';
const NUMBERED = /^\s*\d+[.)]\s*/;

/**
 * One line holding inline numbered steps — "The idea. 1. Do this. 2. Then
 * that." — as the line before the steps and one line per step.
 *
 * The paper solver is asked for one step per line, but the model often
 * answers on one line. Stored as it came, that line became `theoryRef`
 * whole, worked solution and all, and `theoryRef` is revealed before the
 * third try at the same question. So the steps are found here instead: a
 * marker is " N. " followed by a non-digit, and only the NEXT number in the
 * sequence counts, so "x − 3 = 0. 3. Roots" and "divide by 2. 2. Multiply"
 * split where the steps are, not inside them. A line without both 1. and 2.
 * is left alone.
 */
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

/** The editor's Explanation, as the bank stores it. */
export function explanationToSupport(
  explanation: string | null | undefined,
  fallbackTheory: string,
): { theoryRef: string; workedExamples: WorkedStep[] } {
  const [first = '', ...rest] = (explanation ?? '')
    .split('\n')
    .flatMap((line) => inlineSteps(line.trim()))
    .map((line) => line.trim())
    .filter(Boolean);
  // A numbered first line is a step, not theory — keep it, and fall back to
  // the sub-topic's name for the reference the theory drawer shows.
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

/** The bank's theory and worked steps, as the editor's one Explanation text. */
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
    // A generated "Step n" label is the format's own default — don't print it twice.
    return [
      head && head !== `Step ${i + 1}`
        ? `${i + 1}. ${head}${STEP_SEPARATOR}${body}`
        : `${i + 1}. ${body}`,
    ];
  });
  return [theoryRef?.trim(), ...steps].filter(Boolean).join('\n');
}

// ─────────────────────────── mistakes ───────────────────────────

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

// ─────────────────────────── the marking scheme ───────────────────────────

/**
 * Make a drafted scheme total the question.
 *
 * A model asked for "steps that total 3" sometimes returns 2.5 or 4. The editor
 * would flag it, but a draft that is wrong on arrival is a draft the teacher
 * has to do sums on. Steps are scaled to half marks, and the last one absorbs
 * the rounding, so the scheme always adds up exactly. A teacher's OWN scheme is
 * never passed through this — the editor flags a mismatch instead of fixing it
 * behind her back.
 */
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
  // Fewer half-mark slots than steps: keep as many steps as the marks can carry.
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

// ─────────────────────────── TEAM drafts ───────────────────────────

/** What an AI draft of TEAM can contain. */
export interface TeamDraft {
  lightHint?: string;
  strongHint?: string;
  explanation?: string;
  answer?: string;
  markingScheme?: MarkingStepDTO[];
  mistakes?: string[];
}

/**
 * Which parts to ask the AI for. "fill" only ever touches a blank part, so a
 * part the teacher wrote is never sent off to be overwritten; "rewrite" asks
 * for exactly what was asked.
 */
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

/**
 * Merge a draft into an item.
 *
 * In "fill" mode a part is written only where blank, field by field — a
 * teacher who wrote the light hint keeps it when the strong one is filled. An
 * MCQ's key is never the AI's: the answer it writes out is the option the
 * teacher marked correct. Every part written is flagged `aiDrafted` until the
 * teacher edits it.
 */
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
    // An MCQ without a marked option keeps whatever it had: writing the
    // model's answer there would be guessing the key in prose.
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

// ─────────────────────────── concept tagging ───────────────────────────

/**
 * Words that say nothing about which sub-topic a question is on.
 *
 * A stoplist rather than a length cut: the short words are often the whole
 * signal — HCF, LCM, GST, AP — and dropping everything under four letters
 * tagged "Find the HCF and LCM of 12 and 18" as grouped data. And "of" must be
 * on it: without it "Zeroes of a polynomial" matched nearly every question.
 */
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

/** A word counts if it is part of a name's word, or the other way round, at four letters or more. */
const meets = (asked: string, named: string): boolean =>
  asked === named ||
  (asked.length >= 4 && named.includes(asked)) ||
  (named.length >= 4 && asked.includes(named));

/**
 * The sub-topic whose name (and its topic's) shares most words with the
 * question — deterministic, and free, so it works with no AI at all.
 *
 * Returns null when nothing overlaps: a guess presented as a tag is how a
 * question gets filed under the wrong sub-topic and stays there. One shared
 * word is a lead, not a reading, so it comes back `sure: false` and the editor
 * says "check it". Ties go to the earlier sub-topic in syllabus order.
 */
export function tagConcept(
  text: string,
  options: readonly ConceptOption[],
  /** Only this topic's sub-topics — when the teacher has said which topic the material is. */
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

// ─────────────────────────── publish and author ───────────────────────────

/**
 * Where a question sits in the syllabus — for its theory fallback, its video
 * link and the searches that find its videos, which read the same place.
 */
export type QuestionPlace = VideoPlace;

/** Where a tagged or untagged row sits: its tag's topic and sub-topic, or its concept label. */
export function placeOf(
  board: string,
  grade: string,
  subjectName: string,
  fallbackChapter: string,
  // Only the names: a caller that has a sub-topic row in hand, not a picker
  // option, should not have to invent the ids a place never reads.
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

/**
 * The Question columns an editor row writes, everywhere a row becomes a
 * Question: publishing a paper and authoring into the bank. Placement
 * (subtopic, conceptKey), ownership (visibility) and identity are the
 * caller's, because they differ between the two.
 */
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
    // The resolved limit, not null-for-default: the student's card shows what
    // the teacher saw, and a later change to the defaults must not move it.
    wordLimit: wordLimitFor({ type, wordLimit: item.wordLimit }),
    // An MCQ's choices are its options, never also the end of its text — a
    // row typed on the Author page does not pass through `editorItems`.
    prompt: (isMcq
      ? questionWithoutChoices(item.question, item.options ?? [])
      : item.question
    ).trim(),
    correctAnswer: answer,
    // The board's step notation when the teacher wrote steps; otherwise the
    // model answer, which is what descriptive grading marked against before.
    markingScheme: steps.length ? formatMarkingScheme(steps) : answer,
    tipsText: (item.lightHint ?? '').trim() || null,
    strongHintText: (item.strongHint ?? '').trim() || null,
    theoryRef: support.theoryRef || null,
    workedExamples: support.workedExamples,
    commonErrors: mistakesToCommonErrors(item.mistakes),
    videoRef: video,
    // As found or kept in the editor, re-read so a row cannot store more than
    // a question carries or a thumbnail from anywhere but YouTube.
    videos: storedVideos(item.videos),
    // Keys only, re-read through the save rule: a URL an editor was shown
    // expires, and is signed afresh on every read, and what a picture was cut
    // from stays in the draft. A choice's picture goes only with that choice.
    images: storedQuestionImages(item.images).filter(
      (image) => image.option == null || (isMcq && image.option < (item.options?.length ?? 0)),
    ),
    ...(isMcq ? { options: item.options ?? [], correctOptionIdx: item.correctOptionIdx ?? 0 } : {}),
  };
}

/**
 * A paper row's help, and its similar questions, in the notation of the row's
 * own question. The model writes "$32 - 22 = 10$" into the explanation of a
 * paper printed in plain text, and the editor, a printed paper and every plain
 * view then show the dollar signs (`toSourceNotation` for the rules).
 *
 * Applied where a row is read for the editor and for publish (`editorItems` in
 * the API), so a draft written before the rule is cleaned the same way. The
 * question and its options are the source, and are never changed.
 */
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

/**
 * Whether a question's text points at a figure it is shown with. A similar
 * question is drafted to ask about its row's figure, but the model often
 * writes a self-contained one instead — a new triangle, with its own lengths —
 * and showing it the row's figure, labelled with other lengths, would contradict
 * it. A question about a figure says so.
 */
export function refersToFigure(question: string): boolean {
  return /\b(figures?|fig\.|diagrams?|graphs?|pictures?|(shown|given|drawn) (below|above|alongside|here)|adjoining)\b/i.test(
    question,
  );
}

/**
 * The tag every published similar question carries. A similar question is
 * asked only at a try of the question it stands in for, so anything listing a
 * paper's or a bank's OWN questions — the student's question bank — leaves out
 * a question with this tag. Written by both publish routes from here.
 */
export const SIMILAR_QUESTION_TAG = 'similar_question';

/**
 * A row's similar question as a row of its own, ready for
 * `questionFieldsFromItem`. Everything that must MATCH — type, marks, time,
 * word limit, sub-topic, video — is the row's, taken from it rather than
 * copied, so a similar question cannot drift from its row; only the text,
 * choices, answer and TEAM are its own. Its picture is its own when it has
 * one — a different asana to name than the row's — and otherwise the row's
 * figure, when it asks about a figure. Its choices' pictures are only ever its
 * own, as drafted for it: the row's under another question, or new ones.
 */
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
    // Its own picture; else the row's figure, when the similar question asks
    // about a figure. Then its choices' pictures — never taken from the row
    // here, because a similar question's choices are its own.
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

/** A Question row, as the shape the bank query selects. */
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

/** A bank Question, back in the editor's terms. Teacher-only — it carries the key. */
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
    // A free-text scheme parses to one step worth the whole question — honest:
    // there is no finer split to show.
    markingScheme: parseMarkingScheme(row.markingScheme, row.maxMarks),
    mistakes: commonErrorsToMistakes(row.commonErrors),
    wordLimit: row.wordLimit,
    // A generated search is the sub-topic's default, not anybody's pick; a new
    // paper regenerates it for wherever the question lands.
    videoRef: youTubeEmbedUrl(row.videoRef) ? row.videoRef : null,
    videos: storedVideos(row.videos),
    images: storedQuestionImages(row.images),
    authored: row.ownerTenantId !== null,
  };
}
