/**
 * What a school runs — written here, and only here.
 *
 * A school FOLLOWS CWY's curriculum for the boards it was set up with. That
 * rule has two moments, and each is one function below, so it cannot be
 * stated two slightly different ways:
 *
 *   1. at onboarding, a school gets its boards' whole Grade 10 and Grade 12
 *      curriculum (`offerFullCurriculum`);
 *   2. when CWY adds a topic later, every school that runs that board·grade
 *      gets it too (`offerChapterToFollowers`).
 *
 * A school admin can still untick a topic they do not teach. Following means
 * new syllabus arrives on its own; it does not mean a choice the school made is
 * overwritten.
 *
 * Offerings are per (tenant, academic year). Subjects and units are derived
 * from the chapters beneath them.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Board, Grade } from '@cwy/config';
import { academicYearOfTenant } from './curriculum';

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

  // The school's OWN year: a school still running last year adds the board to
  // last year, and its rollover carries it forward like everything else.
  const year = await academicYearOfTenant(db, tenantId);

  if (removed.length > 0) {
    await db.tenantBoard.deleteMany({ where: { tenantId, board: { in: removed } } });
    await db.tenantGradeOffering.deleteMany({
      where: { tenantId, academicYearId: year.id, board: { in: removed } },
    });
    await db.tenantChapterOffering.deleteMany({
      where: { tenantId, topic: { subject: { academicYearId: year.id, board: { in: removed } } } },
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
 */
export async function offerChapterToFollowers(db: Db, topicId: string): Promise<number> {
  const topic = await db.topic.findUnique({
    where: { id: topicId },
    select: { subject: { select: { academicYearId: true, board: true, grade: true } } },
  });
  if (!topic) return 0;
  const { academicYearId, board, grade } = topic.subject;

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
