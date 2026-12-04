import type { Board, Grade, PrismaClient, Prisma, DailyStudyPlan } from '@cwy/db';
import { academicYearOfTenant, prisma, topicsOfYearByConcept } from '@cwy/db';
import { istDayKey, logger, type BinColor } from '@cwy/config';

const MAX_ITEMS = 10;
const STRUGGLE_BINS: BinColor[] = ['ORANGE', 'PINK'];
const MIN_ATTEMPTS_FOR_WEAK_TOPIC = 2;
const STRUGGLE_RATIO_THRESHOLD = 0.3;
const DEFAULT_WEAK_TOPIC_SECONDS = 300;

export interface StudyPlanItem {
  type: 'due_review' | 'weak_topic';
  questionId?: string;
  topicId?: string;
  label: string;
  estSeconds: number;
}

export async function generateDailyStudyPlan(
  tenantId: string,
  studentId: string,
  board: Board,
  grade: Grade,
  db: PrismaClient = prisma,
): Promise<DailyStudyPlan> {
  const dayKey = istDayKey();
  const items: StudyPlanItem[] = [];

  const dueCards = await db.taskCard.findMany({
    where: { tenantId, studentId, dueDate: { lte: new Date() }, question: { board, grade } },
    orderBy: { dueDate: 'asc' },
    take: MAX_ITEMS,
    select: {
      questionId: true,
      question: {
        select: {
          allocatedSeconds: true,
          subtopic: { select: { name: true, topic: { select: { name: true } } } },
        },
      },
    },
  });
  for (const card of dueCards) {
    items.push({
      type: 'due_review',
      questionId: card.questionId,
      label: `Review: ${card.question.subtopic.topic.name} — ${card.question.subtopic.name}`,
      estSeconds: card.question.allocatedSeconds,
    });
  }

  if (items.length < MAX_ITEMS) {
    const results = await db.questionResult.findMany({
      where: { studentPaper: { tenantId, studentId }, question: { board, grade } },
      select: {
        finalBin: true,
        question: {
          select: {
            subtopic: {
              select: { topic: { select: { id: true, name: true, conceptKey: true } } },
            },
          },
        },
      },
    });

    const byConcept = new Map<
      string,
      { id: string; name: string; struggle: number; total: number }
    >();
    for (const result of results) {
      const topic = result.question.subtopic.topic;
      const agg = byConcept.get(topic.conceptKey) ?? {
        id: topic.id,
        name: topic.name,
        struggle: 0,
        total: 0,
      };
      agg.total += 1;
      if (STRUGGLE_BINS.includes(result.finalBin)) agg.struggle += 1;
      byConcept.set(topic.conceptKey, agg);
    }
    const ownYear =
      byConcept.size > 0
        ? await topicsOfYearByConcept(
            db,
            (await academicYearOfTenant(db, tenantId)).id,
            byConcept.keys(),
          )
        : new Map<string, { id: string; name: string }>();
    const byTopic = new Map<string, { name: string; struggle: number; total: number }>();
    for (const [conceptKey, { id, name, struggle, total }] of byConcept) {
      const own = ownYear.get(conceptKey);
      byTopic.set(own?.id ?? id, { name: own?.name ?? name, struggle, total });
    }

    const weakest = [...byTopic.entries()]
      .filter(
        ([, a]) =>
          a.total >= MIN_ATTEMPTS_FOR_WEAK_TOPIC && a.struggle / a.total > STRUGGLE_RATIO_THRESHOLD,
      )
      .sort((a, b) => b[1].struggle / b[1].total - a[1].struggle / a[1].total)
      .slice(0, MAX_ITEMS - items.length);

    for (const [topicId, agg] of weakest) {
      items.push({
        type: 'weak_topic',
        topicId,
        label: `Practice: ${agg.name} (struggling on ${Math.round(
          (agg.struggle / agg.total) * 100,
        )}% of attempts)`,
        estSeconds: DEFAULT_WEAK_TOPIC_SECONDS,
      });
    }
  }

  const estTotalSeconds = items.reduce((total, item) => total + item.estSeconds, 0);
  const focusTopics = [...new Set(items.slice(0, 3).map((item) => item.label))];

  return db.dailyStudyPlan.upsert({
    where: { tenantId_studentId_dayKey: { tenantId, studentId, dayKey } },
    create: {
      tenantId,
      studentId,
      board,
      grade,
      dayKey,
      items: items as unknown as Prisma.InputJsonValue[],
      focusTopics,
      estTotalSeconds,
    },
    update: {
      board,
      grade,
      items: items as unknown as Prisma.InputJsonValue[],
      focusTopics,
      estTotalSeconds,
      generatedAt: new Date(),
    },
  });
}

export async function processDailyStudyPlans(db: PrismaClient = prisma): Promise<number> {
  const pairs = await db.taskCard.findMany({
    select: { tenantId: true, studentId: true },
    distinct: ['tenantId', 'studentId'],
  });

  let count = 0;
  for (const { tenantId, studentId } of pairs) {
    const membership = await db.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId: studentId } },
      select: { status: true, studentProfile: { select: { board: true, grade: true } } },
    });
    const profile = membership?.studentProfile;
    if (!profile || membership.status !== 'ACTIVE') continue;

    try {
      await generateDailyStudyPlan(tenantId, studentId, profile.board, profile.grade, db);
      count += 1;
    } catch (err) {
      logger.error('Daily study plan generation failed', {
        tenantId,
        studentId,
        err: (err as Error).message,
      });
    }
  }

  logger.info('Daily study plans generated', { count });
  return count;
}
