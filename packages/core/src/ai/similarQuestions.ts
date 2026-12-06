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
import { inPool } from './pool';
import { fitScheme } from '../paperAuthoring';

export const SIMILAR_CHUNK_SIZE = 6;
export const SIMILAR_CONCURRENCY = 3;
export const SIMILAR_BUDGET_MS = 300_000;
export const SIMILAR_MAX_OUTPUT_TOKENS = 24_000;
export const SIMILAR_CHECK_MAX_OUTPUT_TOKENS = 8_000;

const QUESTION_CHARS = 1_200;
const ANSWER_CHARS = 800;
const OPTION_CHARS = 200;
const MAX_OPTIONS = 6;
const SUBJECT_CHARS = 120;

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

export interface SimilarSource {
  index: number;
  type: QuestionType;
  question: string;
  options?: string[] | null;
  answer: string;
  marks: number | null;
  figures?: AiMedia[];
  figurePages?: number[];
  choicePictures?: ChoicePicture[];
}

export interface ChoicePicture {
  image: QuestionImageItem;
  media: AiMedia;
}

export type SimilarDraft = SimilarQuestionItem & { pictureBrief?: string; choiceBriefs?: string[] };

function pictureChoicesOf(source: SimilarSource): ChoicePicture[] {
  const choices = source.type === 'MCQ' ? (source.choicePictures ?? []) : [];
  return choices.length >= 2 &&
    choices.length <= MAX_OPTIONS &&
    choices.length === (source.options?.length ?? 0)
    ? choices
    : [];
}

export function normalizeSimilarDraft(raw: unknown, source: SimilarSource): SimilarDraft | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const isMcq = source.type === 'MCQ';
  const latex = usesLatex([source.question, ...(source.options ?? [])].join(' '));
  const text = (v: unknown): string => toSourceNotation(rawText(v), latex);

  const choices = pictureChoicesOf(source);
  const choiceBriefs = (
    choices.length && Array.isArray(record.choiceBriefs) ? record.choiceBriefs : []
  ).map((brief) => clamp(rawText(brief), PICTURE_BRIEF_CHARS));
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

  const draft: SimilarQuestionItem = {
    question: text(record.question),
    answer:
      text(record.answer) ||
      (options && correctOptionIdx !== null ? (options[correctOptionIdx] ?? '') : ''),
    options,
    correctOptionIdx,
    lightHint: text(record.lightHint),
    explanation: text(record.explanation),
    markingScheme: fitScheme(scheme, marks),
    mistakes: (Array.isArray(record.mistakes) ? record.mistakes.map(text) : []).filter(Boolean),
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

interface CheckEntry {
  index: number;
  draft: SimilarDraft;
}

interface DrawnPictures {
  picture?: AiMedia;
  choices?: AiMedia[];
}

interface ChunkPictures {
  figures?: AiMedia[];
  figurePages?: number[];
  choices: AiMedia[];
}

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

interface CheckGroup {
  entries: CheckEntry[];
  figures?: AiMedia[];
  figurePages?: number[];
  choices?: AiMedia[];
}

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
  return [...refs]
    .filter(([ref, { draft }]) => verdict.get(ref) !== draft.correctOptionIdx)
    .map(([, entry]) => entry);
}

const DRAW_CONCURRENCY = 4;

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

function sameDraft(a: SimilarDraft, b: SimilarDraft): boolean {
  return (
    a.question === b.question &&
    a.pictureBrief === b.pictureBrief &&
    (a.choiceBriefs ?? []).join('\n') === (b.choiceBriefs ?? []).join('\n')
  );
}

export async function draftSimilarQuestions(args: {
  board: Board;
  grade: Grade;
  subjectSlug: string | null;
  subjectName: string;
  sources: readonly SimilarSource[];
  deadline: number;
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

  const sources = args.sources.filter((source) => {
    const body = [source.question, ...(source.options ?? []), source.answer].join('\n');
    return source.question.trim() && !screenInput(body, { surface: 'similar_questions' }).tripped;
  });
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
