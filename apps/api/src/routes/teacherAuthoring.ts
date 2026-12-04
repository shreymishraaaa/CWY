import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import { prisma, UPLOAD_UNIT_NAME, visibleTo, type Prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  BANK_PAGE,
  ENABLED_QUESTION_TYPES,
  isEnabledQuestionType,
  authorQuestionBody,
  conceptTagBody,
  contentIngestBody,
  questionBankQuery,
  teamDraftBody,
  type ContentIngestResult,
  type QuestionBankPage,
} from '@cwy/config/contracts';
import {
  bankQuestionFrom,
  can,
  nothingFoundNote,
  questionFieldsFromItem,
  questionTypeFor,
  readPlainly,
  tagConcept,
  toCandidates,
  type ReadQuestion,
} from '@cwy/core';
import { AiContentRefused, readContentWithAi } from '@cwy/core/ai';
import { capabilityContext, requireCapability, requireVerified } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';
import { pictureTenants, rowWithForeignPicture } from '../lib/questionImages';
import { aiFailure, conceptsForSubject, draftRowTeam, placeOf } from '../lib/paperAuthoring';

/**
 * Setting questions outside one paper: the syllabus a question is tagged
 * with, TEAM drafts for a question not on a paper yet, the question bank,
 * "From your content", and authoring into the bank.
 *
 * Mounted inside `teacherRouter`, so every route here already has a session, an
 * ACTIVE membership in the resolved workspace and `read:assigned-students`.
 * Each adds the capability for its own kind of consequence on top.
 *
 * The bank is the one place a teacher reads answer keys outside their own
 * papers, so it is the one place that checks a relationship beyond the
 * capability: GLOBAL questions and this workspace's own — never another
 * school's — and only in a subject the caller actually teaches here.
 */
export const teacherAuthoringRouter: Router = Router();

/** A subject this workspace can see, with what a prompt and a tag need. */
async function loadSubject(req: Request, subjectId: string) {
  return prisma.subject.findFirst({
    where: { id: subjectId, ...visibleTo(req.tenant!.id) },
    select: { id: true, name: true, board: true, grade: true, conceptKey: true },
  });
}

/**
 * Does the caller teach this subject in this workspace?
 *
 * CWY's own content authors curate the shared bank and hold no classrooms, so
 * `author:content` stands in for a scope there. Everyone else needs a
 * classroom in which they hold the subject — the same relation that decides
 * who may set a paper.
 */
async function teachesSubject(req: Request, subjectId: string): Promise<boolean> {
  if (can(capabilityContext(req), 'author:content')) return true;
  const scope = await prisma.classroomTeacherScope.findFirst({
    where: { tenantId: req.tenant!.id, membershipId: req.membership!.id, subjectId },
    select: { id: true },
  });
  return Boolean(scope);
}

/** GET /api/v1/teacher/concepts?subjectId= — the sub-topics a question can be tagged with. */
teacherAuthoringRouter.get(
  '/concepts',
  requireCapability('create:paper'),
  asyncHandler(async (req, res) => {
    const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : '';
    if (!subjectId) return fail(res, 400, 'Choose a subject.');
    const subject = await loadSubject(req, subjectId);
    if (!subject) return fail(res, 404, 'Subject not found.');
    ok(res, await conceptsForSubject(req.tenant!.id, subject.id));
  }),
);

/** POST /api/v1/teacher/tag — tag a question that is not on a paper yet (the Author page). */
teacherAuthoringRouter.post(
  '/tag',
  requireCapability('create:paper'),
  rateLimit({ windowMs: 60_000, max: 60, label: 'concept-tag', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = conceptTagBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Write the question first.');
    const subject = await loadSubject(req, parsed.data.subjectId);
    if (!subject) return fail(res, 404, 'Subject not found.');
    const concepts = await conceptsForSubject(req.tenant!.id, subject.id);
    ok(res, tagConcept(parsed.data.text, concepts, parsed.data.chapterId));
  }),
);

/** POST /api/v1/teacher/team-draft — draft TEAM for a question that is not on a paper yet. */
teacherAuthoringRouter.post(
  '/team-draft',
  requireCapability('create:paper'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'paper-content', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teamDraftBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
    }
    if (!parsed.data.item.question.trim()) {
      return fail(res, 400, 'Write the question before asking AI for its TEAM.');
    }
    const subject = await loadSubject(req, parsed.data.subjectId);
    if (!subject) return fail(res, 404, 'Subject not found.');
    const concepts = await conceptsForSubject(req.tenant!.id, subject.id);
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
          concepts,
        }),
      );
    } catch (err) {
      aiFailure(req, res, err, 'team');
    }
  }),
);

/**
 * GET /api/v1/teacher/question-bank?subjectId=&q=&chapterId=&type=
 *
 * "Add from bank". Teacher-only, and that is load-bearing: a bank question
 * carries its answer key and scheme, which is what lets it arrive in a paper
 * with its TEAM written. Scoped twice — by workspace in the query (GLOBAL or
 * this tenant's own, never another school's), and by relation before it (a
 * subject the caller teaches here). This workspace's own questions first.
 */
teacherAuthoringRouter.get(
  '/question-bank',
  requireCapability('create:paper'),
  asyncHandler(async (req, res) => {
    const parsed = questionBankQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Choose a subject.');
    const { subjectId, q, chapterId, type } = parsed.data;

    const subject = await loadSubject(req, subjectId);
    if (!subject) return fail(res, 404, 'Subject not found.');
    if (!(await teachesSubject(req, subject.id))) {
      return fail(res, 403, 'You can only browse the bank for a subject you teach here.');
    }

    const tenantId = req.tenant!.id;
    const needle = q?.trim();
    // By concept, not by row: the bank stays filed under the year each
    // question was written in, and this subject (and chapter) may be a later
    // year's copy of the one it was written against.
    const chapter = chapterId
      ? await prisma.topic.findFirst({
          where: { id: chapterId, subjectId: subject.id },
          select: { conceptKey: true },
        })
      : null;
    const where: Prisma.QuestionWhereInput = {
      ...visibleTo(tenantId),
      board: subject.board,
      grade: subject.grade,
      // Only what a paper may carry: a written question picked from the bank
      // would arrive in a paper that cannot be published.
      type: { in: ENABLED_QUESTION_TYPES.filter((t) => !type || t === type) },
      subtopic: {
        topic: {
          subject: { conceptKey: subject.conceptKey },
          // A chapter id that is not this subject's finds nothing, as before.
          ...(chapterId ? { conceptKey: chapter?.conceptKey ?? { in: [] } } : {}),
        },
      },
      ...(needle
        ? {
            AND: [
              {
                OR: [
                  { prompt: { contains: needle, mode: 'insensitive' } },
                  { subtopic: { name: { contains: needle, mode: 'insensitive' } } },
                  { subtopic: { topic: { name: { contains: needle, mode: 'insensitive' } } } },
                  {
                    subtopic: {
                      topic: { unit: { name: { contains: needle, mode: 'insensitive' } } },
                    },
                  },
                ],
              },
            ],
          }
        : {}),
    };

    const [total, rows, chapters] = await Promise.all([
      prisma.question.count({ where }),
      prisma.question.findMany({
        where,
        // TENANT sorts after GLOBAL in the enum, so desc puts this
        // workspace's own questions first — the one she wrote this morning
        // should not need paging for.
        orderBy: [{ visibility: 'desc' }, { frequencyCount: 'desc' }, { createdAt: 'desc' }],
        take: BANK_PAGE,
        select: {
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
          subtopic: {
            select: {
              id: true,
              name: true,
              topic: { select: { id: true, name: true, unit: { select: { name: true } } } },
            },
          },
        },
      }),
      prisma.topic.findMany({
        where: {
          subjectId: subject.id,
          ...visibleTo(tenantId),
          unit: { name: { not: UPLOAD_UNIT_NAME } },
        },
        orderBy: [{ unit: { order: 'asc' } }, { order: 'asc' }],
        select: { id: true, name: true, unit: { select: { id: true, name: true } } },
      }),
    ]);

    ok(res, {
      total,
      results: rows.map((row) => bankQuestionFrom(row as Parameters<typeof bankQuestionFrom>[0])),
      chapters: chapters.map((row) => ({
        id: row.id,
        name: row.name,
        unitId: row.unit.id,
        unitName: row.unit.name,
      })),
    } satisfies QuestionBankPage);
  }),
);

/**
 * POST /api/v1/teacher/content-ingest — "From your content".
 *
 * Pasted material only: a file would have to arrive presigned, never through
 * Express, and the reader for it is the paper extractor's job, not this route's.
 * Gemini reads the text; when AI is unavailable the plain reading in
 * `@cwy/core` stands in and the page is told so. Nothing is stored — the
 * teacher ticks rows, and only those reach `POST /custom-papers`.
 */
teacherAuthoringRouter.post(
  '/content-ingest',
  requireCapability('create:paper'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 10, label: 'content-ingest', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = contentIngestBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, 'Paste at least a few sentences of material, and choose a subject.');
    }
    const { text, mode, count, chapterId } = parsed.data;

    const subject = await loadSubject(req, parsed.data.subjectId);
    if (!subject) return fail(res, 404, 'Subject not found.');
    if (!(await teachesSubject(req, subject.id))) {
      return fail(res, 403, 'You can only set questions in a subject you teach here.');
    }
    const concepts = await conceptsForSubject(req.tenant!.id, subject.id);
    const topic = chapterId ? concepts.find((c) => c.chapterId === chapterId) : undefined;
    if (chapterId && !topic) return fail(res, 400, 'That topic is not in this subject.');

    let read: ReadQuestion[];
    let note: string | null = null;
    try {
      read = await readContentWithAi({
        board: subject.board,
        grade: subject.grade,
        mode,
        count,
        syllabus: [subject.name, topic?.chapterName].filter(Boolean).join(' · '),
        text,
      });
    } catch (err) {
      if (err instanceof AiContentRefused) return fail(res, 422, err.message);
      logger.warn('Content ingest fell back to the plain reading', {
        userId: req.user!.id,
        err: err instanceof Error ? err.name : String(err),
      });
      read = readPlainly(text, mode);
      note =
        'AI reading is not available right now, so these were picked out by a simple rule — numbered ' +
        'lines and lines ending in "?" as questions, full sentences as facts. Check each one before you tick it.';
    }

    const candidates = toCandidates(read, { mode, count, concepts, chapterId });
    if (candidates.length === 0) note = nothingFoundNote(mode);
    ok(res, { candidates, note } satisfies ContentIngestResult);
  }),
);

/**
 * POST /api/v1/teacher/questions — author one question into the bank.
 *
 * Where it goes is the server's decision, from the caller's capability, never
 * the body's: CWY's own content authors (`author:content`, first-party only)
 * write the shared GLOBAL bank; every other teacher (`author:tenant-content`)
 * writes their OWN workspace's bank, TENANT-visible and owned by it, so it
 * comes back in that school's "Add from bank" and nowhere else.
 */
teacherAuthoringRouter.post(
  '/questions',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 30, label: 'author-question', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const ctx = capabilityContext(req);
    const shared = can(ctx, 'author:content');
    if (!shared && !can(ctx, 'author:tenant-content')) return fail(res, 403, 'Forbidden');

    const parsed = authorQuestionBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
    }
    const { item, subtopicId, board, grade, difficulty, tags } = parsed.data;
    const tenantId = req.tenant!.id;
    if (rowWithForeignPicture([item], await pictureTenants(tenantId)) !== null) {
      return fail(res, 400, 'That picture cannot be used here.');
    }

    // The sub-topic is a candidate from the body; the relation decides. It must
    // be in the named cohort, visible here, and in a subject the caller teaches.
    const sub = await prisma.subTopic.findFirst({
      where: {
        id: subtopicId,
        ...visibleTo(tenantId),
        topic: { subject: { board, grade } },
      },
      select: {
        id: true,
        name: true,
        conceptKey: true,
        topic: { select: { name: true, subject: { select: { id: true, name: true } } } },
      },
    });
    if (!sub) return fail(res, 400, 'Sub-topic not found for that board and grade.');
    if (!(await teachesSubject(req, sub.topic.subject.id))) {
      return fail(res, 403, 'You can only author questions in a subject you teach here.');
    }

    const type = questionTypeFor(item);
    if (!isEnabledQuestionType(type)) {
      return fail(res, 400, 'This question type is not supported in papers.');
    }
    const fields = questionFieldsFromItem(
      item,
      type,
      placeOf(
        board,
        grade,
        sub.topic.subject.name,
        sub.topic.name,
        { name: sub.name, chapterName: sub.topic.name },
        sub.name,
      ),
    );
    // `qa_` marks an authored question — `GET /admin/questions?authoredOnly`
    // filters on it.
    const id = `qa_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const created = await prisma.question.create({
      data: {
        ...fields,
        options: fields.options as Prisma.InputJsonValue | undefined,
        workedExamples: fields.workedExamples as unknown as Prisma.InputJsonValue[],
        commonErrors: fields.commonErrors as unknown as Prisma.InputJsonValue[],
        videos: fields.videos as unknown as Prisma.InputJsonValue[],

        images: fields.images as unknown as Prisma.InputJsonValue[],
        id,
        subtopicId: sub.id,
        // Read from the subtopic rather than rebuilt from the request: the two
        // must describe the same node, and only one of them can be authoritative.
        conceptKey: sub.conceptKey,
        board,
        grade,
        difficulty: difficulty ?? null,
        tags: [...new Set([...(tags ?? []), 'authored'])],
        boardYears: [],
        frequencyCount: 1,
        // The CHECK constraint requires the pair to agree.
        visibility: shared ? 'GLOBAL' : 'TENANT',
        ownerTenantId: shared ? null : tenantId,
      },
      select: { id: true, visibility: true },
    });
    logger.info('Question authored', {
      id: created.id,
      by: req.user!.id,
      tenantId,
      visibility: created.visibility,
    });
    ok(res, created, 201);
  }),
);
