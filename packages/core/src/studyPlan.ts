/**
 * Daily personalized study plan — one row per (student, IST day).
 *
 * Generated nightly for every student who has at least one TaskCard (i.e. has
 * sat a paper). Ranks today's due spaced-repetition reviews first, then fills
 * any remaining slots with the student's weakest topics — a struggle rate over
 * 30% across at least two attempts, the same GREEN/PURPLE-vs-rest mastery split
 * `computeAnalyticsSummary` uses, kept lightweight here rather than re-deriving
 * the full breakdown.
 *
 * Surfaces on the Dashboard's "Today's set" card, replacing what was originally
 * a placeholder `Math.max(dueCount, 8)` heuristic.
 *
 * Moved out of the old `src/jobs/studyPlan.ts` so both the worker (nightly cron)
 * and the API (on-demand refresh when the dashboard finds no plan for today) call
 * exactly the same generator. The BullMQ wiring stays in `apps/worker`.
 */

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

/**
 * Generate (or regenerate) today's plan for one student.
 *
 * Idempotent: upserts on (tenantId, studentId, dayKey), so a re-run mid-day —
 * the nightly job, or an on-demand refresh — replaces the plan rather than
 * duplicating it. The tenant belongs in that key because a student active in two
 * workspaces has a plan in each, and they are not the same plan.
 */
export async function generateDailyStudyPlan(
  tenantId: string,
  studentId: string,
  board: Board,
  grade: Grade,
  db: PrismaClient = prisma,
): Promise<DailyStudyPlan> {
  const dayKey = istDayKey();
  const items: StudyPlanItem[] = [];

  // 1. Due-today spaced-repetition reviews. Highest priority because the
  //    scheduling is already earned (the SM-2 due date), not a fresh guess.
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

  // 2. Fill remaining slots with the weakest topics. Exam attempts only — the
  //    same population the analytics "struggle" signal draws from, so practice
  //    results never leak into the exam-mastery picture.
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

    // By concept: last year's copy of a chapter and this year's are one topic
    // to the student. The item names the workspace's own year's topic, which is
    // the id its pickers know; a concept that year lacks keeps its own.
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
          a.total >= MIN_ATTEMPTS_FOR_WEAK_TOPIC &&
          a.struggle / a.total > STRUGGLE_RATIO_THRESHOLD,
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
      // Board and grade are re-stamped, not just set on create. The key is
      // (studentId, dayKey) — scope is not part of it — so a student who changed
      // board or grade today already has a row on this key carrying the scope
      // they left, and an update that skipped these would leave the plan
      // labelled with a syllabus its items no longer come from.
      board,
      grade,
      items: items as unknown as Prisma.InputJsonValue[],
      focusTopics,
      estTotalSeconds,
      generatedAt: new Date(),
    },
  });
}

/**
 * Nightly batch: every distinct (workspace, student) with at least one TaskCard.
 *
 * The pair — not the student — is the unit of work. A student enrolled at a
 * school and also using CWY personally has two card decks and needs two plans;
 * iterating students alone would generate one plan from whichever tenant's
 * cards happened to be sampled and leave the other workspace with none.
 */
export async function processDailyStudyPlans(db: PrismaClient = prisma): Promise<number> {
  const pairs = await db.taskCard.findMany({
    select: { tenantId: true, studentId: true },
    distinct: ['tenantId', 'studentId'],
  });

  let count = 0;
  for (const { tenantId, studentId } of pairs) {
    // The student's board/grade within THIS workspace. Read from the membership
    // profile rather than sampled from a card's question: a card can outlive a
    // promotion, so the question's cohort is the one the card was created in,
    // not the one the student is in tonight.
    const membership = await db.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId: studentId } },
      select: { status: true, studentProfile: { select: { board: true, grade: true } } },
    });
    const profile = membership?.studentProfile;
    // A suspended or departed student keeps their history but stops receiving
    // nightly work.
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
