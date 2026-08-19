/**
 * Demo data for the CBSE · Grade 10 showcase student — paints the dashboard as
 * it looks after ~12 exams: populated mastery sacks, a healthy streak, a daily
 * set, and a rising confidence timeline.
 *
 * Idempotent and isolated: only touches this student's own GardenState,
 * TaskCards and StudentPapers (plus their cascaded results). It DELETES that
 * student's existing sessions before repainting, which is why it takes the
 * target explicitly and refuses to run in production — there is no fixture
 * account to default to, and defaulting to one would make the destructive step
 * silent.
 *
 *   pnpm --filter @cwy/db seed:demo -- someone@example.com
 *
 * The account must already exist and hold an ACTIVE first-party membership as a
 * CBSE Grade-10 student; sign it up through the product first.
 */
import { BinColor, prisma } from '../src/index';
import { FIRST_PARTY_TENANT_SLUG, isProduction } from '@cwy/config';

const USAGE = 'usage: pnpm --filter @cwy/db seed:demo -- <student-email>';
const BOARD = 'CBSE' as const;
const GRADE = 'TEN' as const;
/** Existing CBSE-10 paper the demo sessions are anchored to. */
const PAPER_ID = 'paper_cbse10_mock1';
const N_PAPERS = 12;
const DAY = 864e5;
const IST = 5.5 * 3600 * 1000;
const istDayKey = (ms: number): string => new Date(ms + IST).toISOString().slice(0, 10);

/** Target sack distribution — looks like real, mostly-mastered progress. */
const BIN_TARGET: Record<BinColor, number> = {
  GREEN: 21,
  PURPLE: 11,
  BLUE: 12,
  ORANGE: 9,
  PINK: 5,
};
/** These show as "due today". */
const DUE_BINS: BinColor[] = [BinColor.PINK, BinColor.ORANGE];

const MARK_FRAC: Record<BinColor, number> = {
  GREEN: 1,
  PURPLE: 0.9,
  BLUE: 0.6,
  ORANGE: 0.3,
  PINK: 0,
};
const ATTEMPTS: Record<BinColor, number> = { GREEN: 1, PURPLE: 1, BLUE: 2, ORANGE: 2, PINK: 3 };

function binFromScore(s: number): BinColor {
  if (s >= 0.85) return BinColor.GREEN;
  if (s >= 0.68) return BinColor.PURPLE;
  if (s >= 0.5) return BinColor.BLUE;
  if (s >= 0.32) return BinColor.ORANGE;
  return BinColor.PINK;
}

async function main(): Promise<void> {
  const now = Date.now();

  if (isProduction) {
    throw new Error("seed:demo deletes and rewrites a student's sessions; not in production.");
  }

  const studentEmail = process.argv[2];
  if (!studentEmail) throw new Error(`No student email given.\n${USAGE}`);

  const student = await prisma.user.findUnique({
    where: { email: studentEmail },
    select: { id: true },
  });
  if (!student) {
    throw new Error(`No user ${studentEmail}. Sign the account up first.\n${USAGE}`);
  }
  const studentId = student.id;

  // The demo student's FIRST-PARTY membership. Every row below is written into
  // that one workspace: painting a dashboard across two would demo a state no
  // real student is ever in, and the widened unique keys would silently accept
  // it.
  const membership = await prisma.tenantMembership.findFirst({
    where: { userId: studentId, tenant: { slug: FIRST_PARTY_TENANT_SLUG }, status: 'ACTIVE' },
    select: { id: true, tenantId: true },
  });
  if (!membership) {
    throw new Error(`No active first-party membership for ${studentEmail}.`);
  }
  const tenantId = membership.tenantId;

  // 1. Clean prior demo state for this student, in this workspace only.
  const oldPapers = await prisma.studentPaper.findMany({
    where: { tenantId, studentId },
    select: { id: true },
  });
  if (oldPapers.length) {
    const ids = oldPapers.map((p) => p.id);
    await prisma.questionResult.deleteMany({ where: { studentPaperId: { in: ids } } });
    await prisma.attempt.deleteMany({ where: { studentPaperId: { in: ids } } });
    await prisma.studentPaper.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.taskCard.deleteMany({ where: { tenantId, studentId } });

  // 2. Garden: a 12-day streak, today partly watered, two weeks of activity.
  const activeDays = Array.from({ length: 14 }, (_, i) => istDayKey(now - i * DAY)).reverse();
  const garden = {
    streak: 12,
    longestStreak: 18,
    todayXP: 70,
    lastActive: new Date(now),
    activeDays,
    freezeCredits: 2,
    freezeUsedOn: [],
  };
  await prisma.gardenState.upsert({
    where: { tenantId_studentId: { tenantId, studentId } },
    update: garden,
    create: { tenantId, studentId, ...garden },
  });

  // 3. Question pool for this board/grade, grouped by topic for variety.
  const pool = await prisma.question.findMany({
    where: { board: BOARD, grade: GRADE },
    select: { id: true, maxMarks: true, subtopic: { select: { topic: { select: { id: true } } } } },
  });
  if (pool.length < 40) {
    throw new Error(
      `Not enough ${BOARD}/${GRADE} questions (${pool.length}). Run \`pnpm db:seed\` first.`,
    );
  }

  // 4. TaskCards across the five sacks.
  const cardRows: {
    tenantId: string;
    studentId: string;
    questionId: string;
    currentBin: BinColor;
    dueDate: Date;
  }[] = [];
  let cursor = 0;
  for (const bin of [
    BinColor.GREEN,
    BinColor.PURPLE,
    BinColor.BLUE,
    BinColor.ORANGE,
    BinColor.PINK,
  ]) {
    const n = BIN_TARGET[bin];
    const due = DUE_BINS.includes(bin)
      ? new Date(now - 2 * 3600 * 1000) // already due
      : new Date(now + (bin === BinColor.BLUE ? 1 : bin === BinColor.PURPLE ? 3 : 14) * DAY);
    for (let i = 0; i < n && cursor < pool.length; i += 1, cursor += 1) {
      cardRows.push({
        tenantId,
        studentId,
        questionId: pool[cursor].id,
        currentBin: bin,
        dueDate: due,
      });
    }
  }
  await prisma.taskCard.createMany({ data: cardRows });

  // 5. A "tracked set" — one question per topic — re-sat across 12 papers, with
  //    bins trending upward so the confidence timeline climbs.
  const byTopic = new Map<string, { id: string; maxMarks: number }>();
  for (const q of pool) {
    const t = q.subtopic.topic.id;
    if (!byTopic.has(t)) byTopic.set(t, { id: q.id, maxMarks: q.maxMarks });
  }
  const tracked = [...byTopic.values()].slice(0, 10);

  let papers = 0;
  let results = 0;
  for (let k = 0; k < N_PAPERS; k += 1) {
    const startedAt = new Date(now - (N_PAPERS - k) * 3 * DAY); // oldest → newest
    const submittedAt = new Date(startedAt.getTime() + 26 * 60 * 1000);
    const spId = `demo_sp_${k + 1}`;
    await prisma.studentPaper.create({
      data: {
        id: spId,
        tenantId,
        studentId,
        paperId: PAPER_ID,
        startedAt,
        submittedAt,
        status: 'submitted',
        totalTimeOnTask: 900 + ((k * 37) % 600),
      },
    });
    papers += 1;

    const resRows = tracked.map((q, j) => {
      // Skill rises with paper index k; a small per-topic offset adds variety.
      const s = 0.28 + k * 0.05 + ((j % 5) - 2) * 0.04;
      const bin = binFromScore(Math.max(0, Math.min(1, s)));
      return {
        studentPaperId: spId,
        questionId: q.id,
        finalBin: bin,
        earnedMarks: Math.round(q.maxMarks * MARK_FRAC[bin] * 10) / 10,
        attemptsUsed: ATTEMPTS[bin],
        overTime: bin === BinColor.PINK,
      };
    });
    await prisma.questionResult.createMany({ data: resRows });
    results += resRows.length;
  }

  const counts = await prisma.taskCard.groupBy({
    by: ['currentBin'],
    where: { studentId },
    _count: true,
  });
  console.log(`Demo profile ready for ${studentEmail} (${BOARD}/${GRADE})`);
  console.log('  sacks:', counts.map((c) => `${c.currentBin}=${c._count}`).join(' '));
  console.log('  papers:', papers, '| results:', results, '| streak: 12');
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error('demo-student failed:', e);
    await prisma.$disconnect();
    process.exit(1);
  });
