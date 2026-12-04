import { Router } from 'express';
import {
  getActiveAcademicYear,
  offerChapterToFollowers,
  prisma,
  UPLOAD_UNIT_NAME,
  upsertChapter,
  upsertSubject,
  upsertSubTopic,
  upsertUnit,
} from '@cwy/db';
import { gradeLabel, logger } from '@cwy/config';
import {
  THEORY_NOTE_MAX_BYTES,
  createCurriculumLevelBody,
  createCurriculumNodeBody,
  renameCurriculumLevelBody,
  curriculumNodeLevelQuery,
  curriculumTreeQuery,
  describeTheoryNoteErrors,
  renameCurriculumNodeBody,
  syllabusQuery,
  theoryNoteQuery,
  theoryNoteSchema,
  theoryNoteUploadBody,
} from '@cwy/config/contracts';
import type {
  AcademicYearDTO,
  CurriculumLevelDTO,
  CurriculumLevelsDTO,
  CurriculumTreeDTO,
  SyllabusDTO,
  TheoryNoteContent,
  TheoryNoteDTO,
  TheoryNoteLevel,
} from '@cwy/config/contracts';
import { requireAuth, requireCapability } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

export const curriculumRouter: Router = Router();

curriculumRouter.use(requireAuth);

const isLevelKind = (kind: string): kind is 'BOARD' | 'GRADE' =>
  kind === 'BOARD' || kind === 'GRADE';

async function levelsInUse(): Promise<{ boards: Set<string>; grades: Set<string> }> {
  const [subjects, profiles] = await Promise.all([
    prisma.subject.findMany({ select: { board: true, grade: true }, distinct: ['board', 'grade'] }),
    prisma.studentMembershipProfile.findMany({
      select: { board: true, grade: true },
      distinct: ['board', 'grade'],
    }),
  ]);
  const all = [...subjects, ...profiles];
  return { boards: new Set(all.map((r) => r.board)), grades: new Set(all.map((r) => r.grade)) };
}

curriculumRouter.get(
  '/levels',
  asyncHandler(async (_req, res) => {
    const year = await getActiveAcademicYear(prisma);
    const [boards, grades, used, taught] = await Promise.all([
      prisma.curriculumBoard.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }),
      prisma.curriculumGrade.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }),
      levelsInUse(),
      prisma.subject.findMany({
        where: { academicYearId: year.id, visibility: 'GLOBAL' },
        select: { board: true, grade: true },
        distinct: ['board', 'grade'],
      }),
    ]);
    const dto =
      (set: Set<string>) =>
      (row: { code: string; label: string; sortOrder: number }): CurriculumLevelDTO => ({
        code: row.code,
        label: row.label,
        sortOrder: row.sortOrder,
        inUse: set.has(row.code),
      });
    const body: CurriculumLevelsDTO = {
      boards: boards.map(dto(used.boards)),
      grades: grades.map(dto(used.grades)),
      cohorts: taught,
    };
    ok(res, body);
  }),
);

curriculumRouter.post(
  '/levels',
  requireCapability('manage:curriculum'),
  rateLimit({ windowMs: 60_000, max: 20, label: 'curriculum-level', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = createCurriculumLevelBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
    }
    const { kind, code, label } = parsed.data;

    if (kind === 'BOARD') {
      const existing = await prisma.curriculumBoard.findUnique({ where: { code } });
      if (existing) return fail(res, 409, `There is already a board ${code}.`);
      const count = await prisma.curriculumBoard.count();
      const row = await prisma.curriculumBoard.create({
        data: { code, label, sortOrder: (count + 1) * 10 },
      });
      logger.info('Curriculum board created', { code, by: req.user!.id });
      return ok(
        res,
        { code: row.code, label: row.label, sortOrder: row.sortOrder, inUse: false },
        201,
      );
    }

    const grades = await prisma.curriculumGrade.findMany({ select: { code: true } });
    if (grades.some((g) => g.code === code)) {
      return fail(res, 409, `There is already a grade ${code}.`);
    }
    const clash = grades.find((g) => gradeLabel(g.code) === gradeLabel(code));
    if (clash) {
      return fail(
        res,
        409,
        `${code} would read as grade ${gradeLabel(code)}, which is already ${clash.code}.`,
      );
    }
    const number = Number(gradeLabel(code));
    const row = await prisma.curriculumGrade.create({
      data: { code, label, sortOrder: Number.isFinite(number) ? number : 1000 + grades.length },
    });
    logger.info('Curriculum grade created', { code, by: req.user!.id });
    ok(res, { code: row.code, label: row.label, sortOrder: row.sortOrder, inUse: false }, 201);
  }),
);

curriculumRouter.patch(
  '/levels/:kind/:code',
  requireCapability('manage:curriculum'),
  asyncHandler(async (req, res) => {
    const kind = param(req, 'kind').toUpperCase();
    const code = param(req, 'code');
    if (!isLevelKind(kind)) return fail(res, 404, 'Not found.');
    const parsed = renameCurriculumLevelBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Give it a name.');

    const updated =
      kind === 'BOARD'
        ? await prisma.curriculumBoard.updateMany({ where: { code }, data: parsed.data })
        : await prisma.curriculumGrade.updateMany({ where: { code }, data: parsed.data });
    if (updated.count === 0) return fail(res, 404, 'Not found.');
    ok(res, { code, ...parsed.data });
  }),
);

curriculumRouter.delete(
  '/levels/:kind/:code',
  requireCapability('manage:curriculum'),
  asyncHandler(async (req, res) => {
    const kind = param(req, 'kind').toUpperCase();
    const code = param(req, 'code');
    if (!isLevelKind(kind)) return fail(res, 404, 'Not found.');
    const used = await levelsInUse();
    if ((kind === 'BOARD' ? used.boards : used.grades).has(code)) {
      return fail(res, 409, `${code} has subjects or students under it, so it stays.`);
    }
    try {
      const removed =
        kind === 'BOARD'
          ? await prisma.curriculumBoard.deleteMany({ where: { code } })
          : await prisma.curriculumGrade.deleteMany({ where: { code } });
      if (removed.count === 0) return fail(res, 404, 'Not found.');
    } catch (err) {
      if ((err as { code?: string }).code === 'P2003') {
        return fail(res, 409, `${code} is still in use, so it stays.`);
      }
      throw err;
    }
    logger.info('Curriculum level removed', { kind, code, by: req.user!.id });
    ok(res, { removed: true });
  }),
);

curriculumRouter.get(
  '/years',
  asyncHandler(async (_req, res) => {
    const years = await prisma.academicYear.findMany({
      orderBy: { slug: 'desc' },
      select: {
        id: true,
        label: true,
        slug: true,
        isActive: true,
        _count: {
          select: {
            subjects: { where: { visibility: 'GLOBAL' } },
            tenants: { where: { type: 'SCHOOL' } },
          },
        },
      },
    });
    ok(
      res,
      years.map(({ _count, ...year }) => ({
        ...year,
        subjectCount: _count.subjects,
        schoolCount: _count.tenants,
      })) satisfies AcademicYearDTO[],
    );
  }),
);

function readYear(academicYearId: string | undefined) {
  return academicYearId
    ? prisma.academicYear.findUnique({
        where: { id: academicYearId },
        select: { id: true, label: true, slug: true, isActive: true },
      })
    : getActiveAcademicYear(prisma).then((y) => ({ ...y, isActive: true }));
}

curriculumRouter.get(
  '/tree',
  asyncHandler(async (req, res) => {
    const parsed = curriculumTreeQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid curriculum filter.');
    const { board, grade } = parsed.data;

    const year = await readYear(parsed.data.academicYearId);
    if (!year) return fail(res, 404, 'Not found');

    const levels = await Promise.all([
      prisma.curriculumBoard.findMany({
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
        select: { code: true },
      }),
      prisma.curriculumGrade.findMany({
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
        select: { code: true },
      }),
    ]);

    const subjects =
      board && grade
        ? await prisma.subject.findMany({
            where: { academicYearId: year.id, board, grade },
            orderBy: [{ order: 'asc' }, { name: 'asc' }],
            select: {
              id: true,
              name: true,
              slug: true,
              key: true,
              conceptKey: true,
              order: true,
              units: {
                orderBy: [{ order: 'asc' }, { name: 'asc' }],
                select: {
                  id: true,
                  name: true,
                  slug: true,
                  key: true,
                  conceptKey: true,
                  order: true,
                  topics: {
                    orderBy: [{ order: 'asc' }, { name: 'asc' }],
                    select: {
                      id: true,
                      name: true,
                      slug: true,
                      key: true,
                      conceptKey: true,
                      order: true,
                      _count: { select: { subtopics: true } },
                    },
                  },
                },
              },
            },
          })
        : [];

    ok(res, {
      academicYear: year,
      boards: levels[0].map((b) => b.code),
      grades: levels[1].map((g) => g.code),
      subjects: subjects.map((subject) => ({
        ...subject,
        units: subject.units.map((unit) => ({
          id: unit.id,
          name: unit.name,
          slug: unit.slug,
          key: unit.key,
          conceptKey: unit.conceptKey,
          order: unit.order,
          chapters: unit.topics.map((topic) => ({
            id: topic.id,
            name: topic.name,
            slug: topic.slug,
            key: topic.key,
            conceptKey: topic.conceptKey,
            order: topic.order,
            subtopicCount: topic._count.subtopics,
          })),
        })),
      })),
    } satisfies CurriculumTreeDTO);
  }),
);

curriculumRouter.get(
  '/syllabus',
  requireCapability('manage:curriculum'),
  asyncHandler(async (req, res) => {
    const parsed = syllabusQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Choose a board and a grade.');
    const { board, grade } = parsed.data;

    const year = await readYear(parsed.data.academicYearId);
    if (!year) return fail(res, 404, 'Not found');

    const byOrder = [{ order: 'asc' as const }, { name: 'asc' as const }];
    const named = { id: true, name: true } as const;
    const subjects = await prisma.subject.findMany({
      where: { academicYearId: year.id, board, grade },
      orderBy: byOrder,
      select: {
        ...named,
        units: {
          where: { name: { not: UPLOAD_UNIT_NAME } },
          orderBy: byOrder,
          select: {
            ...named,
            topics: {
              orderBy: byOrder,
              select: { ...named, subtopics: { orderBy: byOrder, select: named } },
            },
          },
        },
      },
    });

    ok(res, { academicYear: year, board, grade, subjects } satisfies SyllabusDTO);
  }),
);

curriculumRouter.get(
  '/chapters/:chapterId/subtopics',
  asyncHandler(async (req, res) => {
    const subtopics = await prisma.subTopic.findMany({
      where: { topicId: param(req, 'chapterId') },
      orderBy: [{ order: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, slug: true, key: true, conceptKey: true, order: true },
    });
    ok(res, subtopics);
  }),
);

curriculumRouter.post(
  '/nodes',
  requireCapability('manage:curriculum'),
  rateLimit({ windowMs: 60_000, max: 120, label: 'create-curriculum-node', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = createCurriculumNodeBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid curriculum entry.');
    }
    const { level, parentId, name, board, grade } = parsed.data;

    try {
      if (level === 'SUBJECT') {
        if (!board || !grade) return fail(res, 400, 'Choose a board and grade for the subject.');
        const year = await prisma.academicYear.findUnique({
          where: { id: parentId },
          select: { id: true, slug: true },
        });
        if (!year) return fail(res, 404, 'Not found');
        const [boardRow, gradeRow] = await Promise.all([
          prisma.curriculumBoard.findUnique({ where: { code: board }, select: { code: true } }),
          prisma.curriculumGrade.findUnique({ where: { code: grade }, select: { code: true } }),
        ]);
        if (!boardRow) return fail(res, 400, `There is no board ${board}. Add it first.`);
        if (!gradeRow) return fail(res, 400, `There is no grade ${grade}. Add it first.`);
        const order = await prisma.subject.count({
          where: { academicYearId: year.id, board, grade },
        });
        const created = await upsertSubject(prisma, year, { board, grade, name }, { order });
        logger.info('Curriculum subject created', { key: created.key });
        return ok(res, created, 201);
      }

      if (level === 'UNIT') {
        const subject = await prisma.subject.findUnique({
          where: { id: parentId },
          select: { id: true, key: true, conceptKey: true, _count: { select: { units: true } } },
        });
        if (!subject) return fail(res, 404, 'Not found');
        const created = await upsertUnit(prisma, subject, name, { order: subject._count.units });
        return ok(res, created, 201);
      }

      if (level === 'CHAPTER') {
        const unit = await prisma.unit.findUnique({
          where: { id: parentId },
          select: { id: true, key: true, conceptKey: true, subjectId: true },
        });
        if (!unit) return fail(res, 404, 'Not found');
        const order = await prisma.topic.count({ where: { subjectId: unit.subjectId } });
        const created = await upsertChapter(prisma, unit, name, { order });
        const schools = await offerChapterToFollowers(prisma, created.id);
        logger.info('Curriculum topic created', { key: created.key, offeredToSchools: schools });
        return ok(res, created, 201);
      }

      const chapter = await prisma.topic.findUnique({
        where: { id: parentId },
        select: { id: true, key: true, conceptKey: true, _count: { select: { subtopics: true } } },
      });
      if (!chapter) return fail(res, 404, 'Not found');
      const created = await upsertSubTopic(prisma, chapter, name, {
        order: chapter._count.subtopics,
      });
      return ok(res, created, 201);
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err;
      logger.warn('Curriculum node create rejected', { level, name, err: String(err) });
      return fail(res, 409, 'Something with that name already exists here.');
    }
  }),
);

curriculumRouter.patch(
  '/nodes/:nodeId',
  requireCapability('manage:curriculum'),
  asyncHandler(async (req, res) => {
    const parsed = renameCurriculumNodeBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Enter a name.');
    const nodeId = param(req, 'nodeId');
    const { level, name } = parsed.data;

    const select = { id: true, name: true, slug: true, key: true } as const;
    const rename = async () => {
      switch (level) {
        case 'SUBJECT':
          return prisma.subject.update({ where: { id: nodeId }, data: { name }, select });
        case 'UNIT':
          return prisma.unit.update({ where: { id: nodeId }, data: { name }, select });
        case 'CHAPTER':
          return prisma.topic.update({ where: { id: nodeId }, data: { name }, select });
        case 'SUBTOPIC':
          return prisma.subTopic.update({ where: { id: nodeId }, data: { name }, select });
      }
    };

    try {
      ok(res, await rename());
    } catch {
      fail(res, 404, 'Not found');
    }
  }),
);

curriculumRouter.delete(
  '/nodes/:nodeId',
  requireCapability('manage:curriculum'),
  rateLimit({ windowMs: 60_000, max: 60, label: 'delete-curriculum-node', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = curriculumNodeLevelQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Say which level to remove from.');
    const nodeId = param(req, 'nodeId');
    const { level } = parsed.data;

    const under =
      level === 'SUBJECT'
        ? { topic: { subjectId: nodeId } }
        : level === 'UNIT'
          ? { topic: { unitId: nodeId } }
          : level === 'CHAPTER'
            ? { topicId: nodeId }
            : { id: nodeId };

    const exists =
      level === 'SUBJECT'
        ? await prisma.subject.count({ where: { id: nodeId } })
        : level === 'UNIT'
          ? await prisma.unit.count({ where: { id: nodeId } })
          : level === 'CHAPTER'
            ? await prisma.topic.count({ where: { id: nodeId } })
            : await prisma.subTopic.count({ where: { id: nodeId } });
    if (!exists) return fail(res, 404, 'Not found');

    const [questions, scaffold, papers, teachers] = await Promise.all([
      prisma.question.count({ where: { subtopic: under } }),
      prisma.scaffoldLevel.count({ where: { subtopic: under } }),
      level === 'SUBJECT' ? prisma.paper.count({ where: { subjectId: nodeId } }) : 0,
      level === 'SUBJECT'
        ? prisma.classroomTeacherScope.count({ where: { subjectId: nodeId } })
        : level === 'UNIT'
          ? prisma.classroomTeacherScope.count({ where: { unitId: nodeId } })
          : 0,
    ]);
    const blockers = [
      questions && `${questions} question${questions === 1 ? '' : 's'}`,
      scaffold && `${scaffold} scaffold level${scaffold === 1 ? '' : 's'}`,
      papers && `${papers} paper${papers === 1 ? '' : 's'}`,
      teachers && `${teachers} teacher assignment${teachers === 1 ? '' : 's'}`,
    ].filter(Boolean);
    if (blockers.length > 0) {
      return fail(
        res,
        409,
        `This still has ${blockers.join(', ')} under it, so it cannot be removed.`,
      );
    }

    switch (level) {
      case 'SUBJECT':
        await prisma.subject.delete({ where: { id: nodeId } });
        break;
      case 'UNIT':
        await prisma.unit.delete({ where: { id: nodeId } });
        break;
      case 'CHAPTER':
        await prisma.topic.delete({ where: { id: nodeId } });
        break;
      case 'SUBTOPIC':
        await prisma.subTopic.delete({ where: { id: nodeId } });
        break;
    }

    logger.warn('Curriculum node removed', { level, nodeId, by: req.user!.id });
    ok(res, { removed: true });
  }),
);

async function theoryNode(level: TheoryNoteLevel, nodeId: string) {
  return level === 'CHAPTER'
    ? prisma.topic.findUnique({ where: { id: nodeId }, select: { conceptKey: true } })
    : prisma.subTopic.findUnique({ where: { id: nodeId }, select: { conceptKey: true } });
}

function theoryDTO(row: {
  level: TheoryNoteLevel;
  conceptKey: string;
  fileName: string | null;
  updatedAt: Date;
  content: unknown;
}): TheoryNoteDTO {
  return {
    level: row.level,
    conceptKey: row.conceptKey,
    fileName: row.fileName,
    updatedAt: row.updatedAt.toISOString(),
    content: row.content as TheoryNoteContent,
  };
}

curriculumRouter.get(
  '/theory',
  requireCapability('manage:curriculum'),
  asyncHandler(async (req, res) => {
    const parsed = theoryNoteQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Choose a topic or sub-topic.');
    const node = await theoryNode(parsed.data.level, parsed.data.nodeId);
    if (!node) return fail(res, 404, 'Not found');
    const row = await prisma.theoryNote.findUnique({ where: { conceptKey: node.conceptKey } });
    ok(res, row ? theoryDTO(row) : null);
  }),
);

curriculumRouter.put(
  '/theory',
  requireCapability('manage:curriculum'),
  rateLimit({ windowMs: 60_000, max: 60, label: 'theory-note', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = theoryNoteUploadBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose a topic or sub-topic and a file.');
    const { level, nodeId, fileName } = parsed.data;

    if (Buffer.byteLength(JSON.stringify(parsed.data.content ?? null)) > THEORY_NOTE_MAX_BYTES) {
      return fail(res, 413, `A theory note can be at most ${THEORY_NOTE_MAX_BYTES / 1024} KB.`);
    }
    const content = theoryNoteSchema.safeParse(parsed.data.content);
    if (!content.success) {
      return fail(
        res,
        422,
        `This file is not a valid theory note — ${describeTheoryNoteErrors(content.error).join('; ')}`,
      );
    }

    const node = await theoryNode(level, nodeId);
    if (!node) return fail(res, 404, 'Not found');

    const data = {
      level,
      content: content.data,
      fileName: fileName ?? null,
      updatedBy: req.user!.id,
    };
    const row = await prisma.theoryNote.upsert({
      where: { conceptKey: node.conceptKey },
      create: { conceptKey: node.conceptKey, ...data },
      update: data,
    });
    logger.info('Theory note saved', { conceptKey: node.conceptKey, level });
    ok(res, theoryDTO(row));
  }),
);

curriculumRouter.delete(
  '/theory',
  requireCapability('manage:curriculum'),
  asyncHandler(async (req, res) => {
    const parsed = theoryNoteQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Choose a topic or sub-topic.');
    const node = await theoryNode(parsed.data.level, parsed.data.nodeId);
    if (!node) return fail(res, 404, 'Not found');
    const removed = await prisma.theoryNote.deleteMany({ where: { conceptKey: node.conceptKey } });
    logger.info('Theory note removed', { conceptKey: node.conceptKey, removed: removed.count });
    ok(res, { removed: removed.count });
  }),
);
