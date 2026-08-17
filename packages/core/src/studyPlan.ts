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
import { prisma } from '@cwy/db';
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
 * Idempotent: upserts on (studentId, dayKey), so a re-run mid-day — the nightly
 * job, or an on-demand refresh — replaces the plan rather than duplicating it.
 */
export async function generateDailyStudyPlan(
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
    where: { studentId, dueDate: { lte: new Date() }, question: { board, grade } },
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
      where: { studentPaper: { studentId }, question: { board, grade } },
      select: {
        finalBin: true,
        question: {
          select: { subtopic: { select: { topic: { select: { id: true, name: true } } } } },
        },
      },
    });

    const byTopic = new Map<string, { name: string; struggle: number; total: number }>();
    for (const result of results) {
      const topic = result.question.subtopic.topic;
      const agg = byTopic.get(topic.id) ?? { name: topic.name, struggle: 0, total: 0 };
      agg.total += 1;
      if (STRUGGLE_BINS.includes(result.finalBin)) agg.struggle += 1;
      byTopic.set(topic.id, agg);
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
    where: { studentId_dayKey: { studentId, dayKey } },
    create: {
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

/** Nightly batch: every distinct student with at least one TaskCard. */
export async function processDailyStudyPlans(db: PrismaClient = prisma): Promise<number> {
  const distinctStudents = await db.taskCard.findMany({
    select: { studentId: true },
    distinct: ['studentId'],
  });

  let count = 0;
  for (const { studentId } of distinctStudents) {
    // A student's board/grade is fixed at onboarding, and any one of their task
    // cards' questions carries it — cheaper than a separate identity lookup.
    const sample = await db.taskCard.findFirst({
      where: { studentId },
      select: { question: { select: { board: true, grade: true } } },
    });
    if (!sample) continue;
    try {
      await generateDailyStudyPlan(studentId, sample.question.board, sample.question.grade, db);
      count += 1;
    } catch (err) {
      logger.error('Daily study plan generation failed', {
        studentId,
        err: (err as Error).message,
      });
    }
  }

  logger.info('Daily study plans generated', { count });
  return count;
}
