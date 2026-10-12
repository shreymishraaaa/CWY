/**
 * What a school runs — written here, and only here.
 *
 * A school FOLLOWS CWY's curriculum for the boards it was set up with. That
 * rule has three moments, and each is one function below, so it cannot be
 * stated three slightly different ways:
 *
 *   1. at onboarding, a school gets its boards' whole Grade 10 and Grade 12
 *      curriculum (`offerFullCurriculum`);
 *   2. when CWY adds a topic later, every school that runs that board·grade
 *      gets it too (`offerChapterToFollowers`);
 *   3. when a school starts a new academic year — its own decision, made
 *      when it is ready, not when CWY publishes the syllabus — its selection
 *      carries across (`carryOfferingsForward`, called per school by
 *      `startAcademicYear` in `@cwy/core`).
 *
 * A school admin can still untick a topic they do not teach. Following means
 * new syllabus arrives on its own; it does not mean a choice the school made is
 * overwritten. That is why (3) maps the old year's ticks across by
 * `conceptKey` rather than re-offering everything.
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

/**
 * Carry schools' selections from one academic year to the next — every
 * school's, or only `tenantIds`' (a school starting its new year passes its
 * own id; nothing else calls this any more).
 *
 * A chapter is offered in the new year when the school offered the chapter with
 * the same `conceptKey` last year, OR when that `conceptKey` did not exist last
 * year at all — a genuinely new topic, which a following school receives. A
 * topic the school had unticked stays unticked.
 *
 * Only for schools with nothing in the new year yet: a school whose admin has
 * already chosen for the new year has said what it runs, and that stands.
 */
export async function carryOfferingsForward(
  db: Db,
  fromYearId: string,
  toYearId: string,
  options: { tenantIds?: string[] } = {},
): Promise<{ schools: number }> {
  if (fromYearId === toYearId) return { schools: 0 };
  const only = options.tenantIds ? { tenantId: { in: options.tenantIds } } : {};

  const [oldGrades, alreadyChosen, oldChapters, newChapters, oldOffered] = await Promise.all([
    db.tenantGradeOffering.findMany({
      where: { academicYearId: fromYearId, ...only },
      select: { tenantId: true, board: true, grade: true },
    }),
    db.tenantGradeOffering.findMany({
      where: { academicYearId: toYearId, ...only },
      select: { tenantId: true },
      distinct: ['tenantId'],
    }),
    db.topic.findMany({
      where: { subject: { academicYearId: fromYearId } },
      select: { conceptKey: true },
    }),
    db.topic.findMany({
      where: { subject: { academicYearId: toYearId } },
      select: { id: true, conceptKey: true, subject: { select: { board: true, grade: true } } },
    }),
    db.tenantChapterOffering.findMany({
      where: { ...only, topic: { subject: { academicYearId: fromYearId } } },
      select: { tenantId: true, topic: { select: { conceptKey: true } } },
    }),
  ]);

  const skip = new Set(alreadyChosen.map((row) => row.tenantId));
  const existedLastYear = new Set(oldChapters.map((c) => c.conceptKey));
  const offeredBy = new Map<string, Set<string>>();
  for (const row of oldOffered) {
    const set = offeredBy.get(row.tenantId) ?? new Set<string>();
    set.add(row.topic.conceptKey);
    offeredBy.set(row.tenantId, set);
  }

  const cohortsBy = new Map<string, Set<string>>();
  for (const row of oldGrades) {
    if (skip.has(row.tenantId)) continue;
    const set = cohortsBy.get(row.tenantId) ?? new Set<string>();
    set.add(`${row.board}:${row.grade}`);
    cohortsBy.set(row.tenantId, set);
  }

  // A sub-topic a school skipped last year stays skipped, matched by concept.
  const [oldExcluded, newSubtopics] = await Promise.all([
    db.tenantSubTopicExclusion.findMany({
      where: {
        tenantId: { in: [...cohortsBy.keys()] },
        subtopic: { topic: { subject: { academicYearId: fromYearId } } },
      },
      select: { tenantId: true, subtopic: { select: { conceptKey: true } } },
    }),
    db.subTopic.findMany({
      where: { topic: { subject: { academicYearId: toYearId } } },
      select: { id: true, conceptKey: true },
    }),
  ]);
  const subtopicByConcept = new Map(newSubtopics.map((row) => [row.conceptKey, row.id]));
  const excludedNow = oldExcluded.flatMap((row) => {
    const subtopicId = subtopicByConcept.get(row.subtopic.conceptKey);
    return subtopicId ? [{ tenantId: row.tenantId, subtopicId }] : [];
  });
  if (excludedNow.length > 0) {
    await db.tenantSubTopicExclusion.createMany({ data: excludedNow, skipDuplicates: true });
  }

  for (const [tenantId, cohorts] of cohortsBy) {
    await db.tenantGradeOffering.createMany({
      data: [...cohorts].map((key) => {
        const [board, grade] = key.split(':') as [Board, Grade];
        return { tenantId, academicYearId: toYearId, board, grade };
      }),
      skipDuplicates: true,
    });
    const offered = offeredBy.get(tenantId) ?? new Set<string>();
    const chapters = newChapters.filter(
      (c) =>
        cohorts.has(`${c.subject.board}:${c.subject.grade}`) &&
        (offered.has(c.conceptKey) || !existedLastYear.has(c.conceptKey)),
    );
    await db.tenantChapterOffering.createMany({
      data: chapters.map((c) => ({ tenantId, topicId: c.id })),
      skipDuplicates: true,
    });
  }
  return { schools: cohortsBy.size };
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
