import { Router } from 'express';
import {
  cloneCurriculumYear,
  ensureAcademicYear,
  getActiveAcademicYear,
  prisma,
  syncCurriculum,
  upsertChapter,
  upsertSubTopic,
  upsertUnit,
} from '@cwy/db';
import { BOARDS, GRADES, logger } from '@cwy/config';
import {
  createAcademicYearBody,
  createCurriculumNodeBody,
  curriculumTreeQuery,
  renameCurriculumNodeBody,
} from '@cwy/config/contracts';
import { requireAuth, requireCapability } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

/**
 * The CWY-maintained curriculum tree — `/api/v1/curriculum`.
 *
 * READS are open to any signed-in caller. The tree is a syllabus: chapter names
 * printed in every textbook, carrying no student data and no answer key. Gating
 * it would mean a school admin choosing what they teach, a teacher choosing what
 * they are assigned, and a student's practice picker each needing their own
 * copy of the same list.
 *
 * WRITES require `manage:curriculum`, which only a platform operator holds. A
 * school does not author curriculum — it selects from this tree, which is a
 * different verb, a different capability, and lives in the tenant-admin router.
 * When schools eventually author their own units, they will arrive here as
 * TENANT-visibility nodes rather than as a second tree.
 */
export const curriculumRouter: Router = Router();

curriculumRouter.use(requireAuth);

// ── Academic years ──────────────────────────────────────────────────────────

/** GET /api/v1/curriculum/years */
curriculumRouter.get(
  '/years',
  asyncHandler(async (_req, res) => {
    const years = await prisma.academicYear.findMany({
      orderBy: { slug: 'desc' },
      select: { id: true, label: true, slug: true, isActive: true },
    });
    ok(res, years);
  }),
);

/**
 * POST /api/v1/curriculum/years — open next year, optionally by cloning this one.
 *
 * Cloning is the normal path. It copies the tree with fresh `key`s and unchanged
 * `conceptKey`s, so every question already written for a chapter is carried into
 * the new year by the tag it already has — a chapter that is genuinely new
 * starts empty, which is the only case that should.
 */
curriculumRouter.post(
  '/years',
  requireCapability('manage:curriculum'),
  rateLimit({ windowMs: 60 * 60_000, max: 10, label: 'create-academic-year', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = createAcademicYearBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid academic year.');
    }

    const year = await ensureAcademicYear(prisma, parsed.data.label);
    let cloned = null;
    if (parsed.data.cloneFromYearId) {
      const source = await prisma.academicYear.findUnique({
        where: { id: parsed.data.cloneFromYearId },
        select: { id: true },
      });
      if (!source) return fail(res, 404, 'Not found');
      if (source.id === year.id) return fail(res, 400, 'Choose a different year to copy from.');
      cloned = await cloneCurriculumYear(prisma, source.id, year.id);
    }

    logger.info('Academic year created', { label: year.label, cloned: Boolean(cloned) });
    ok(res, { ...year, cloned }, 201);
  }),
);

/**
 * POST /api/v1/curriculum/years/:yearId/activate
 *
 * Exactly one year is current, so this clears the previous one in the same
 * transaction — a partial unique index rejects two, and doing it in two
 * statements would leave a window where a classroom create finds none.
 */
curriculumRouter.post(
  '/years/:yearId/activate',
  requireCapability('manage:curriculum'),
  asyncHandler(async (req, res) => {
    const yearId = param(req, 'yearId');
    const year = await prisma.academicYear.findUnique({
      where: { id: yearId },
      select: { id: true, label: true },
    });
    if (!year) return fail(res, 404, 'Not found');

    await prisma.$transaction([
      prisma.academicYear.updateMany({
        where: { isActive: true, id: { not: year.id } },
        data: { isActive: false },
      }),
      prisma.academicYear.update({ where: { id: year.id }, data: { isActive: true } }),
    ]);

    logger.info('Academic year activated', { label: year.label });
    ok(res, { id: year.id, label: year.label, isActive: true });
  }),
);

// ── The tree ────────────────────────────────────────────────────────────────

/**
 * GET /api/v1/curriculum/tree?board=&grade=&academicYearId=
 *
 * The Finder's columns in one response. Board and grade come back as the enum
 * values because they ARE the MVP scope boundary — the database column type
 * forbids anything else, so offering them as an editable list would promise
 * something the schema refuses.
 *
 * Subjects come back only once a board and grade are chosen: without them the
 * answer is every subject of every cohort, which is not a column anyone reads.
 */
curriculumRouter.get(
  '/tree',
  asyncHandler(async (req, res) => {
    const parsed = curriculumTreeQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid curriculum filter.');
    const { board, grade } = parsed.data;

    const year = parsed.data.academicYearId
      ? await prisma.academicYear.findUnique({
          where: { id: parsed.data.academicYearId },
          select: { id: true, label: true, slug: true, isActive: true },
        })
      : await getActiveAcademicYear(prisma).then((y) => ({ ...y, isActive: true }));
    if (!year) return fail(res, 404, 'Not found');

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
      boards: BOARDS,
      grades: GRADES,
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
    });
  }),
);

/** GET /api/v1/curriculum/chapters/:chapterId/subtopics */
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

// ── Authoring ───────────────────────────────────────────────────────────────

/**
 * POST /api/v1/curriculum/nodes — add a subject, unit, chapter or subtopic.
 *
 * `parentId` is loaded AT THE LEVEL the request claims, so a chapter cannot be
 * hung off a subject by passing the wrong id: the lookup simply does not find
 * it. The node's keys are derived from the parent it actually resolved to, never
 * from anything in the body.
 */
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
        const count = await prisma.subject.count({
          where: { academicYearId: year.id, board, grade },
        });
        // Routed through the same tree writer the seed uses, so a subject an
        // operator adds is indistinguishable from a seeded one.
        await syncCurriculum(prisma, year, {
          board,
          grade,
          subjects: [{ name, units: [] }],
        });
        const created = await prisma.subject.findFirstOrThrow({
          where: { academicYearId: year.id, board, grade, name },
          select: { id: true, name: true, slug: true, key: true, conceptKey: true },
        });
        logger.info('Curriculum subject created', { key: created.key, existingCount: count });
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
        // Chapter order is a sequence within the SUBJECT — Scaffold Mode walks
        // the subject in teaching order and would restart at each unit.
        const order = await prisma.topic.count({ where: { subjectId: unit.subjectId } });
        const created = await upsertChapter(prisma, unit, name, { order });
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
      // The unique index on (parent, slug) is what rejects a duplicate, and its
      // message is not one to show a person.
      logger.warn('Curriculum node create rejected', { level, name, err: String(err) });
      return fail(res, 409, 'Something with that name already exists here.');
    }
  }),
);

/**
 * PATCH /api/v1/curriculum/nodes/:nodeId — rename.
 *
 * The display name only. A slug is a path segment baked into every descendant's
 * key and into the `conceptKey` of every question beneath it, so changing one
 * would detach that content with no error anywhere — the same reason
 * `Tenant.slug` is immutable.
 */
curriculumRouter.patch(
  '/nodes/:nodeId',
  requireCapability('manage:curriculum'),
  asyncHandler(async (req, res) => {
    const parsed = renameCurriculumNodeBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Enter a name.');
    const nodeId = param(req, 'nodeId');
    const { level, name } = parsed.data;

    // A switch rather than a table of delegates: the four are different types,
    // and a union of them is not callable.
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
      // Prisma throws when the id does not exist at that level — which is also
      // the answer when a caller names a chapter id as a unit.
      fail(res, 404, 'Not found');
    }
  }),
);
