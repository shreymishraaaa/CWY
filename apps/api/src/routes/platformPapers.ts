import { Router, type Request, type Response } from 'express';
import { prisma, type Prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  MAX_PDF_BYTES,
  MAX_QUESTION_IMAGE_BYTES,
  PAPER_HELP_FORMAT,
  PAPER_HELP_MAX_BYTES,
  describeTheoryNoteErrors,
  paperHelpSchema,
  paperHelpUploadBody,
  paperPresignBody,
  paperSeconds,
  platformPaperCreateBody,
  platformPaperEditBody,
  platformPaperListQuery,
  platformPaperUploadBody,
  platformTagBody,
  publishedQuestionEditBody,
  questionImagePresignBody,
  questionImageUrlsBody,
  teacherPaperGenerateBody,
  teacherPaperSimilarBody,
  teacherPaperTagBody,
  teacherPaperVideosBody,
  teamDraftBody,
  paperMarkingSchemeBody,
  timerModeForPaper,
  platformBankListQuery,
  type ConceptOption,
  type CustomPaperItem,
  type CustomPaperKind,
  type CustomPaperStatus,
  type PaperHelpContent,
  type PaperHelpQuestion,
  type PaperHelpUploadResult,
  type PlatformBankSetRow,
  type PlatformPaperDraftDTO,
  type PlatformPaperRow,
  type PlatformTagResult,
  type PublishedPaperDTO,
  type PublishedPaperItem,
} from '@cwy/config/contracts';
import {
  SIMILAR_QUESTION_TAG,
  bankQuestionFrom,
  findFirstPartyTenant,
  mistakesToCommonErrors,
  questionFieldsFromItem,
  questionTypeFor,
  subjectConcepts,
  tagConcept,
  type BankRow,
} from '@cwy/core';
import { AiContentRefused, tagQuestionsWithAi } from '@cwy/core/ai';
import {
  enqueueCustomPaperExtract,
  isKeyOwnedBy,
  pastPaperKey,
  presignPut,
  questionImageKey,
  recordJobQueued,
} from '@cwy/utilities';
import {
  requireAuth,
  requireCapability,
  requirePlatformOperator,
  requireVerified,
} from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';
import {
  pictureUrls,
  rowWithForeignPicture,
  startFigureSearch,
  withStoredPictures,
} from '../lib/questionImages';
import {
  aiFailure,
  draftRowSchemes,
  draftRowSimilar,
  draftRowTeam,
  editorItems,
  findRowVideos,
  normalizeMcqItem,
  placeOf,
  publishRowWithSimilar,
  publishableItems,
  withDraftedSchemes,
} from '../lib/paperAuthoring';

/**
 * Past papers for every school — `domain.com/admin/papers`.
 *
 * A platform operator stages a board paper (typed in, or a PDF the worker reads
 * and tags), reviews every row, and publishes it GLOBAL with its exam year, so
 * it reaches every student on that board and grade. A published GLOBAL paper —
 * one this console made, or one seeded with the curriculum — stays editable
 * here for its HELP (hints, theory line, worked steps, video, mistakes) and its
 * sub-topic tag, one question at a time or as a whole `cwy.paperhelp/1` file.
 * Its key is protected: once anyone has sat it, changing a question, its
 * options or its answer needs an explicit confirm, because results already
 * recorded are not re-marked.
 *
 * Platform-scoped, not tenant-scoped, like `routes/platform.ts`: no route here
 * reads a school's roster, sittings or reports. "How many sittings" is a count.
 *
 * The stage is a `CustomPaper` with `isGlobal`, held in the first-party
 * workspace — what CWY itself owns lives there — with the operator as its
 * author and no classroom. Every lookup carries both, so a school's draft id is
 * never found here and a past-paper draft never surfaces in a teacher's list.
 */
export const platformPapersRouter: Router = Router();

// Authoring CWY's shared content is curriculum work: the platform operators
// who hold `manage:curriculum`, and nobody inside a school.
platformPapersRouter.use(
  requireAuth,
  requirePlatformOperator,
  requireCapability('manage:curriculum'),
);

/** Statuses a draft can be edited or published from. `failed` can be edited — by hand. */
const REVIEWABLE = ['draft', 'review', 'done'] as const;
const EDITABLE = [...REVIEWABLE, 'failed'] as const;

const UNTAGGED_MSG = (indexes: number[], subject: string) =>
  `Questions ${indexes.join(', ')} are not filed under a sub-topic of ${subject}. A past paper reaches every school, so choose one for each before publishing.`;

// ─────────────────────────── loaders ───────────────────────────

/** The first-party workspace's id, or a 500 — a fresh install bootstraps it at API boot. */
async function firstPartyId(res: Response): Promise<string | null> {
  const tenant = await findFirstPartyTenant();
  if (!tenant) {
    logger.error('platform-papers: the first-party tenant is missing');
    fail(res, 500, 'Internal server error.');
    return null;
  }
  return tenant.id;
}

/** A subject of CWY's shared tree. A school's own subject is not a past paper's. */
function loadGlobalSubject(subjectId: string) {
  return prisma.subject.findFirst({
    where: { id: subjectId, visibility: 'GLOBAL' },
    select: { id: true, name: true, board: true, grade: true },
  });
}

const DRAFT_SELECT = {
  id: true,
  title: true,
  fileName: true,
  s3Key: true,
  board: true,
  grade: true,
  status: true,
  error: true,
  items: true,
  subjectId: true,
  examYear: true,
  kind: true,
  publishedPaperId: true,
  teacherId: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CustomPaperSelect;

type DraftRow = Prisma.CustomPaperGetPayload<{ select: typeof DRAFT_SELECT }>;

/** A staged past paper — always the first-party workspace's, always `isGlobal`. */
function loadDraft(tenantId: string, id: string) {
  return prisma.customPaper.findFirst({
    where: { id, tenantId, isGlobal: true },
    select: DRAFT_SELECT,
  });
}

/** A live GLOBAL paper. A school's own paper is never found here. */
function loadGlobalPaper(id: string) {
  return prisma.paper.findFirst({
    where: { id, visibility: 'GLOBAL' },
    select: {
      id: true,
      title: true,
      board: true,
      grade: true,
      subjectId: true,
      examYear: true,
      source: true,
      questionIds: true,
      totalMarks: true,
      totalSeconds: true,
      withdrawnAt: true,
      subject: { select: { name: true } },
    },
  });
}

async function subjectName(subjectId: string | null): Promise<string | null> {
  if (!subjectId) return null;
  const row = await prisma.subject.findUnique({ where: { id: subjectId }, select: { name: true } });
  return row?.name ?? null;
}

function draftDTO(row: DraftRow, name: string | null): PlatformPaperDraftDTO {
  const items = editorItems(row.items);
  return {
    id: row.id,
    kind: row.kind as CustomPaperKind,
    title: row.title,
    fileName: row.fileName,
    board: row.board,
    grade: row.grade,
    subjectId: row.subjectId,
    subjectName: name,
    examYear: row.examYear,
    status: row.status as CustomPaperStatus,
    source: row.s3Key ? 'UPLOAD' : 'MANUAL',
    error: row.error,
    publishedPaperId: row.publishedPaperId,
    questionCount: items.length,
    totalMarks: items.reduce((sum, item) => sum + (item.marks ?? 1), 0),
    items,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function sendDraft(res: Response, row: DraftRow, status = 200): Promise<void> {
  ok(res, draftDTO(row, await subjectName(row.subjectId)), status);
}

/** Sittings of these papers across every school — counts only. */
async function sittingCounts(paperIds: string[]): Promise<Map<string, number>> {
  if (paperIds.length === 0) return new Map();
  const rows = await prisma.studentPaper.groupBy({
    by: ['paperId'],
    where: { paperId: { in: paperIds } },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.paperId, row._count._all]));
}

// ─────────────────────────── tagging one question ───────────────────────────

/**
 * Re-read one question and file it under a sub-topic: the model first, the
 * word-match when the model cannot be asked. An explicit click, so a word-match
 * that is only a lead is still offered — marked unsure, for the operator to
 * check — where the bulk pass at extraction would have left the row alone.
 */
async function tagOne(args: {
  board: string;
  grade: string;
  subject: string;
  concepts: ConceptOption[];
  question: string;
  options?: string[] | null;
}): Promise<PlatformTagResult> {
  try {
    const tags = await tagQuestionsWithAi({
      board: args.board,
      grade: args.grade,
      subject: args.subject,
      concepts: args.concepts,
      items: [{ index: 1, question: args.question, options: args.options }],
    });
    const tag = tags.get(1);
    return tag
      ? {
          tag: {
            subtopicId: tag.subtopicId,
            name: tag.name,
            chapterName: tag.chapterName,
            unitName: tag.unitName,
            sure: tag.confidence === 'high',
          },
          by: 'ai',
          note: null,
        }
      : {
          tag: null,
          by: null,
          note: 'AI could not place this question confidently. Choose its sub-topic yourself.',
        };
  } catch (err) {
    if (err instanceof AiContentRefused) throw err;
    logger.warn('platform-papers: AI tagging unavailable, using the word-match', {
      err: err instanceof Error ? err.name : String(err),
    });
    const guess = tagConcept(args.question, args.concepts);
    return {
      tag: guess
        ? {
            subtopicId: guess.subtopicId,
            name: guess.name,
            chapterName: guess.chapterName,
            unitName: guess.unitName,
            sure: guess.sure,
          }
        : null,
      by: guess ? 'rule' : null,
      note: guess
        ? 'AI tagging is not available right now, so this was matched on the words the question shares with the syllabus. Check it.'
        : 'AI tagging is not available right now, and nothing in the question names a sub-topic. Choose one yourself.',
    };
  }
}

// ─────────────────────────── the list ───────────────────────────

/**
 * GET /api/v1/platform/papers?board=&grade=&year=&status=
 *
 * Drafts not yet published, then every live GLOBAL past paper (seeded or
 * published here), newest year first.
 */
platformPapersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = platformPaperListQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid filter.');
    const { board, grade, year, status } = parsed.data;
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;

    const cohort = { ...(board ? { board } : {}), ...(grade ? { grade } : {}) };
    const [drafts, papers] = await Promise.all([
      status === 'all' || status === 'draft'
        ? prisma.customPaper.findMany({
            where: {
              tenantId,
              isGlobal: true,
              // A question-bank set is not a paper: it lists under Question bank.
              kind: 'PAPER',
              publishedPaperId: null,
              ...cohort,
              ...(year ? { examYear: year } : {}),
            },
            orderBy: { updatedAt: 'desc' },
            select: DRAFT_SELECT,
          })
        : [],
      status === 'draft'
        ? []
        : prisma.paper.findMany({
            where: {
              visibility: 'GLOBAL',
              mode: 'EXAM',
              examYear: year ?? { not: null },
              ...cohort,
              ...(status === 'published'
                ? { withdrawnAt: null }
                : status === 'withdrawn'
                  ? { withdrawnAt: { not: null } }
                  : {}),
            },
            orderBy: [{ examYear: 'desc' }, { title: 'asc' }],
            select: {
              id: true,
              title: true,
              board: true,
              grade: true,
              subjectId: true,
              examYear: true,
              source: true,
              questionIds: true,
              totalMarks: true,
              withdrawnAt: true,
              createdAt: true,
              updatedAt: true,
              subject: { select: { name: true } },
            },
          }),
    ]);

    const paperIds = papers.map((p) => p.id);
    const [sittings, origins, names] = await Promise.all([
      sittingCounts(paperIds),
      // How a paper published here was made: typed in, or read from a PDF.
      prisma.customPaper.findMany({
        where: { tenantId, isGlobal: true, publishedPaperId: { in: paperIds } },
        select: { publishedPaperId: true, s3Key: true },
      }),
      prisma.subject.findMany({
        where: { id: { in: drafts.map((d) => d.subjectId).filter((id): id is string => !!id) } },
        select: { id: true, name: true },
      }),
    ]);
    const uploadedFrom = new Map(origins.map((o) => [o.publishedPaperId, o.s3Key]));
    const nameOf = new Map(names.map((s) => [s.id, s.name]));

    const rows: PlatformPaperRow[] = [
      ...drafts.map((d): PlatformPaperRow => {
        const dto = draftDTO(d, nameOf.get(d.subjectId ?? '') ?? null);
        return {
          kind: 'DRAFT',
          id: d.id,
          title: d.title,
          board: d.board,
          grade: d.grade,
          subjectId: d.subjectId,
          subjectName: dto.subjectName,
          examYear: d.examYear,
          state: dto.status,
          source: dto.source,
          questionCount: dto.questionCount,
          totalMarks: dto.totalMarks,
          error: d.error,
          sittings: 0,
          createdAt: dto.createdAt,
          updatedAt: dto.updatedAt,
        };
      }),
      ...papers.map((p): PlatformPaperRow => ({
        kind: 'PAPER',
        id: p.id,
        title: p.title,
        board: p.board,
        grade: p.grade,
        subjectId: p.subjectId,
        subjectName: p.subject.name,
        examYear: p.examYear,
        state: p.withdrawnAt ? 'withdrawn' : 'published',
        source: p.source === 'SEED' ? 'SEED' : uploadedFrom.get(p.id) ? 'UPLOAD' : 'MANUAL',
        questionCount: p.questionIds.length,
        totalMarks: p.totalMarks,
        error: null,
        sittings: sittings.get(p.id) ?? 0,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      })),
    ];
    ok(res, rows);
  }),
);

/**
 * GET /api/v1/platform/papers/bank-sets?board=&grade=
 *
 * CWY's question-bank sets — staged and published, newest first. A set is a
 * `BANK` draft: its questions reach students through Practice → Question bank
 * once published, and there is no paper to list beside it.
 */
platformPapersRouter.get(
  '/bank-sets',
  asyncHandler(async (req, res) => {
    const parsed = platformBankListQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid filter.');
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;

    const sets = await prisma.customPaper.findMany({
      where: {
        tenantId,
        isGlobal: true,
        kind: 'BANK',
        ...(parsed.data.board ? { board: parsed.data.board } : {}),
        ...(parsed.data.grade ? { grade: parsed.data.grade } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      select: DRAFT_SELECT,
    });
    // Each subject's tree once: "untagged" is read against it, as publish reads it.
    const subjectIds = [
      ...new Set(sets.map((s) => s.subjectId).filter((id): id is string => !!id)),
    ];
    const [names, trees] = await Promise.all([
      prisma.subject.findMany({
        where: { id: { in: subjectIds } },
        select: { id: true, name: true },
      }),
      Promise.all(
        subjectIds.map(async (id) => {
          const concepts = await subjectConcepts(id, 'GLOBAL');
          return [id, new Set(concepts.map((c) => c.subtopicId))] as const;
        }),
      ),
    ]);
    const nameOf = new Map(names.map((s) => [s.id, s.name]));
    const treeOf = new Map(trees);

    const rows = sets.map((set): PlatformBankSetRow => {
      const dto = draftDTO(set, nameOf.get(set.subjectId ?? '') ?? null);
      const tree = treeOf.get(set.subjectId ?? '') ?? new Set<string>();
      return {
        id: set.id,
        title: set.title,
        board: set.board,
        grade: set.grade,
        subjectId: set.subjectId,
        subjectName: dto.subjectName,
        state: dto.status,
        source: dto.source,
        fileName: set.fileName,
        questionCount: dto.questionCount,
        untagged: dto.items.filter((item) => !item.subtopicId || !tree.has(item.subtopicId)).length,
        error: set.error,
        createdAt: dto.createdAt,
        updatedAt: dto.updatedAt,
      };
    });
    ok(res, rows);
  }),
);

/** GET /api/v1/platform/papers/concepts?subjectId= — CWY's own sub-topics of one subject. */
platformPapersRouter.get(
  '/concepts',
  asyncHandler(async (req, res) => {
    const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : '';
    if (!subjectId) return fail(res, 400, 'Choose a subject.');
    const subject = await loadGlobalSubject(subjectId);
    if (!subject) return fail(res, 404, 'Subject not found.');
    ok(res, await subjectConcepts(subject.id, 'GLOBAL'));
  }),
);

// ─────────────────────────── staging ───────────────────────────

/** POST /api/v1/platform/papers/drafts — "Type manually": a blank draft, or one with rows. */
platformPapersRouter.post(
  '/drafts',
  asyncHandler(async (req, res) => {
    const parsed = platformPaperCreateBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    const subject = await loadGlobalSubject(parsed.data.subjectId);
    if (!subject) return fail(res, 404, 'Subject not found.');

    // Renumbered from 1 whatever the client sent: every per-row call finds its row by `index`.
    const items = (parsed.data.items ?? []).map((item, i) => ({ ...item, index: i + 1 }));
    const row = await prisma.customPaper.create({
      data: {
        tenantId,
        teacherId: req.user!.id,
        isGlobal: true,
        kind: parsed.data.kind,
        examYear: parsed.data.examYear ?? null,
        classroomId: null,
        // Read from the subject, never the body: the cohort is the subject's.
        board: subject.board,
        grade: subject.grade,
        subjectId: subject.id,
        title: parsed.data.title,
        // A sheet import names its file; rows typed here have none.
        fileName: parsed.data.fileName ?? 'Manual entry',
        status: items.length ? 'review' : 'draft',
        s3Key: null,
        items: items as unknown as Prisma.InputJsonValue,
      },
      select: DRAFT_SELECT,
    });
    logger.info('Platform past paper started', { id: row.id, by: req.user!.id });
    await sendDraft(res, row, 201);
  }),
);

/**
 * POST /api/v1/platform/papers/presign — a PUT URL for a past-paper PDF.
 *
 * The key is chosen here, under the operator's own prefix in the first-party
 * workspace's `past-papers` category (rule 7). Registering it afterwards checks
 * that prefix, so a teacher's upload key can never be registered as a paper
 * for every school.
 */
platformPapersRouter.post(
  '/presign',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 10, label: 'past-paper-presign', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = paperPresignBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(
        res,
        400,
        `A PDF filename and a size up to ${Math.floor(MAX_PDF_BYTES / 1024 / 1024)} MB are required.`,
      );
    }
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    const s3Key = pastPaperKey({ tenantId, operatorId: req.user!.id });
    try {
      const uploadUrl = await presignPut(s3Key, parsed.data.contentType, {
        contentLength: parsed.data.sizeBytes,
      });
      ok(res, { uploadUrl, s3Key });
    } catch (err) {
      logger.error('platform-papers: presign failed', {
        err: err instanceof Error ? err.message : String(err),
      });
      fail(res, 503, 'Uploads are not available right now. You can type the paper in instead.');
    }
  }),
);

/**
 * POST /api/v1/platform/papers/image-presign — a PUT URL for a picture in one
 * of CWY's papers: one an operator adds, or a crop drawn in the editor. Kept
 * with the first-party workspace, like everything CWY publishes.
 */
platformPapersRouter.post(
  '/image-presign',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 60, label: 'platform-image-presign', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = questionImagePresignBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(
        res,
        400,
        `A PNG, JPEG or WEBP picture up to ${Math.floor(MAX_QUESTION_IMAGE_BYTES / 1024 / 1024)} MB is required.`,
      );
    }
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    const s3Key = questionImageKey({
      tenantId,
      userId: req.user!.id,
      contentType: parsed.data.contentType,
    });
    const uploadUrl = await presignPut(s3Key, parsed.data.contentType, {
      contentLength: parsed.data.sizeBytes,
    });
    ok(res, { uploadUrl, s3Key });
  }),
);

/** POST /api/v1/platform/papers/image-urls — URLs for the pictures the editor shows. CWY's only. */
platformPapersRouter.post(
  '/image-urls',
  rateLimit({ windowMs: 60_000, max: 120, label: 'platform-image-urls', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = questionImageUrlsBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Picture keys are required.');
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    ok(res, { urls: await pictureUrls(parsed.data.keys, [tenantId]) });
  }),
);

/**
 * POST /api/v1/platform/papers/drafts/from-pdf — register an uploaded PDF and
 * queue the read: extract, solve, then file every row under a sub-topic.
 */
platformPapersRouter.post(
  '/drafts/from-pdf',
  requireVerified,
  // Every upload is a paid AI read.
  rateLimit({ windowMs: 60_000, max: 5, label: 'past-paper-upload', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = platformPaperUploadBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    // The prefix IS the ownership check.
    if (!isKeyOwnedBy(parsed.data.s3Key, tenantId, req.user!.id, 'past-papers')) {
      return fail(res, 403, 'Upload does not belong to you.');
    }
    const subject = await loadGlobalSubject(parsed.data.subjectId);
    if (!subject) return fail(res, 404, 'Subject not found.');

    const row = await prisma.customPaper.create({
      data: {
        tenantId,
        teacherId: req.user!.id,
        isGlobal: true,
        kind: parsed.data.kind,
        examYear: parsed.data.examYear ?? null,
        classroomId: null,
        board: subject.board,
        grade: subject.grade,
        subjectId: subject.id,
        title: parsed.data.title,
        fileName: parsed.data.fileName,
        status: 'processing',
        s3Key: parsed.data.s3Key,
      },
      select: DRAFT_SELECT,
    });

    await enqueueCustomPaperExtract({ tenantId, customPaperId: row.id });
    await recordJobQueued({
      id: row.id,
      type: 'CUSTOM_PAPER_EXTRACT',
      tenantId,
      studentId: req.user!.id,
    });
    logger.info('Platform past paper uploaded', { id: row.id, by: req.user!.id });
    await sendDraft(res, row, 202);
  }),
);

/** GET /api/v1/platform/papers/drafts/:id — poll while the PDF is read. */
platformPapersRouter.get(
  '/drafts/:id',
  asyncHandler(async (req, res) => {
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    const row = await loadDraft(tenantId, param(req, 'id'));
    if (!row) return fail(res, 404, 'Paper not found.');
    await sendDraft(res, row);
  }),
);

/**
 * PATCH /api/v1/platform/papers/drafts/:id — save the rows, title or year.
 *
 * A draft whose PDF could not be read is still a draft: saving rows into it
 * turns it into a typed-in paper, so a missing AI key or a spent quota never
 * strands the work.
 */
platformPapersRouter.patch(
  '/drafts/:id',
  asyncHandler(async (req, res) => {
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    const row = await loadDraft(tenantId, param(req, 'id'));
    if (!row) return fail(res, 404, 'Paper not found.');
    if (!(EDITABLE as readonly string[]).includes(row.status)) {
      return fail(
        res,
        409,
        row.status === 'published'
          ? 'This paper is already published. Edit its questions from the published paper.'
          : 'This paper is not ready to edit yet.',
      );
    }
    const parsed = platformPaperEditBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const { title, examYear } = parsed.data;
    if (!title && examYear === undefined && !parsed.data.items) {
      return fail(res, 400, 'Nothing to update.');
    }
    if (row.kind === 'BANK' && examYear !== undefined) {
      return fail(res, 400, 'A question-bank set has no exam year.');
    }
    // A past paper's pictures are CWY's own: nothing from a school's prefix.
    const items = parsed.data.items ? withStoredPictures(parsed.data.items, row.items) : null;
    if (items) {
      const foreign = rowWithForeignPicture(items, [tenantId]);
      if (foreign !== null) return fail(res, 400, `Q${foreign}: that picture cannot be used here.`);
    }

    const saved = await prisma.customPaper.update({
      where: { id: row.id },
      data: {
        ...(title ? { title } : {}),
        ...(examYear !== undefined ? { examYear } : {}),
        ...(items
          ? {
              items: items.map((item, i) => ({
                ...item,
                index: i + 1,
              })) as unknown as Prisma.InputJsonValue,
            }
          : {}),
        // Typed rows into a failed read: it is a manual draft now.
        ...(row.status === 'failed' && items ? { status: 'draft', error: null } : {}),
      },
      select: DRAFT_SELECT,
    });
    await sendDraft(res, saved);
  }),
);

/** Find one row of a reviewable draft by its 1-based index. */
async function draftRowFor(req: Request, res: Response, index: number) {
  const tenantId = await firstPartyId(res);
  if (!tenantId) return null;
  const row = await loadDraft(tenantId, param(req, 'id'));
  if (!row) {
    fail(res, 404, 'Paper not found.');
    return null;
  }
  if (!(REVIEWABLE as readonly string[]).includes(row.status)) {
    fail(res, 409, 'This paper is not editable.');
    return null;
  }
  const items = editorItems(row.items);
  const at = items.findIndex((item) => item.index === index);
  if (at < 0) {
    fail(res, 404, 'Question not found in this paper.');
    return null;
  }
  if (!items[at]!.question?.trim()) {
    fail(res, 400, 'Write the question first.');
    return null;
  }
  const subject = row.subjectId ? await loadGlobalSubject(row.subjectId) : null;
  if (!subject) {
    fail(res, 400, 'This paper has no subject. Start it again and choose one.');
    return null;
  }
  return { row, items, at, subject, tenantId };
}

/**
 * POST /api/v1/platform/papers/drafts/:id/figures — find the figures in the
 * uploaded PDF and cut each into its question or option, as the teacher's
 * paper editor does. Answers the Job id to poll.
 */
platformPapersRouter.post(
  '/drafts/:id/figures',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 5, label: 'platform-paper-figures', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    const row = await loadDraft(tenantId, param(req, 'id'));
    if (!row) return fail(res, 404, 'Paper not found.');
    if (!(REVIEWABLE as readonly string[]).includes(row.status)) {
      return fail(res, 409, 'This paper is not editable.');
    }
    if (!row.s3Key) {
      return fail(res, 400, 'This paper was typed in, so there is no PDF to find pictures in.');
    }
    const jobId = await startFigureSearch({
      customPaperId: row.id,
      tenantId,
      userId: req.user!.id,
    });
    ok(res, { jobId }, 202);
  }),
);

/** POST /api/v1/platform/papers/drafts/:id/tag — re-tag one row with AI. */
platformPapersRouter.post(
  '/drafts/:id/tag',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 30, label: 'past-paper-tag', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperTagBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');
    const found = await draftRowFor(req, res, parsed.data.index);
    if (!found) return;
    const { row, items, at, subject } = found;

    const concepts = await subjectConcepts(subject.id, 'GLOBAL');
    let result: PlatformTagResult;
    try {
      result = await tagOne({
        board: row.board,
        grade: row.grade,
        subject: subject.name,
        concepts,
        question: items[at]!.question,
        options: items[at]!.options,
      });
    } catch (err) {
      return aiFailure(req, res, err, 'concept_tag');
    }

    let saved = row;
    if (result.tag) {
      items[at] = { ...items[at]!, subtopicId: result.tag.subtopicId, concept: result.tag.name };
      saved = await prisma.customPaper.update({
        where: { id: row.id },
        data: { items: items as unknown as Prisma.InputJsonValue },
        select: DRAFT_SELECT,
      });
    }
    ok(res, { ...draftDTO(saved, subject.name), ...result });
  }),
);

/** POST /api/v1/platform/papers/drafts/:id/generate-content — draft TEAM for one row. */
platformPapersRouter.post(
  '/drafts/:id/generate-content',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'past-paper-content', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperGenerateBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');
    const found = await draftRowFor(req, res, parsed.data.index);
    if (!found) return;
    const { row, items, at, subject } = found;

    try {
      items[at] = await draftRowTeam({
        board: row.board,
        grade: row.grade,
        subjectName: subject.name,
        item: items[at]!,
        parts: parsed.data.parts,
        mode: parsed.data.mode,
        concepts: await subjectConcepts(subject.id, 'GLOBAL'),
        pdfKey: row.s3Key,
      });
    } catch (err) {
      return aiFailure(req, res, err, 'team');
    }
    const saved = await prisma.customPaper.update({
      where: { id: row.id },
      data: { items: items as unknown as Prisma.InputJsonValue },
      select: DRAFT_SELECT,
    });
    await sendDraft(res, saved);
  }),
);

/**
 * POST /api/v1/platform/papers/drafts/:id/marking-schemes — the editor's
 * "Generate marking scheme" (the teacher editor's route, for a past paper or
 * the bank): one written row's (`index`), or every written row without one.
 * Each is built on its row's own answer. Merged into the rows as they stand
 * when the AI answers, so an edit saved meanwhile is kept.
 */
platformPapersRouter.post(
  '/drafts/:id/marking-schemes',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 10, label: 'past-paper-schemes', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = paperMarkingSchemeBody.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');
    const { index } = parsed.data;
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    const row = await loadDraft(tenantId, param(req, 'id'));
    if (!row) return fail(res, 404, 'Paper not found.');
    if (!(REVIEWABLE as readonly string[]).includes(row.status)) {
      return fail(res, 409, 'This paper is not editable.');
    }
    const subject = row.subjectId ? await loadGlobalSubject(row.subjectId) : null;
    if (!subject)
      return fail(res, 400, 'This paper has no subject. Start it again and choose one.');
    const items = editorItems(row.items);
    if (index !== undefined && !items.some((item) => item.index === index)) {
      return fail(res, 404, 'Question not found in this paper.');
    }

    let drafted: Awaited<ReturnType<typeof draftRowSchemes>>;
    try {
      drafted = await draftRowSchemes({
        board: row.board,
        grade: row.grade,
        subjectName: subject.name,
        items,
        index,
      });
    } catch (err) {
      return aiFailure(req, res, err, 'marking_scheme');
    }
    if (drafted.asked.length === 0) {
      return fail(
        res,
        400,
        index === undefined
          ? 'Every written question already has a marking scheme.'
          : 'A marking scheme is for a written question with its question written in.',
      );
    }

    const latest = await loadDraft(tenantId, row.id);
    if (!latest || !(REVIEWABLE as readonly string[]).includes(latest.status)) {
      return fail(res, 409, 'This paper is not editable.');
    }
    const merged = withDraftedSchemes(
      editorItems(latest.items),
      drafted.schemes,
      index === undefined,
    );
    if (merged.written === 0) {
      return fail(
        res,
        502,
        'The AI could not write a marking scheme just now. Try again, or write it yourself.',
      );
    }
    const saved = await prisma.customPaper.update({
      where: { id: row.id },
      data: { items: merged.items as unknown as Prisma.InputJsonValue },
      select: DRAFT_SELECT,
    });
    await sendDraft(res, saved);
  }),
);

/**
 * POST /api/v1/platform/papers/drafts/:id/videos — find one row's YouTube
 * videos again (the teacher editor's route, for a past paper). Replaces them
 * only when it finds some.
 */
platformPapersRouter.post(
  '/drafts/:id/videos',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'past-paper-videos', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperVideosBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');
    const found = await draftRowFor(req, res, parsed.data.index);
    if (!found) return;
    const { row, items, at, subject } = found;
    const item = items[at]!;

    const videos = await findRowVideos(req, res, {
      board: row.board,
      grade: row.grade,
      subjectName: subject.name,
      concepts: await subjectConcepts(subject.id, 'GLOBAL'),
      item,
    });
    if (!videos) return;
    items[at] = { ...item, videos };
    const saved = await prisma.customPaper.update({
      where: { id: row.id },
      data: { items: items as unknown as Prisma.InputJsonValue },
      select: DRAFT_SELECT,
    });
    await sendDraft(res, saved);
  }),
);

/**
 * POST /api/v1/platform/papers/drafts/:id/similar — draft one row's similar
 * questions again (the teacher editor's route, for a past paper). Replaces
 * them only when AI wrote some that passed.
 */
platformPapersRouter.post(
  '/drafts/:id/similar',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'past-paper-similar', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherPaperSimilarBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'A valid question number is required.');
    const found = await draftRowFor(req, res, parsed.data.index);
    if (!found) return;
    const { row, items, at, subject, tenantId } = found;
    const item = items[at]!;
    if (!item.question?.trim() || !item.answer?.trim()) {
      return fail(res, 400, 'Write the question and its answer before asking for similar ones.');
    }

    let drafted: CustomPaperItem | null;
    try {
      drafted = await draftRowSimilar({
        board: row.board,
        grade: row.grade,
        subjectId: subject.id,
        item,
        pdfKey: row.s3Key,
        // CWY's own pictures, like the ones an operator uploads here.
        owner: { tenantId, userId: req.user!.id },
      });
    } catch (err) {
      return aiFailure(req, res, err, 'similar');
    }
    if (!drafted) {
      return fail(
        res,
        503,
        'AI could not write similar questions for this one right now. Try again, or write them yourself.',
      );
    }
    items[at] = drafted;
    const saved = await prisma.customPaper.update({
      where: { id: row.id },
      data: { items: items as unknown as Prisma.InputJsonValue },
      select: DRAFT_SELECT,
    });
    await sendDraft(res, saved);
  }),
);

/**
 * POST /api/v1/platform/papers/drafts/:id/publish — go live for every school.
 *
 * The teacher's publish rule (`publishableItems`) plus one more: every row is
 * filed under a REAL sub-topic of CWY's tree. A teacher's untagged row lands in
 * her school's "Uploaded papers"; a GLOBAL paper has no school to hold such a
 * node, and a question no report can place is not one to give every student.
 *
 * A `BANK` set publishes the same questions — with their similar questions,
 * which a practice sitting asks at tries 2 and 3 — and no paper: they reach
 * students through Practice → Question bank, filed by sub-topic. No exam year,
 * and no board-paper frequency, because no board set them.
 *
 * Idempotent: an atomic claim on the draft, so a double-click or a retry
 * cannot publish twice.
 */
platformPapersRouter.post(
  '/drafts/:id/publish',
  requireVerified,
  asyncHandler(async (req, res) => {
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    const cp = await loadDraft(tenantId, param(req, 'id'));
    if (!cp) return fail(res, 404, 'Paper not found.');
    const bank = cp.kind === 'BANK';
    if (cp.publishedPaperId || cp.status === 'published') {
      return fail(
        res,
        409,
        bank ? 'This set is already published.' : 'This paper is already published.',
      );
    }
    if (!(REVIEWABLE as readonly string[]).includes(cp.status)) {
      return fail(res, 409, 'This paper is not ready to publish yet.');
    }
    if (!bank && cp.examYear === null) {
      return fail(res, 400, 'Give the year of the exam before publishing.');
    }
    const subject = cp.subjectId ? await loadGlobalSubject(cp.subjectId) : null;
    if (!subject)
      return fail(res, 400, 'This paper has no subject. Start it again and choose one.');

    const prepared = publishableItems(cp.items);
    if (!prepared.ok) return fail(res, 400, prepared.error);
    const { items } = prepared;

    // Re-checked against CWY's own tree rather than trusted: a stale or
    // foreign id is as good as no tag.
    const concepts = await subjectConcepts(subject.id, 'GLOBAL');
    const conceptById = new Map(concepts.map((c) => [c.subtopicId, c]));
    const untagged = items
      .filter((item) => !item.subtopicId || !conceptById.has(item.subtopicId))
      .map((item) => item.index);
    if (untagged.length) return fail(res, 400, UNTAGGED_MSG(untagged, subject.name));
    const keys = new Map(
      (
        await prisma.subTopic.findMany({
          where: { id: { in: [...new Set(items.map((item) => item.subtopicId!))] } },
          select: { id: true, conceptKey: true },
        })
      ).map((row) => [row.id, row.conceptKey]),
    );
    const examYear = cp.examYear;
    // How every question of this draft is found again: where it was made, and from which draft.
    const origin = [bank ? 'platform_bank' : 'platform_upload', `custom:${cp.id}`];

    // `{ paperId }` once published — null for a bank set, which makes no paper.
    const published = await prisma.$transaction(async (tx) => {
      // Atomic claim: only one concurrent publish can flip the status.
      const claimed = await tx.customPaper.updateMany({
        where: { id: cp.id, publishedPaperId: null, status: { in: [...REVIEWABLE] } },
        data: { status: 'publishing' },
      });
      if (claimed.count === 0) return null;

      const questionIds: string[] = [];
      let totalMarks = 0;
      for (const item of items) {
        const tagged = conceptById.get(item.subtopicId!)!;
        // The row's question, and beside it the similar questions a student
        // meets at tries 2 and 3, grouped with it.
        const row = await publishRowWithSimilar(tx, {
          item,
          type: questionTypeFor(item),
          place: placeOf(
            subject.board,
            subject.grade,
            subject.name,
            tagged.chapterName,
            tagged,
            tagged.name,
          ),
          createdBy: req.user!.id,
          data: (fields, role) => ({
            ...fields,
            options: fields.options as Prisma.InputJsonValue | undefined,
            workedExamples: fields.workedExamples as unknown as Prisma.InputJsonValue[],
            commonErrors: fields.commonErrors as unknown as Prisma.InputJsonValue[],
            videos: fields.videos as unknown as Prisma.InputJsonValue[],

            images: fields.images as unknown as Prisma.InputJsonValue[],
            subtopicId: tagged.subtopicId,
            conceptKey: keys.get(tagged.subtopicId)!,
            // CWY's own content, for every school. The CHECK constraint
            // requires the pair to agree.
            visibility: 'GLOBAL',
            ownerTenantId: null,
            board: subject.board,
            grade: subject.grade,
            // A similar question was written for this paper, not set in that
            // year's board exam: no exam year, and no frequency to rank by.
            // Nor is a bank question: no board set it.
            ...(role === 'paper'
              ? {
                  tags: origin,
                  ...(bank ? {} : { boardYears: [examYear!], frequencyCount: 1 }),
                }
              : { tags: [...origin, SIMILAR_QUESTION_TAG] }),
          }),
        });
        questionIds.push(row.id);
        totalMarks += row.maxMarks;
      }

      if (bank) {
        await tx.customPaper.update({ where: { id: cp.id }, data: { status: 'published' } });
        return { paperId: null };
      }

      const paper = await tx.paper.create({
        data: {
          title: cp.title,
          subjectId: subject.id,
          board: subject.board,
          grade: subject.grade,
          questionIds,
          totalMarks,
          // The sum of the questions' own times — what the editor showed.
          totalSeconds: paperSeconds(
            items.map((item) => ({ ...item, type: questionTypeFor(item) })),
          ),
          // A past paper is sat against its clock (`timerModeForPaper`).
          timerMode: timerModeForPaper({ examYear }),
          mode: 'EXAM',
          examYear,
          source: 'PLATFORM_UPLOAD',
          createdBy: req.user!.id,
          // A cohort's, not a class's: every school on this board and grade.
          visibility: 'GLOBAL',
          ownerTenantId: null,
          classroomId: null,
        },
        select: { id: true },
      });

      await tx.customPaper.update({
        where: { id: cp.id },
        data: { status: 'published', publishedPaperId: paper.id },
      });
      return { paperId: paper.id };
    });

    if (!published) return fail(res, 409, 'This paper is already published (or publishing).');
    const { paperId } = published;
    logger.info(bank ? 'Platform question-bank set published' : 'Platform past paper published', {
      customPaperId: cp.id,
      paperId,
      by: req.user!.id,
    });
    ok(res, { paperId, questionCount: items.length }, 201);
  }),
);

/** DELETE /api/v1/platform/papers/drafts/:id — remove a draft that never went live. */
platformPapersRouter.delete(
  '/drafts/:id',
  asyncHandler(async (req, res) => {
    const tenantId = await firstPartyId(res);
    if (!tenantId) return;
    // Never-published only: a published paper is withdrawn, not deleted — its
    // sittings and reports point at it.
    const removed = await prisma.customPaper.deleteMany({
      where: {
        id: param(req, 'id'),
        tenantId,
        isGlobal: true,
        publishedPaperId: null,
        status: { notIn: ['publishing', 'published'] },
      },
    });
    if (removed.count === 0) {
      return fail(res, 409, 'Only a draft that was never published can be deleted.');
    }
    logger.info('Platform past paper draft deleted', { id: param(req, 'id'), by: req.user!.id });
    ok(res, { deleted: true });
  }),
);

// ─────────────────────────── published papers ───────────────────────────

const QUESTION_SELECT = {
  id: true,
  type: true,
  prompt: true,
  maxMarks: true,
  allocatedSeconds: true,
  options: true,
  correctOptionIdx: true,
  correctAnswer: true,
  tipsText: true,
  strongHintText: true,
  theoryRef: true,
  workedExamples: true,
  markingScheme: true,
  commonErrors: true,
  videoRef: true,
  videos: true,
  images: true,
  wordLimit: true,
  ownerTenantId: true,
  variantGroupId: true,
  subtopic: {
    select: {
      id: true,
      name: true,
      topic: { select: { id: true, name: true, unit: { select: { name: true } } } },
    },
  },
} satisfies Prisma.QuestionSelect;

type QuestionRow = Prisma.QuestionGetPayload<{ select: typeof QUESTION_SELECT }>;

/** A stored Question, back as an editor row — the bank's own reading of one. */
function itemFromQuestion(row: QuestionRow, index: number): PublishedPaperItem {
  const b = bankQuestionFrom(row as BankRow);
  const keyed =
    b.type === 'MCQ' && b.options && b.correctOptionIdx !== null
      ? (b.options[b.correctOptionIdx] ?? '')
      : '';
  return {
    index,
    questionId: row.id,
    type: b.type,
    question: b.text,
    answer: b.correctAnswer || keyed,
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
    allocatedSeconds: b.allocatedSeconds,
    wordLimit: b.wordLimit,
    videoRef: b.videoRef,
    videos: b.videos,
    bankId: null,
    aiDrafted: [],
  };
}

async function paperQuestions(questionIds: string[]): Promise<QuestionRow[]> {
  const rows = await prisma.question.findMany({
    where: { id: { in: questionIds }, visibility: 'GLOBAL' },
    select: QUESTION_SELECT,
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return questionIds.map((id) => byId.get(id)).filter((row): row is QuestionRow => Boolean(row));
}

/** Sittings of ANY paper carrying this question — the key is shared, so is the risk. */
function sittingsWithQuestion(questionId: string): Promise<number> {
  return prisma.studentPaper.count({ where: { paper: { questionIds: { has: questionId } } } });
}

/** GET /api/v1/platform/papers/published/:paperId — a live GLOBAL paper, in the editor. */
platformPapersRouter.get(
  '/published/:paperId',
  asyncHandler(async (req, res) => {
    const paper = await loadGlobalPaper(param(req, 'paperId'));
    if (!paper) return fail(res, 404, 'Paper not found.');
    const [rows, sittings] = await Promise.all([
      paperQuestions(paper.questionIds),
      prisma.studentPaper.count({ where: { paperId: paper.id } }),
    ]);
    ok(res, {
      id: paper.id,
      title: paper.title,
      board: paper.board,
      grade: paper.grade,
      subjectId: paper.subjectId,
      subjectName: paper.subject.name,
      examYear: paper.examYear,
      source: paper.source,
      withdrawnAt: paper.withdrawnAt?.toISOString() ?? null,
      sittings,
      totalMarks: paper.totalMarks,
      totalSeconds: paper.totalSeconds,
      items: rows.map((row, i) => itemFromQuestion(row, i + 1)),
    } satisfies PublishedPaperDTO);
  }),
);

/**
 * Withdraw or restore. A paper students have sat is never deleted — their
 * reports and cards point at it — so "remove" means it leaves every list and
 * cannot be started, while every existing sitting and report keeps working.
 */
function setWithdrawn(withdraw: boolean) {
  return asyncHandler(async (req, res) => {
    const paper = await loadGlobalPaper(param(req, 'paperId'));
    if (!paper) return fail(res, 404, 'Paper not found.');
    // Idempotent: withdrawing a withdrawn paper keeps the first date.
    if (withdraw !== Boolean(paper.withdrawnAt)) {
      await prisma.paper.update({
        where: { id: paper.id },
        data: { withdrawnAt: withdraw ? new Date() : null },
      });
      logger.info(withdraw ? 'Past paper withdrawn' : 'Past paper restored', {
        paperId: paper.id,
        by: req.user!.id,
      });
    }
    const after = await loadGlobalPaper(paper.id);
    ok(res, { paperId: paper.id, withdrawnAt: after?.withdrawnAt?.toISOString() ?? null });
  });
}

/** POST /api/v1/platform/papers/published/:paperId/withdraw */
platformPapersRouter.post('/published/:paperId/withdraw', setWithdrawn(true));
/** POST /api/v1/platform/papers/published/:paperId/restore */
platformPapersRouter.post('/published/:paperId/restore', setWithdrawn(false));

const trimmed = (s: string | null | undefined): string => (s ?? '').trim();
const lines = (list: readonly string[] | null | undefined): string =>
  JSON.stringify((list ?? []).map((s) => s.trim()).filter(Boolean));
const steps = (scheme: CustomPaperItem['markingScheme']): string =>
  JSON.stringify(
    (scheme ?? []).filter((s) => s.step.trim()).map((s) => [s.step.trim(), Number(s.marks) || 0]),
  );

/**
 * PATCH /api/v1/platform/papers/published/:paperId/questions/:questionId
 *
 * One question of a live GLOBAL paper, written to the Question row itself —
 * which every paper carrying it shares. Only what CHANGED is written, part by
 * part, so a save that only touched the hints leaves a seeded worked solution,
 * a mistake's grading weight or a chosen video exactly as they were.
 *
 * Marks, time and type are the paper's once published and are not taken from
 * the body: changing them would move totals students were marked against.
 */
platformPapersRouter.patch(
  '/published/:paperId/questions/:questionId',
  asyncHandler(async (req, res) => {
    const parsed = publishedQuestionEditBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const paper = await loadGlobalPaper(param(req, 'paperId'));
    if (!paper) return fail(res, 404, 'Paper not found.');
    const questionId = param(req, 'questionId');
    if (!paper.questionIds.includes(questionId)) return fail(res, 404, 'Question not found.');
    const [row] = await paperQuestions([questionId]);
    if (!row) return fail(res, 404, 'Question not found.');

    const index = paper.questionIds.indexOf(questionId) + 1;
    const current = itemFromQuestion(row, index);
    const type = row.type;
    const next = normalizeMcqItem({
      ...parsed.data.item,
      type: current.type,
      marks: row.maxMarks,
      allocatedSeconds: row.allocatedSeconds,
      wordLimit: row.wordLimit,
    });
    // An MCQ's answer IS its marked option. Blank, or still the text of the
    // option that WAS marked, it follows the mark — or re-marking B as C would
    // leave "B" written as the answer the report shows.
    if (type === 'MCQ' && next.correctOptionIdx != null) {
      const wasMarked =
        current.correctOptionIdx != null ? (current.options?.[current.correctOptionIdx] ?? '') : '';
      if (!next.answer.trim() || trimmed(next.answer) === trimmed(wasMarked)) {
        next.answer = next.options?.[next.correctOptionIdx] ?? '';
      }
    }

    const data: Prisma.QuestionUpdateInput = {};
    const changed: string[] = [];

    // ── The tag ── only ever to another real sub-topic of CWY's tree.
    let place = { id: row.subtopic.id, name: row.subtopic.name, chapter: row.subtopic.topic.name };
    if (next.subtopicId && next.subtopicId !== row.subtopic.id) {
      const concepts = await subjectConcepts(paper.subjectId, 'GLOBAL');
      const picked = concepts.find((c) => c.subtopicId === next.subtopicId);
      if (!picked) return fail(res, 400, 'That sub-topic is not in this subject’s syllabus.');
      const sub = await prisma.subTopic.findUnique({
        where: { id: picked.subtopicId },
        select: { conceptKey: true },
      });
      if (!sub) return fail(res, 400, 'That sub-topic is not in this subject’s syllabus.');
      data.subtopic = { connect: { id: picked.subtopicId } };
      data.conceptKey = sub.conceptKey;
      place = { id: picked.subtopicId, name: picked.name, chapter: picked.chapterName };
      changed.push('sub-topic');
    }

    const fields = questionFieldsFromItem(
      next,
      type,
      placeOf(
        paper.board,
        paper.grade,
        paper.subject.name,
        place.chapter,
        { name: place.name, chapterName: place.chapter },
        place.name,
      ),
    );

    // ── Help ──
    if (trimmed(next.lightHint) !== trimmed(current.lightHint)) {
      data.tipsText = fields.tipsText;
      changed.push('light hint');
    }
    if (trimmed(next.strongHint) !== trimmed(current.strongHint)) {
      data.strongHintText = fields.strongHintText;
      changed.push('strong hint');
    }
    if (trimmed(next.explanation) !== trimmed(current.explanation)) {
      data.theoryRef = fields.theoryRef;
      data.workedExamples = fields.workedExamples as unknown as Prisma.InputJsonValue[];
      changed.push('explanation');
    }
    if (lines(next.mistakes) !== lines(current.mistakes)) {
      data.commonErrors = mistakesToCommonErrors(
        next.mistakes,
      ) as unknown as Prisma.InputJsonValue[];
      changed.push('mistakes');
    }
    if (trimmed(next.videoRef) !== trimmed(current.videoRef)) {
      // Cleared means the sub-topic search, as at publish.
      data.videoRef = fields.videoRef;
      changed.push('video');
    }
    // Written to the whole group, below: a similar question's try shows ITS
    // help, and the videos are the row's, not one question's.
    const videosChanged =
      next.videos !== undefined &&
      JSON.stringify(fields.videos) !== JSON.stringify(current.videos ?? []);
    if (videosChanged) {
      data.videos = fields.videos as unknown as Prisma.InputJsonValue[];
      changed.push('videos');
    }

    // ── The key ──
    const keyChanged =
      trimmed(next.question) !== trimmed(current.question) ||
      trimmed(next.answer) !== trimmed(current.answer) ||
      steps(next.markingScheme) !== steps(current.markingScheme) ||
      (type === 'MCQ' &&
        (lines(next.options) !== lines(current.options) ||
          next.correctOptionIdx !== current.correctOptionIdx));
    if (keyChanged) {
      if (!next.question.trim()) return fail(res, 400, 'The question cannot be blank.');
      if (type === 'MCQ') {
        const options = next.options ?? [];
        if (options.length < 2 || next.correctOptionIdx == null || next.correctOptionIdx < 0) {
          return fail(
            res,
            400,
            'A multiple-choice question needs two options and a correct choice.',
          );
        }
      } else if (!next.answer.trim()) {
        return fail(res, 400, 'A written question needs a model answer.');
      }
      const sittings = await sittingsWithQuestion(questionId);
      if (sittings > 0 && !parsed.data.confirmKeyChange) {
        return fail(
          res,
          409,
          `${sittings} sitting${sittings === 1 ? '' : 's'} already include this question, and their results will not be re-marked. Confirm to change its question or answer key anyway.`,
        );
      }
      data.prompt = fields.prompt;
      data.correctAnswer = fields.correctAnswer;
      data.markingScheme = fields.markingScheme;
      if (type === 'MCQ') {
        data.options = fields.options as Prisma.InputJsonValue;
        data.correctOptionIdx = fields.correctOptionIdx;
      }
      changed.push('answer key');
      logger.warn('Published question key changed', {
        paperId: paper.id,
        questionId,
        sittings,
        by: req.user!.id,
      });
    }

    if (changed.length > 0) {
      await prisma.$transaction([
        prisma.question.update({ where: { id: questionId }, data }),
        ...(videosChanged && row.variantGroupId
          ? [
              prisma.question.updateMany({
                where: { variantGroupId: row.variantGroupId, id: { not: questionId } },
                data: { videos: data.videos as Prisma.InputJsonValue[] },
              }),
            ]
          : []),
      ]);
      logger.info('Published question edited', {
        paperId: paper.id,
        questionId,
        changed,
        by: req.user!.id,
      });
    }
    const [saved] = await paperQuestions([questionId]);
    ok(res, { item: itemFromQuestion(saved!, index), changed });
  }),
);

/** POST /api/v1/platform/papers/tag — tag one question that is not a draft row (the published editor). */
platformPapersRouter.post(
  '/tag',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 30, label: 'past-paper-tag', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = platformTagBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Write the question first.');
    const subject = await loadGlobalSubject(parsed.data.subjectId);
    if (!subject) return fail(res, 404, 'Subject not found.');
    try {
      ok(
        res,
        await tagOne({
          board: subject.board,
          grade: subject.grade,
          subject: subject.name,
          concepts: await subjectConcepts(subject.id, 'GLOBAL'),
          question: parsed.data.question,
          options: parsed.data.options,
        }),
      );
    } catch (err) {
      aiFailure(req, res, err, 'concept_tag');
    }
  }),
);

/**
 * POST /api/v1/platform/papers/team-draft — draft TEAM for one question that is
 * not a draft row (the published editor). Nothing is saved: the editor shows
 * the draft, and the operator's Save writes it.
 */
platformPapersRouter.post(
  '/team-draft',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'past-paper-content', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teamDraftBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    if (!parsed.data.item.question.trim()) return fail(res, 400, 'Write the question first.');
    const subject = await loadGlobalSubject(parsed.data.subjectId);
    if (!subject) return fail(res, 404, 'Subject not found.');
    try {
      ok(
        res,
        await draftRowTeam({
          board: subject.board,
          grade: subject.grade,
          subjectName: subject.name,
          item: parsed.data.item,
          parts: parsed.data.parts,
          mode: parsed.data.mode,
          concepts: await subjectConcepts(subject.id, 'GLOBAL'),
        }),
      );
    } catch (err) {
      aiFailure(req, res, err, 'team');
    }
  }),
);

// ─────────────────────────── the help file ───────────────────────────

/** A stored worked step, if it is one. Seeded rows are `{ step, explanation }`. */
function workedStepsOf(raw: unknown[]): { step: string; explanation: string }[] {
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const { step, explanation } = entry as { step?: unknown; explanation?: unknown };
    const body = String(explanation ?? '').trim();
    return body ? [{ step: String(step ?? '').trim(), explanation: body }] : [];
  });
}

/** A stored mistake, weight and all, so a download → upload round-trip changes nothing. */
function commonErrorsOf(raw: unknown[]): { description: string; weight: number }[] {
  return raw.flatMap((entry) => {
    if (typeof entry === 'string')
      return entry.trim() ? [{ description: entry.trim(), weight: 1 }] : [];
    if (!entry || typeof entry !== 'object') return [];
    const { description, weight } = entry as { description?: unknown; weight?: unknown };
    const text = String(description ?? '').trim();
    const w = Number(weight);
    return text ? [{ description: text, weight: Number.isFinite(w) ? w : 1 }] : [];
  });
}

/** GET /api/v1/platform/papers/published/:paperId/help — the `cwy.paperhelp/1` file. */
platformPapersRouter.get(
  '/published/:paperId/help',
  asyncHandler(async (req, res) => {
    const paper = await loadGlobalPaper(param(req, 'paperId'));
    if (!paper) return fail(res, 404, 'Paper not found.');
    const rows = await paperQuestions(paper.questionIds);
    const questions: Record<string, PaperHelpQuestion> = {};
    rows.forEach((row, i) => {
      questions[row.id] = {
        number: i + 1,
        prompt: row.prompt ?? '',
        tipsText: row.tipsText ?? '',
        strongHintText: row.strongHintText ?? '',
        theoryRef: row.theoryRef ?? '',
        videoRef: row.videoRef ?? '',
        workedExamples: workedStepsOf(row.workedExamples),
        commonErrors: commonErrorsOf(row.commonErrors),
      };
    });
    ok(res, {
      format: PAPER_HELP_FORMAT,
      paperId: paper.id,
      title: paper.title,
      questions,
    } satisfies PaperHelpContent);
  }),
);

/**
 * PUT /api/v1/platform/papers/published/:paperId/help — upload the file.
 *
 * Validated whole before anything is written: the format, that it is THIS
 * paper's file, and that every question it names is on this paper. A key that
 * is present replaces the field (empty clears it); an absent key leaves it
 * alone. Answer keys are not in the format and cannot be reached through it.
 */
platformPapersRouter.put(
  '/published/:paperId/help',
  rateLimit({ windowMs: 60_000, max: 30, label: 'past-paper-help', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const body = paperHelpUploadBody.safeParse(req.body);
    if (!body.success) return fail(res, 400, 'Choose a help file to upload.');
    if (Buffer.byteLength(JSON.stringify(body.data.content ?? null)) > PAPER_HELP_MAX_BYTES) {
      return fail(res, 413, `A help file can be at most ${PAPER_HELP_MAX_BYTES / 1024} KB.`);
    }
    const parsed = paperHelpSchema.safeParse(body.data.content);
    if (!parsed.success) {
      return fail(
        res,
        422,
        `This file is not a valid paper help file — ${describeTheoryNoteErrors(parsed.error).join('; ')}`,
      );
    }
    const paper = await loadGlobalPaper(param(req, 'paperId'));
    if (!paper) return fail(res, 404, 'Paper not found.');
    if (parsed.data.paperId !== paper.id) {
      return fail(
        res,
        422,
        `This help file is for paper ${parsed.data.paperId}, not this one. Download this paper’s file and edit that.`,
      );
    }
    const onPaper = new Set(paper.questionIds);
    const strangers = Object.keys(parsed.data.questions).filter((id) => !onPaper.has(id));
    if (strangers.length) {
      return fail(
        res,
        422,
        `These questions are not on this paper: ${strangers.slice(0, 8).join(', ')}${strangers.length > 8 ? '…' : ''}.`,
      );
    }

    const rows = await paperQuestions(Object.keys(parsed.data.questions));
    const writes: { id: string; data: Prisma.QuestionUpdateInput }[] = [];
    for (const row of rows) {
      const help = parsed.data.questions[row.id]!;
      const data: Prisma.QuestionUpdateInput = {};
      const text = (value: string | null | undefined) => value?.trim() || null;
      if (help.tipsText !== undefined && text(help.tipsText) !== row.tipsText) {
        data.tipsText = text(help.tipsText);
      }
      if (help.strongHintText !== undefined && text(help.strongHintText) !== row.strongHintText) {
        data.strongHintText = text(help.strongHintText);
      }
      if (help.theoryRef !== undefined && text(help.theoryRef) !== row.theoryRef) {
        data.theoryRef = text(help.theoryRef);
      }
      if (help.videoRef !== undefined && text(help.videoRef) !== row.videoRef) {
        data.videoRef = text(help.videoRef);
      }
      if (help.workedExamples !== undefined) {
        const nextSteps = help.workedExamples.map((s) => ({
          step: s.step,
          explanation: s.explanation,
        }));
        if (JSON.stringify(nextSteps) !== JSON.stringify(workedStepsOf(row.workedExamples))) {
          data.workedExamples = nextSteps as unknown as Prisma.InputJsonValue[];
        }
      }
      if (help.commonErrors !== undefined) {
        const nextErrors = help.commonErrors.map((e) =>
          typeof e === 'string'
            ? { description: e, weight: 1 }
            : { description: e.description, weight: e.weight ?? 1 },
        );
        if (JSON.stringify(nextErrors) !== JSON.stringify(commonErrorsOf(row.commonErrors))) {
          data.commonErrors = nextErrors as unknown as Prisma.InputJsonValue[];
        }
      }
      if (Object.keys(data).length) writes.push({ id: row.id, data });
    }

    // All or nothing: half a file applied is a paper nobody can describe.
    if (writes.length) {
      await prisma.$transaction(
        writes.map((w) => prisma.question.update({ where: { id: w.id }, data: w.data })),
      );
    }
    logger.info('Paper help uploaded', {
      paperId: paper.id,
      fileName: body.data.fileName,
      updated: writes.length,
      by: req.user!.id,
    });
    ok(res, {
      updated: writes.length,
      unchanged: rows.length - writes.length,
    } satisfies PaperHelpUploadResult);
  }),
);
