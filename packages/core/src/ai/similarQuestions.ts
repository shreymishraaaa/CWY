/**
 * Similar questions — what a student meets at tries 2 and 3 instead of the same
 * question again (docs/attempt-journey).
 *
 * Drafted while a teacher's upload is read, after the paper is solved and
 * tagged, so the teacher reviews them with the rest of the paper; and again on
 * demand for one row, from the editor. The system prompt is a fixed base with
 * the paper's subject-and-class guidance from ./subject-prompts in its middle.
 *
 * Every draft must pass three gates before anyone sees it:
 *
 *  1. `similarQuestionProblem` — the editor's and publish's own rule: text, a
 *     well-formed option set for an MCQ, an answer for a written question, and
 *     not the source's wording or option set again.
 *  2. Layer 2 (`screenOutput`), per draft, so one poisoned draft cannot cost a
 *     paper the rest.
 *  3. For an MCQ, the answer check: a second call solves the draft without its
 *     key, and a draft whose two answers disagree is dropped. A dropped draft
 *     costs a try that asks the paper's question again; a wrong key would mark
 *     every student who meets it.
 *
 * A draft of a question with a figure may ask about a NEW picture of its own
 * — "identify the asana" about a different asana — which the drafting call
 * describes and ./similarPictures draws before the answer check, so the check
 * solves it looking at the picture a student will see. A draft whose picture
 * cannot be drawn is dropped: it cannot be answered without one.
 *
 * A question whose choices are pictures gets drafts whose choices are pictures
 * too, under its own labels: its own pictures asked about another way, or new
 * ones drawn one per choice ("which of these is Vajrasana?" over four other
 * asanas). Drawn pictures are stored only once their draft has passed the
 * check, so a dropped draft leaves nothing behind.
 *
 * Nothing here throws for one bad chunk: drafting is an extra on top of a read
 * paper, so a failure leaves rows without similar questions — which publish
 * accepts, and the editor can draft again — never a lost upload.
 */
import { z } from 'zod';
import { logger, type Board, type Grade } from '@cwy/config';
import {
  SIMILAR_PER_QUESTION,
  similarQuestionProblem,
  type QuestionImageItem,
  type QuestionType,
  type SimilarQuestionItem,
} from '@cwy/config/contracts';
import {
  MULTIMODAL_TIMEOUT_MS,
  OpenRouterNotConfigured,
  generateJson,
  isOpenRouterConfigured,
  type AiMedia,
} from './providers/openrouter';
import {
  similarCheckHumanPrompt,
  similarCheckSystemPrompt,
  similarQuestionsHumanPrompt,
  similarQuestionsSystemPrompt,
  type SimilarPromptQuestion,
} from './prompts';
import { screenInput, screenOutput } from './guardrails';
import { subjectGuidanceFor } from './subject-prompts';
import { toSourceNotation, usesLatex } from './plainMath';
import { PICTURE_BRIEF_CHARS, drawSimilarPicture } from './similarPictures';

/** Questions per drafting call: small enough to finish well inside one attempt's timeout. */
export const SIMILAR_CHUNK_SIZE = 6;
/** Calls in flight at once — the extract queue is serial, so this is the whole load. */
export const SIMILAR_CONCURRENCY = 3;
/**
 * Drafting's own budget, after the paper's solve and tagging have spent theirs.
 * A 60-question paper is ten chunks: four rounds at three-wide.
 */
export const SIMILAR_BUDGET_MS = 300_000;
/** Six questions × two drafts with their TEAM, plus the model's own reasoning. */
export const SIMILAR_MAX_OUTPUT_TOKENS = 24_000;
export const SIMILAR_CHECK_MAX_OUTPUT_TOKENS = 8_000;

const QUESTION_CHARS = 1_200;
const ANSWER_CHARS = 800;
const OPTION_CHARS = 200;
const MAX_OPTIONS = 6;
const SUBJECT_CHARS = 120;

// The JSON Schemas constrain what the model emits; the Zod schemas are what
// actually validate it. Kept adjacent so the two cannot drift. Every field is
// required, with null for "not an MCQ": OpenRouter's Gemini path dropped
// optional MCQ fields in live tests (see paperSolveResponseJsonSchema).

/** Permissive per draft, like the paper solve: one malformed draft must not discard its chunk. */
export const similarQuestionsResponseSchema = z.object({
  items: z
    .array(z.object({ ref: z.string().trim().max(12), similar: z.array(z.unknown()).default([]) }))
    .default([]),
});
export type SimilarQuestionsResponse = z.infer<typeof similarQuestionsResponseSchema>;

export const similarQuestionsJsonSchema = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ref: { type: 'string' },
          similar: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                question: { type: 'string' },
                options: { type: ['array', 'null'], items: { type: 'string' } },
                correctOptionIdx: { type: ['integer', 'null'] },
                answer: { type: 'string' },
                lightHint: { type: 'string' },
                explanation: { type: 'string' },
                markingScheme: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { step: { type: 'string' }, marks: { type: 'number' } },
                    required: ['step', 'marks'],
                  },
                },
                mistakes: { type: 'array', items: { type: 'string' } },
                pictureBrief: { type: ['string', 'null'] },
                choiceBriefs: { type: ['array', 'null'], items: { type: 'string' } },
              },
              required: [
                'question',
                'options',
                'correctOptionIdx',
                'answer',
                'lightHint',
                'explanation',
                'markingScheme',
                'mistakes',
                'pictureBrief',
                'choiceBriefs',
              ],
            },
          },
        },
        required: ['ref', 'similar'],
      },
    },
  },
  required: ['items'],
} as const;

export const similarCheckResponseSchema = z.object({
  answers: z
    .array(z.object({ ref: z.string().trim().max(12), correctOptionIdx: z.number().int() }))
    .default([]),
});
export type SimilarCheckResponse = z.infer<typeof similarCheckResponseSchema>;

export const similarCheckJsonSchema = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: { ref: { type: 'string' }, correctOptionIdx: { type: 'integer' } },
        required: ['ref', 'correctOptionIdx'],
      },
    },
  },
  required: ['answers'],
} as const;

const clamp = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n);
const rawText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** A paper row as drafting reads it. */
export interface SimilarSource {
  index: number;
  type: QuestionType;
  question: string;
  options?: string[] | null;
  answer: string;
  marks: number | null;
  /**
   * The question's figures. A row with any is drafted on its own call with
   * them attached, because its similar questions are shown with the same
   * figure, or a new one drawn in its style, and have to be written — and
   * checked — looking at it.
   */
  figures?: AiMedia[];
  /**
   * When `figures` is the whole uploaded paper rather than a crop: the pages
   * the figure is printed on, so the model knows where to look.
   */
  figurePages?: number[];
  /**
   * When every choice of an MCQ is a picture: each one, in choice order. Its
   * drafts' choices are pictures too, so a row with these is drafted on its
   * own call, looking at them. Never also in `figures`.
   */
  choicePictures?: ChoicePicture[];
}

/** One picture choice: the row's picture, and the same picture as the model is shown it. */
export interface ChoicePicture {
  image: QuestionImageItem;
  media: AiMedia;
}

/**
 * A draft as it leaves the model: the similar question, and what any new
 * picture it asks about must show — its figure (`pictureBrief`), or each of
 * its choices (`choiceBriefs`). Briefs are spent drawing and never stored.
 */
export type SimilarDraft = SimilarQuestionItem & { pictureBrief?: string; choiceBriefs?: string[] };

/**
 * A source's picture choices: one for every choice, or none. A row with some
 * of its choices pictured and others not has text choices, as it always did.
 */
function pictureChoicesOf(source: SimilarSource): ChoicePicture[] {
  const choices = source.type === 'MCQ' ? (source.choicePictures ?? []) : [];
  return choices.length >= 2 &&
    choices.length <= MAX_OPTIONS &&
    choices.length === (source.options?.length ?? 0)
    ? choices
    : [];
}

/**
 * One raw draft, normalised — or null when it fails the publish rule or the
 * output screen. Exported so the acceptance rules are tested directly.
 *
 * A picture brief is kept only for a source with a figure: a question with no
 * picture has no picture to replace, and a brief there is the model inventing
 * one.
 *
 * A source whose choices are pictures gets picture choices whatever the model
 * wrote: its own labels, in order — never the model's words, which would name
 * what each picture shows, the answer — over its own pictures, or over one new
 * picture per choice when the draft describes them (`choiceBriefs`).
 */
export function normalizeSimilarDraft(raw: unknown, source: SimilarSource): SimilarDraft | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const isMcq = source.type === 'MCQ';
  // Every field in the source's notation: plain text for a plain-text paper,
  // whatever the model wrapped in $ signs (`toSourceNotation`).
  const latex = usesLatex([source.question, ...(source.options ?? [])].join(' '));
  const text = (v: unknown): string => toSourceNotation(rawText(v), latex);

  const choices = pictureChoicesOf(source);
  const choiceBriefs = (
    choices.length && Array.isArray(record.choiceBriefs) ? record.choiceBriefs : []
  ).map((brief) => clamp(rawText(brief), PICTURE_BRIEF_CHARS));
  // A picture for every choice, or none drawn: a set missing one cannot be asked.
  if (
    choiceBriefs.length &&
    (choiceBriefs.length !== choices.length || choiceBriefs.some((b) => !b))
  ) {
    return null;
  }

  const options = choices.length
    ? [...source.options!]
    : isMcq && Array.isArray(record.options)
      ? record.options.map(text)
      : null;
  const idx = record.correctOptionIdx;
  const correctOptionIdx = isMcq && typeof idx === 'number' && Number.isInteger(idx) ? idx : null;

  const marks = source.marks ?? 1;
  const scheme = isMcq
    ? []
    : (Array.isArray(record.markingScheme) ? record.markingScheme : [])
        .map((s) => ({
          step: text((s as { step?: unknown })?.step),
          marks: Number((s as { marks?: unknown })?.marks),
        }))
        .filter((s) => s.step && Number.isFinite(s.marks) && s.marks > 0);
  // A scheme that does not total the marks is dropped, not the draft: grading
  // then marks against the model answer, as it does for any row without one.
  const schemeTotal = scheme.reduce((sum, s) => sum + s.marks, 0);

  const draft: SimilarQuestionItem = {
    question: text(record.question),
    answer:
      text(record.answer) ||
      (options && correctOptionIdx !== null ? (options[correctOptionIdx] ?? '') : ''),
    options,
    correctOptionIdx,
    lightHint: text(record.lightHint),
    explanation: text(record.explanation),
    markingScheme: Math.abs(schemeTotal - marks) < 1e-9 ? scheme : [],
    mistakes: (Array.isArray(record.mistakes) ? record.mistakes.map(text) : []).filter(Boolean),
    // The source's own pictures, under another question about them. No alt:
    // words that say what a picture shows would say which choice is right.
    ...(choices.length && !choiceBriefs.length
      ? {
          images: choices.map(({ image }, option) => ({
            key: image.key,
            width: image.width ?? null,
            height: image.height ?? null,
            alt: null,
            option,
          })),
        }
      : {}),
  };
  const pictureBrief = source.figures?.length
    ? clamp(rawText(record.pictureBrief), PICTURE_BRIEF_CHARS)
    : '';

  // A draft with a brief will have that picture of its own, or be dropped;
  // one over the source's own pictures must ask something else about them.
  const row = {
    type: source.type,
    question: source.question,
    options: source.options ?? null,
    images: choices.map(({ image }) => image),
  };
  const toDraw = { picture: Boolean(pictureBrief), choices: choiceBriefs.length > 0 };
  if (similarQuestionProblem(row, draft, toDraw)) return null;

  const screened = [
    draft.question,
    ...(draft.options ?? []),
    draft.answer,
    draft.lightHint,
    draft.explanation,
    ...(draft.mistakes ?? []),
    pictureBrief,
    ...choiceBriefs,
  ].join(' ');
  if (screenOutput(screened, { surface: 'similar_questions' }).tripped) return null;
  return {
    ...draft,
    ...(pictureBrief ? { pictureBrief } : {}),
    ...(choiceBriefs.length ? { choiceBriefs } : {}),
  };
}

/** Run `task` over `items`, at most `width` at a time, in order of completion. */
async function inPool<T>(items: T[], width: number, task: (item: T) => Promise<void>) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await task(item);
    }
  });
  await Promise.all(lanes);
}

interface CheckEntry {
  index: number;
  draft: SimilarDraft;
}

/** What was drawn for one draft: its figure, and its choices' pictures in choice order. */
interface DrawnPictures {
  picture?: AiMedia;
  choices?: AiMedia[];
}

/** One drafting chunk's pictures, as each AI call after the draft attaches them. */
interface ChunkPictures {
  /** The row's figure, when the chunk is one row with one. */
  figures?: AiMedia[];
  figurePages?: number[];
  /** The row's picture choices, when the chunk is one row whose choices are pictures. */
  choices: AiMedia[];
}

/**
 * Solve each MCQ draft again without its key; keep only the drafts whose two
 * answers agree. A draft with pictures drawn for it is solved looking at
 * those, on a call of its own; the rest together, looking at the row's figure
 * and picture choices when the chunk had them. When a check cannot be run (a
 * timeout, the budget spent), its drafts are kept as written and the teacher's
 * review is the check — the call is logged so an operator can see how often.
 */
async function keepCheckedDrafts(args: {
  board: Board;
  grade: Grade;
  drafts: Map<number, SimilarDraft[]>;
  sources: Map<number, SimilarSource>;
  deadline: number;
  row: ChunkPictures;
  drawn: ReadonlyMap<SimilarDraft, DrawnPictures>;
}): Promise<void> {
  const mcq: CheckEntry[] = [...args.drafts].flatMap(([index, drafts]) =>
    args.sources.get(index)?.type === 'MCQ' ? drafts.map((draft) => ({ index, draft })) : [],
  );
  const shared = mcq.filter(({ draft }) => !args.drawn.has(draft));
  const groups: CheckGroup[] = [
    ...(shared.length ? [{ entries: shared, ...args.row }] : []),
    ...mcq.flatMap((entry) => {
      const drawn = args.drawn.get(entry.draft);
      if (!drawn) return [];
      // Its own figure when one was drawn, else the row's; its own choices likewise.
      const figure = drawn.picture
        ? { figures: [drawn.picture] }
        : { figures: args.row.figures, figurePages: args.row.figurePages };
      return [{ entries: [entry], ...figure, choices: drawn.choices ?? args.row.choices }];
    }),
  ];
  const rejected = (await Promise.all(groups.map((group) => checkGroup(args, group)))).flat();
  for (const { index, draft } of rejected) {
    args.drafts.set(
      index,
      (args.drafts.get(index) ?? []).filter((d) => d !== draft),
    );
  }
  if (rejected.length) {
    logger.info('similar-questions: drafts dropped by the answer check', {
      dropped: rejected.length,
    });
  }
}

/** The drafts one check call solves, and the pictures it attaches: figure first, then choices. */
interface CheckGroup {
  entries: CheckEntry[];
  figures?: AiMedia[];
  figurePages?: number[];
  choices?: AiMedia[];
}

/** One check call: the drafts whose answers disagree, or none when it cannot be run. */
async function checkGroup(
  args: { board: Board; grade: Grade; deadline: number },
  group: CheckGroup,
): Promise<CheckEntry[]> {
  const refs = new Map<string, CheckEntry>();
  const questions = group.entries.map((entry, i) => {
    const ref = `C${i + 1}`;
    refs.set(ref, entry);
    return {
      ref,
      text: clamp(entry.draft.question, QUESTION_CHARS),
      options: (entry.draft.options ?? []).map((o) => clamp(o, OPTION_CHARS)),
    };
  });
  const figures = group.figures ?? [];
  const choices = group.choices ?? [];
  const attached = [...figures, ...choices];

  let checked: SimilarCheckResponse;
  try {
    checked = await generateJson({
      system: similarCheckSystemPrompt(args.board, args.grade),
      user: similarCheckHumanPrompt({
        questions,
        figure: figures.length > 0,
        figurePages: group.figurePages,
        ...(choices.length
          ? { choicePictures: { first: figures.length + 1, count: choices.length } }
          : {}),
      }),
      ...(attached.length ? { images: attached } : {}),
      schema: similarCheckResponseSchema,
      responseJsonSchema: similarCheckJsonSchema,
      maxOutputTokens: SIMILAR_CHECK_MAX_OUTPUT_TOKENS,
      timeoutMs: MULTIMODAL_TIMEOUT_MS,
      deadline: args.deadline,
      surface: 'similar_check',
    });
  } catch (err) {
    logger.warn('similar-questions: answer check unavailable; drafts kept for review', {
      drafts: questions.length,
      err: err instanceof Error ? err.name : String(err),
    });
    return [];
  }

  const verdict = new Map(checked.answers.map((a) => [a.ref.toUpperCase(), a.correctOptionIdx]));
  // No verdict for a draft is a disagreement, not a pass.
  return [...refs]
    .filter(([ref, { draft }]) => verdict.get(ref) !== draft.correctOptionIdx)
    .map(([, entry]) => entry);
}

/**
 * Pictures drawn at once for one chunk. A draft with picture choices is four
 * or so calls, and three chunks draw side by side; this keeps the image model
 * from being asked for a paper's worth at once.
 */
const DRAW_CONCURRENCY = 4;

/**
 * Draw every picture the drafts describe: a figure from its `pictureBrief`, in
 * the style of the row's figure, and each choice from its `choiceBriefs`, in
 * the style of the row's choices. A draft missing any of its pictures is
 * dropped — it asks about a picture nobody can see — and so is every one that
 * wants a picture when there is nowhere to keep one. Nothing is stored yet.
 */
async function drawDraftPictures(args: {
  board: Board;
  grade: Grade;
  subject: string;
  drafts: Map<number, SimilarDraft[]>;
  row: ChunkPictures;
  deadline: number;
  canStore: boolean;
}): Promise<Map<SimilarDraft, DrawnPictures>> {
  const jobs = [...args.drafts.values()].flat().flatMap((draft) => [
    ...(draft.pictureBrief
      ? [{ draft, choice: null, brief: draft.pictureBrief, reference: args.row.figures }]
      : []),
    ...(draft.choiceBriefs ?? []).map((brief, choice) => ({
      draft,
      choice,
      brief,
      reference: args.row.choices,
    })),
  ]);
  const drawn = new Map<SimilarDraft, DrawnPictures>();
  const failed = new Set<SimilarDraft>(args.canStore ? [] : jobs.map((job) => job.draft));
  await inPool(
    jobs.filter((job) => !failed.has(job.draft)),
    DRAW_CONCURRENCY,
    async (job) => {
      // One missing picture already loses the draft; the rest are not worth drawing.
      if (failed.has(job.draft)) return;
      const picture = await drawSimilarPicture({
        board: args.board,
        grade: args.grade,
        subject: args.subject,
        brief: job.brief,
        reference: job.reference,
        deadline: args.deadline,
      });
      if (!picture) {
        failed.add(job.draft);
        return;
      }
      const entry = drawn.get(job.draft) ?? {};
      if (job.choice === null) entry.picture = picture;
      else (entry.choices ??= [])[job.choice] = picture;
      drawn.set(job.draft, entry);
    },
  );
  for (const draft of failed) drawn.delete(draft);
  for (const [index, drafts] of args.drafts) {
    args.drafts.set(
      index,
      drafts.filter((draft) => !failed.has(draft)),
    );
  }
  if (jobs.length) {
    logger.info('similar-questions: pictures drawn', {
      drafts: drawn.size,
      of: new Set(jobs.map((job) => job.draft)).size,
      pictures: jobs.length,
    });
  }
  return drawn;
}

/**
 * Keep what was drawn for the drafts that passed, as their own pictures. A
 * draft whose pictures cannot all be stored is dropped, like one whose
 * pictures could not be drawn.
 */
async function storeDrawnPictures(args: {
  drafts: Map<number, SimilarDraft[]>;
  drawn: ReadonlyMap<SimilarDraft, DrawnPictures>;
  storePicture?: (picture: AiMedia) => Promise<QuestionImageItem>;
}): Promise<void> {
  const { storePicture } = args;
  for (const [index, drafts] of args.drafts) {
    const kept = await Promise.all(
      drafts.map(async (draft): Promise<SimilarDraft | null> => {
        const drawn = args.drawn.get(draft);
        if (!drawn) return draft;
        if (!storePicture) return null;
        try {
          const own = drawn.picture ? [await storePicture(drawn.picture)] : [];
          const choices = drawn.choices
            ? await Promise.all(
                drawn.choices.map(async (media, option) => ({
                  ...(await storePicture(media)),
                  option,
                })),
              )
            : (draft.images ?? []);
          draft.images = [...own, ...choices];
          return draft;
        } catch (err) {
          logger.warn('similar-questions: a drawn picture could not be stored', {
            err: err instanceof Error ? err.name : String(err),
          });
          return null;
        }
      }),
    );
    args.drafts.set(
      index,
      kept.filter((draft): draft is SimilarDraft => draft !== null),
    );
  }
}

/** Two drafts are one question asked twice when their words and every picture brief match. */
function sameDraft(a: SimilarDraft, b: SimilarDraft): boolean {
  return (
    a.question === b.question &&
    a.pictureBrief === b.pictureBrief &&
    (a.choiceBriefs ?? []).join('\n') === (b.choiceBriefs ?? []).join('\n')
  );
}

/**
 * Draft up to `SIMILAR_PER_QUESTION` similar questions for each source row.
 *
 * Returns what survived the gates, by row index; a row absent from the map got
 * none. Throws `OpenRouterNotConfigured` without a key (the caller decides what
 * that means for its surface); every other failure is per chunk and logged.
 */
export async function draftSimilarQuestions(args: {
  board: Board;
  grade: Grade;
  /** `Subject.slug`, which picks the subject-and-class prompt. */
  subjectSlug: string | null;
  subjectName: string;
  sources: readonly SimilarSource[];
  deadline: number;
  /**
   * Stores a drawn picture as one of the paper's workspace's question pictures
   * (`questionPictureStore` in @cwy/core). Absent, a draft that asks about a
   * new picture is dropped: it cannot be answered without one.
   */
  storePicture?: (picture: AiMedia) => Promise<QuestionImageItem>;
}): Promise<Map<number, SimilarQuestionItem[]>> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();
  const out = new Map<number, SimilarQuestionItem[]>();
  const system = similarQuestionsSystemPrompt(
    args.board,
    args.grade,
    subjectGuidanceFor(args.subjectSlug, args.grade),
  );
  const subject = clamp(args.subjectName, SUBJECT_CHARS);

  // Layer 1, per row: an extracted PDF is content from outside this prompt,
  // and one hostile row must not cost the others their similar questions.
  const sources = args.sources.filter((source) => {
    const body = [source.question, ...(source.options ?? []), source.answer].join('\n');
    return source.question.trim() && !screenInput(body, { surface: 'similar_questions' }).tripped;
  });
  // A row with a figure or picture choices is a chunk of its own: its pictures
  // go with the call, and one call's images must all belong to one question.
  const pictured = (source: SimilarSource) =>
    Boolean(source.figures?.length) || pictureChoicesOf(source).length > 0;
  const plain = sources.filter((source) => !pictured(source));
  const chunks: SimilarSource[][] = sources.filter(pictured).map((source) => [source]);
  for (let i = 0; i < plain.length; i += SIMILAR_CHUNK_SIZE) {
    chunks.push(plain.slice(i, i + SIMILAR_CHUNK_SIZE));
  }

  await inPool(chunks, SIMILAR_CONCURRENCY, async (chunk) => {
    const solo = chunk.length === 1 ? chunk[0]! : null;
    const figures = solo?.figures?.length ? solo.figures : undefined;
    const row: ChunkPictures = {
      figures,
      figurePages: figures ? solo!.figurePages : undefined,
      choices: solo ? pictureChoicesOf(solo).map(({ media }) => media) : [],
    };
    const attached = [...(row.figures ?? []), ...row.choices];
    const byRef = new Map<string, SimilarSource>();
    const questions: SimilarPromptQuestion[] = chunk.map((source, i) => {
      const ref = `Q${i + 1}`;
      byRef.set(ref, source);
      const choices = pictureChoicesOf(source).length;
      return {
        ref,
        type: source.type,
        marks: source.marks ?? 1,
        text: clamp(source.question, QUESTION_CHARS),
        options:
          source.type === 'MCQ'
            ? (source.options ?? []).slice(0, MAX_OPTIONS).map((o) => clamp(o, OPTION_CHARS))
            : [],
        answer: clamp(source.answer, ANSWER_CHARS),
        figure: Boolean(source.figures?.length),
        figurePages: source.figures?.length ? source.figurePages : undefined,
        ...(choices
          ? { choicePictures: { first: (source.figures?.length ?? 0) + 1, count: choices } }
          : {}),
      };
    });

    let response: SimilarQuestionsResponse;
    try {
      response = await generateJson({
        system,
        user: similarQuestionsHumanPrompt({ subject, questions }),
        ...(attached.length ? { images: attached } : {}),
        schema: similarQuestionsResponseSchema,
        responseJsonSchema: similarQuestionsJsonSchema,
        maxOutputTokens: SIMILAR_MAX_OUTPUT_TOKENS,
        timeoutMs: MULTIMODAL_TIMEOUT_MS,
        deadline: args.deadline,
        surface: 'similar_questions',
      });
    } catch (err) {
      logger.warn('similar-questions: a chunk could not be drafted', {
        rows: chunk.map((s) => s.index),
        err: err instanceof Error ? err.name : String(err),
      });
      return;
    }

    const drafts = new Map<number, SimilarDraft[]>();
    const sourceByIndex = new Map(chunk.map((s) => [s.index, s]));
    for (const entry of response.items) {
      const source = byRef.get(entry.ref.toUpperCase());
      if (!source || drafts.has(source.index)) continue;
      const kept: SimilarDraft[] = [];
      for (const raw of entry.similar) {
        const draft = normalizeSimilarDraft(raw, source);
        // Two siblings with the same wording and the same pictures are one
        // question asked twice; "Identify the asana" about two new asanas is not.
        if (!draft || kept.some((k) => sameDraft(k, draft))) continue;
        kept.push(draft);
        if (kept.length >= SIMILAR_PER_QUESTION) break;
      }
      drafts.set(source.index, kept);
    }

    const drawn = await drawDraftPictures({
      board: args.board,
      grade: args.grade,
      subject,
      drafts,
      row,
      deadline: args.deadline,
      canStore: Boolean(args.storePicture),
    });
    await keepCheckedDrafts({
      board: args.board,
      grade: args.grade,
      drafts,
      sources: sourceByIndex,
      deadline: args.deadline,
      row,
      drawn,
    });
    await storeDrawnPictures({ drafts, drawn, storePicture: args.storePicture });
    // The briefs were for drawing; what is kept is the pictures they drew.
    for (const [index, kept] of drafts) {
      if (kept.length)
        out.set(
          index,
          kept.map(({ pictureBrief: _brief, choiceBriefs: _briefs, ...item }) => item),
        );
    }
  });

  return out;
}
