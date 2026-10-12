import { Router } from 'express';
import {
  cloneCurriculumYear,
  ensureAcademicYear,
  getActiveAcademicYear,
  offerChapterToFollowers,
  prisma,
  upsertChapter,
  upsertSubject,
  upsertSubTopic,
  upsertUnit,
} from '@cwy/db';
import { gradeLabel, logger } from '@cwy/config';
import {
  THEORY_NOTE_MAX_BYTES,
  createAcademicYearBody,
  createCurriculumLevelBody,
  createCurriculumNodeBody,
  renameCurriculumLevelBody,
  curriculumNodeLevelQuery,
  curriculumTreeQuery,
  describeTheoryNoteErrors,
  renameCurriculumNodeBody,
  theoryNoteQuery,
  theoryNoteSchema,
  theoryNoteUploadBody,
} from '@cwy/config/contracts';
import type {
  AcademicYearDTO,
  CurriculumLevelDTO,
  CurriculumLevelsDTO,
  CurriculumTreeDTO,
  TheoryNoteContent,
  TheoryNoteDTO,
  TheoryNoteLevel,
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

// ── Boards and grades ───────────────────────────────────────────────────────
//
// The two levels above the year-versioned tree. Rows, not enums, so a platform
// operator adds one here instead of a developer adding a migration. A code is
// permanent once anything is filed under it — every curriculum key is built
// from it — so there is a rename for the LABEL and nothing for the code.

const isLevelKind = (kind: string): kind is 'BOARD' | 'GRADE' =>
  kind === 'BOARD' || kind === 'GRADE';

/** Which boards and grades something is filed under — the ones that cannot go. */
async function levelsInUse(): Promise<{ boards: Set<string>; grades: Set<string> }> {
  // Subjects (the syllabus) and student profiles (people) are where a board or
  // grade is first used; every other row that holds one descends from those.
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

/** GET /api/v1/curriculum/levels — every board and grade, in display order. */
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

/** POST /api/v1/curriculum/levels — add a board or a grade. */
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
      return ok(res, { code: row.code, label: row.label, sortOrder: row.sortOrder, inUse: false }, 201);
    }

    // Two grades that read the same in a key would build the same keys, and the
    // whole tree under one would collide with the other's.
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
    // A numbered grade sorts by its number; anything else goes after them.
    const number = Number(gradeLabel(code));
    const row = await prisma.curriculumGrade.create({
      data: { code, label, sortOrder: Number.isFinite(number) ? number : 1000 + grades.length },
    });
    logger.info('Curriculum grade created', { code, by: req.user!.id });
    ok(res, { code: row.code, label: row.label, sortOrder: row.sortOrder, inUse: false }, 201);
  }),
);

/** PATCH /api/v1/curriculum/levels/:kind/:code — rename the label. Never the code. */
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

/**
 * DELETE /api/v1/curriculum/levels/:kind/:code — only one nothing is filed
 * under. The foreign keys are the real guard (ON DELETE RESTRICT on every
 * board/grade column); the check first is so the answer is a sentence rather
 * than a constraint name.
 */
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
      // P2003: a row the check above does not look at still points here.
      if ((err as { code?: string }).code === 'P2003') {
        return fail(res, 409, `${code} is still in use, so it stays.`);
      }
      throw err;
    }
    logger.info('Curriculum level removed', { kind, code, by: req.user!.id });
    ok(res, { removed: true });
  }),
);

// ── Academic years ──────────────────────────────────────────────────────────

/**
 * GET /api/v1/curriculum/years — with how much syllabus each holds and how many
 * schools run it, so the console can say "2027-28 · ready · 0 schools" before
 * anyone is asked to start it. Counts only: which school is on which year is
 * the platform schools list's to show, not a curriculum read's.
 */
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
 * Makes this the year NEW schools start on and the one CWY's own workspace
 * runs. It does NOT move an existing school: each school starts a later year
 * itself, when it is ready (`POST /tenant-admin/academic-year/start`), because
 * that also copies its classes and teachers and clears its rosters — not a
 * thing to do to four hundred schools at once from one button. A year is
 * available to schools as soon as it exists and has a syllabus; activation is
 * not what publishes it.
 *
 * Exactly one year is active, so this clears the previous one in the same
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

    const subjects = await prisma.subject.count({
      where: { academicYearId: year.id, visibility: 'GLOBAL' },
    });
    if (subjects === 0) {
      return fail(res, 409, `${year.label} has no syllabus yet. Copy or add one before making it current.`);
    }

    await prisma.$transaction(async (tx) => {
      await tx.academicYear.updateMany({
        where: { isActive: true, id: { not: year.id } },
        data: { isActive: false },
      });
      await tx.academicYear.update({ where: { id: year.id }, data: { isActive: true } });
      // CWY's own workspace follows the active year (`ownYearIdOf`); its column
      // is kept in step so a read of the row never contradicts what it runs.
      await tx.tenant.updateMany({
        where: { type: { not: 'SCHOOL' } },
        data: { currentAcademicYearId: year.id },
      });
    });

    logger.info('Academic year activated', { label: year.label, by: req.user!.id });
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

    // The finder's Board and Grade columns: every board and grade there is, in
    // display order — including one just created that has nothing under it yet.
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
        // Boards and grades are rows; a code nobody created is refused here
        // with its name, not as a constraint error further down.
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
        // Chapter order is a sequence within the SUBJECT — Scaffold Mode walks
        // the subject in teaching order and would restart at each unit.
        const order = await prisma.topic.count({ where: { subjectId: unit.subjectId } });
        const created = await upsertChapter(prisma, unit, name, { order });
        // Schools follow the curriculum for their board: a new topic is theirs
        // the moment it exists, without every school admin ticking it.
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
      // The unique index on (parent, slug) is what rejects a duplicate, and its
      // message is not one to show a person. Anything else is not a duplicate
      // and must not be reported as one.
      if ((err as { code?: string }).code !== 'P2002') throw err;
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

/**
 * DELETE /api/v1/curriculum/nodes/:nodeId?level= — remove a node and its subtree.
 *
 * Only an EMPTY one. Every level cascades to the one below, and a sub-topic
 * cascades to its questions — so deleting "Algebra" with content under it would
 * take the question bank, every attempt graded against it and every task card
 * built from it, with no error and no undo. That is never what "remove a unit"
 * means. A node with questions, scaffold content, a paper or a teacher assigned
 * to it is refused with what is in the way; the operator moves or retires that
 * first. Schools offering the node lose it with it, which is the point.
 */
curriculumRouter.delete(
  '/nodes/:nodeId',
  requireCapability('manage:curriculum'),
  rateLimit({ windowMs: 60_000, max: 60, label: 'delete-curriculum-node', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = curriculumNodeLevelQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Say which level to remove from.');
    const nodeId = param(req, 'nodeId');
    const { level } = parsed.data;

    // The subtree as a sub-topic filter, so one set of counts serves all four levels.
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

// ── Theory notes ────────────────────────────────────────────────────────────
//
// The JSON a student reads at "Read Theory", one per topic or sub-topic. Read,
// written and removed only by whoever authors the curriculum: a student reaches
// a note through the exam's theory route, where the attempt ladder decides
// WHEN — this console route must not be a way round that.

/** The node at the level the request claims, as the key its note is filed by. */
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

/** GET /api/v1/curriculum/theory?level=&nodeId= — the note on one node, or null. */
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

/**
 * PUT /api/v1/curriculum/theory — upload or replace one node's note.
 *
 * The file is read in the browser and sent as JSON, then checked against
 * `theoryNoteSchema` here. A rejected file answers with the fields that are
 * wrong, in the author's own terms, so it can be fixed without guessing.
 */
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
    // Upserted on the concept key: replacing a note is the same write as the
    // first upload, and a double-click converges on one row.
    const row = await prisma.theoryNote.upsert({
      where: { conceptKey: node.conceptKey },
      create: { conceptKey: node.conceptKey, ...data },
      update: data,
    });
    logger.info('Theory note saved', { conceptKey: node.conceptKey, level });
    ok(res, theoryDTO(row));
  }),
);

/** DELETE /api/v1/curriculum/theory?level=&nodeId= — remove one node's note. */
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
