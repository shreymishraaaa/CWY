/**
 * What a school runs — written here, and only here.
 *
 * A school FOLLOWS CWY's curriculum for the boards it was set up with. That
 * rule has two moments, and each is one function below, so it cannot be
 * stated two slightly different ways:
 *
 *   1. at onboarding, a school gets every grade CWY teaches under its boards
 *      (`offerFullCurriculum`);
 *   2. when CWY adds a topic later, every school that runs that board·grade
 *      gets it too — and when that topic is the FIRST of a grade CWY did not
 *      teach before, every school on the board gets the grade with it, as
 *      onboarding would have given it (`offerChapterToFollowers`).
 *
 * There is no third moment for a new academic year: no console can open one or
 * move a school onto it, so a school's selection stays in the year it has.
 *
 * A school admin can still untick a topic they do not teach. Following means
 * new syllabus arrives on its own; it does not mean a choice the school made is
 * overwritten.
 *
 * Offerings are per (tenant, academic year). Subjects and units are derived
 * from the chapters beneath them. Sub-topics follow their chapter, minus the
 * ones a school has explicitly skipped (`TenantSubTopicExclusion`) — an
 * exclusion, so a sub-topic CWY adds later reaches every school with no fourth
 * moment here.
 *
 * What a school's students and teachers may SEE is the `offered*Where` family
 * at the bottom of this file. Every read that lists curriculum to a school user
 * goes through them, so "offered" has one definition.
 */
import type { Prisma, PrismaClient, TenantType } from '@prisma/client';
import type { Board, Grade } from '@cwy/config';
import { academicYearOfTenant, ownYearIdOf } from './curriculum';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Give a school the whole curriculum for its boards, in one academic year:
 * every grade CWY teaches under each board THIS year, read off the syllabus
 * rather than a fixed list — so a grade a platform operator adds, once it has
 * subjects, reaches the next school on that board without a code change.
 *
 * Idempotent: grade rows upsert on their unique key and chapter rows skip
 * duplicates, so a retry or a second call converges.
 */
export async function offerFullCurriculum(
  db: Db,
  tenantId: string,
  academicYearId: string,
  boards: Board[],
): Promise<{ cohorts: number; chapters: number }> {
  const taught = await db.subject.findMany({
    where: { academicYearId, board: { in: boards }, visibility: 'GLOBAL' },
    select: { board: true, grade: true },
    distinct: ['board', 'grade'],
  });
  const cohorts: { board: Board; grade: Grade }[] = taught.map((s) => ({
    board: s.board,
    grade: s.grade,
  }));
  if (cohorts.length === 0) return { cohorts: 0, chapters: 0 };

  await db.tenantGradeOffering.createMany({
    data: cohorts.map((c) => ({ tenantId, academicYearId, board: c.board, grade: c.grade })),
    skipDuplicates: true,
  });

  const chapters = await db.topic.findMany({
    where: { subject: { academicYearId, OR: cohorts } },
    select: { id: true },
  });
  const created = await db.tenantChapterOffering.createMany({
    data: chapters.map((chapter) => ({ tenantId, topicId: chapter.id })),
    skipDuplicates: true,
  });
  return { cohorts: cohorts.length, chapters: created.count };
}

/** A board change a caller can show as-is. */
export class TenantBoardError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'TenantBoardError';
  }
}

/**
 * Set the boards a school teaches (`TenantBoard`), and what follows from it.
 *
 * Boards are CWY's to set — at creation, and later only by a platform operator
 * — never the school's: a principal chooses WHAT they teach under their boards,
 * never which boards. So this is the one writer of that table, and it carries
 * the two consequences with it:
 *
 *   - a newly added board brings its whole curriculum for the school's year, the
 *     same as onboarding (`offerFullCurriculum`), so the school can make a
 *     class under it at once;
 *   - a dropped board takes its active-year selection with it, and is refused
 *     while any live classroom still runs it — those classes hold students and
 *     results, and orphaning them is not a side effect of a settings change.
 *
 * Earlier years are left alone: they are the record of what the school taught.
 * Idempotent: setting the same list twice changes nothing. Pass a transaction
 * client to make it atomic with whatever else the caller writes.
 */
export async function setTenantBoards(
  db: Db,
  tenantId: string,
  boards: Board[],
): Promise<{ added: Board[]; removed: Board[] }> {
  const wanted = [...new Set(boards)];
  if (wanted.length === 0) throw new TenantBoardError('A school teaches at least one board.');

  const known = await db.curriculumBoard.findMany({
    where: { code: { in: wanted } },
    select: { code: true },
  });
  const unknown = wanted.filter((board) => !known.some((row) => row.code === board));
  if (unknown.length > 0) throw new TenantBoardError(`Unknown board: ${unknown.join(', ')}.`);

  const current = (
    await db.tenantBoard.findMany({ where: { tenantId }, select: { board: true } })
  ).map((row) => row.board);
  const added = wanted.filter((board) => !current.includes(board));
  const removed = current.filter((board) => !wanted.includes(board));

  if (removed.length > 0) {
    const inUse = await db.classroom.findMany({
      where: { tenantId, archivedAt: null, board: { in: removed } },
      select: { board: true },
      distinct: ['board'],
    });
    if (inUse.length > 0) {
      throw new TenantBoardError(
        `This school still has ${inUse.map((row) => row.board).join(', ')} classes. Archive them before removing the board.`,
        409,
      );
    }
  }

  // The school's OWN year — the one it was created in, or the one it moved to
  // before year changes were taken out — never the platform's active year.
  const year = await academicYearOfTenant(db, tenantId);

  if (removed.length > 0) {
    await db.tenantBoard.deleteMany({ where: { tenantId, board: { in: removed } } });
    await db.tenantGradeOffering.deleteMany({
      where: { tenantId, academicYearId: year.id, board: { in: removed } },
    });
    await db.tenantChapterOffering.deleteMany({
      where: { tenantId, topic: { subject: { academicYearId: year.id, board: { in: removed } } } },
    });
    await db.tenantSubTopicExclusion.deleteMany({
      where: {
        tenantId,
        subtopic: { topic: { subject: { academicYearId: year.id, board: { in: removed } } } },
      },
    });
  }

  if (added.length > 0) {
    await db.tenantBoard.createMany({
      data: added.map((board) => ({ tenantId, board })),
      skipDuplicates: true,
    });
    await offerFullCurriculum(db, tenantId, year.id, added);
  }

  return { added, removed };
}

/**
 * A topic CWY just added reaches every school running its board·grade that year.
 * Returns how many schools received it.
 *
 * The first topic of a grade CWY did not teach before — Grade 6 the day its
 * syllabus starts — reaches every workspace on the board in that year, with the
 * grade itself. No school can have chosen against a grade that had no syllabus,
 * and a school onboarded later would have been given it, so one onboarded
 * earlier is given it now. Only the first topic: once a grade has syllabus, a
 * school without it has unticked it, and that choice stands.
 */
export async function offerChapterToFollowers(db: Db, topicId: string): Promise<number> {
  const topic = await db.topic.findUnique({
    where: { id: topicId },
    select: { subject: { select: { academicYearId: true, board: true, grade: true } } },
  });
  if (!topic) return 0;
  const { academicYearId, board, grade } = topic.subject;

  const gradeTopics = await db.topic.count({
    where: { visibility: 'GLOBAL', subject: { academicYearId, board, grade } },
  });
  if (gradeTopics === 1) {
    const year = await db.academicYear.findUnique({
      where: { id: academicYearId },
      select: { isActive: true },
    });
    // A workspace's year is its own (`ownYearIdOf`), or the active one.
    const inThisYear: Prisma.TenantWhereInput[] = [
      { type: 'SCHOOL', currentAcademicYearId: academicYearId },
      ...(year?.isActive
        ? [{ type: 'FIRST_PARTY' as const }, { currentAcademicYearId: null }]
        : []),
    ];
    const onBoard = await db.tenant.findMany({
      where: { boards: { some: { board } }, OR: inThisYear },
      select: { id: true },
    });
    if (onBoard.length > 0) {
      await db.tenantGradeOffering.createMany({
        data: onBoard.map((t) => ({ tenantId: t.id, academicYearId, board, grade })),
        skipDuplicates: true,
      });
    }
  }

  const followers = await db.tenantGradeOffering.findMany({
    where: { academicYearId, board, grade },
    select: { tenantId: true },
  });
  if (followers.length === 0) return 0;

  const created = await db.tenantChapterOffering.createMany({
    data: followers.map((f) => ({ tenantId: f.tenantId, topicId })),
    skipDuplicates: true,
  });
  return created.count;
}

/**
 * Which curriculum a workspace's people see.
 *
 * A SCHOOL sees what it selected: the chapters it offers and, of those
 * chapters' sub-topics, every one it has not skipped. The FIRST-PARTY workspace sees the whole
 * tree — it is CWY's own product, it has no selection screen, and the platform
 * console that would be one is where the tree is authored.
 *
 * Both see ONE academic year: the workspace's own (`ownYearIdOf`), or the
 * global active year. Without that a school that has rolled over — offerings
 * in two years — and CWY's own workspace the moment a second year is opened
 * would list every subject and topic twice. The year is read off the resolved
 * tenant rather than fetched, so these stay plain `where` fragments; a null
 * year id is expressed as a relation filter on the active flag, which is the
 * same fallback `academicYearOfTenant` takes.
 *
 * Returned as Prisma `where` fragments, to be AND-ed into a read that already
 * scopes by board and grade. Never a reason to drop that scope. The topic and
 * subject fragments wrap their conditions in `AND`, because callers SPREAD
 * them next to their own `subject: { board, grade }` — a bare `subject` key
 * here would silently replace the caller's cohort filter.
 */
export interface OfferingScope {
  id: string;
  type: TenantType;
  /** `Tenant.currentAcademicYearId`; absent or null means the global active year. */
  currentAcademicYearId?: string | null;
}

const followsWholeTree = (tenant: OfferingScope) => tenant.type !== 'SCHOOL';

/**
 * The workspace's year, as a condition on a Subject. Exported for the few reads
 * that want the year WITHOUT the school's selection — a paper shared across
 * workspaces (the diagnostic), or a student's record (analytics, bands).
 */
export function subjectInYear(tenant: OfferingScope): Prisma.SubjectWhereInput {
  const yearId = ownYearIdOf(tenant);
  return yearId ? { academicYearId: yearId } : { academicYear: { isActive: true } };
}

export function offeredTopicWhere(tenant: OfferingScope): Prisma.TopicWhereInput {
  const inYear: Prisma.TopicWhereInput = { subject: subjectInYear(tenant) };
  if (followsWholeTree(tenant)) return { AND: [inYear] };
  return { AND: [inYear, { offerings: { some: { tenantId: tenant.id } } }] };
}

export function offeredSubTopicWhere(tenant: OfferingScope): Prisma.SubTopicWhereInput {
  if (followsWholeTree(tenant)) return { topic: offeredTopicWhere(tenant) };
  return {
    topic: offeredTopicWhere(tenant),
    exclusions: { none: { tenantId: tenant.id } },
  };
}

export function offeredSubjectWhere(tenant: OfferingScope): Prisma.SubjectWhereInput {
  const inYear = subjectInYear(tenant);
  if (followsWholeTree(tenant)) return { AND: [inYear] };
  return { AND: [inYear, { topics: { some: offeredTopicWhere(tenant) } }] };
}
