import type { Prisma, PrismaClient, TenantType } from '@prisma/client';
import type { Board, Grade } from '@cwy/config';
import { academicYearOfTenant, ownYearIdOf } from './curriculum';

type Db = PrismaClient | Prisma.TransactionClient;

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

export class TenantBoardError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'TenantBoardError';
  }
}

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

export interface OfferingScope {
  id: string;
  type: TenantType;
  currentAcademicYearId?: string | null;
}

const followsWholeTree = (tenant: OfferingScope) => tenant.type !== 'SCHOOL';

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
