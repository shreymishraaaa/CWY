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

export const teacherAuthoringRouter: Router = Router();

async function loadSubject(req: Request, subjectId: string) {
  return prisma.subject.findFirst({
    where: { id: subjectId, ...visibleTo(req.tenant!.id) },
    select: { id: true, name: true, board: true, grade: true, conceptKey: true },
  });
}

async function teachesSubject(req: Request, subjectId: string): Promise<boolean> {
  if (can(capabilityContext(req), 'author:content')) return true;
  const scope = await prisma.classroomTeacherScope.findFirst({
    where: { tenantId: req.tenant!.id, membershipId: req.membership!.id, subjectId },
    select: { id: true },
  });
  return Boolean(scope);
}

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
      type: { in: ENABLED_QUESTION_TYPES.filter((t) => !type || t === type) },
      subtopic: {
        topic: {
          subject: { conceptKey: subject.conceptKey },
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
        conceptKey: sub.conceptKey,
        board,
        grade,
        difficulty: difficulty ?? null,
        tags: [...new Set([...(tags ?? []), 'authored'])],
        boardYears: [],
        frequencyCount: 1,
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
