import { Prisma, prisma, type Board, type Grade, type PrismaClient } from '@cwy/db';
import { isInternalEmail, isoWeekKey, istDayKey, logger, type BinColor } from '@cwy/config';
import { sendNotificationEmail, sendParentDigestEmail } from '../lib/email';

/**
 * Batched notifications: daily due cards, the quarterly formula brush-up, the
 * weekly revision sheet and the parent weekly digest.
 *
 * **Delivery changed with the migration.** WhatsApp and FCM are gone, so a
 * notification is now an in-app `Notification` row plus — where an address exists
 * — an email through Resend. The parent digest emails `parentEmail` instead of
 * WhatsApping `parentPhone`.
 *
 * The idempotency mechanism is unchanged and is the important part: every job
 * CLAIMS its dedupe key by inserting the `Notification` row BEFORE dispatching.
 * A cron re-tick, a worker retry or a second worker instance all lose the race on
 * the unique index and skip. That is what makes it impossible to email the same
 * parent twice for one week.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

const MISSED_BINS: BinColor[] = ['ORANGE', 'PINK'];
const MASTERY_BINS: BinColor[] = ['GREEN', 'PURPLE'];
const MAX_SHEET_SUBTOPICS = 5;

function buildDeepLink(subjectId: string, board: Board, grade: Grade): string {
  const qs = new URLSearchParams({ subject: subjectId, filter: 'due', board, grade });
  return `/today?${qs.toString()}`;
}

/**
 * Build a dedupe key.
 *
 * The tenant leads EVERY key. `Notification.dedupeKey` is globally unique, so
 * without the prefix a student active in two workspaces would have the second
 * workspace's notification silently swallowed as a duplicate of the first — and
 * silently is the whole problem: the claim simply returns null and the batch
 * moves on, so nothing is logged and nobody finds out the message was never
 * sent.
 */
function dedupeKey(tenantId: string, ...parts: string[]): string {
  return [tenantId, ...parts].join(':');
}

/**
 * Claim a dedupe key by inserting the row before dispatching.
 *
 * Returns null when another run already owns the key — the caller must then skip
 * dispatch entirely.
 */
async function claimNotification(
  db: PrismaClient,
  dedupeKey: string,
  data: Omit<Prisma.NotificationUncheckedCreateInput, 'dedupeKey' | 'status' | 'channels'>,
): Promise<{ id: string } | null> {
  try {
    return await db.notification.create({
      data: { ...data, dedupeKey, channels: [], status: 'PENDING' },
      select: { id: true },
    });
  } catch (err) {
    // P2002 is a unique violation on dedupeKey: someone else claimed it first.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
}

/**
 * Deliver a claimed notification and record the outcome.
 *
 * IN_APP always succeeds — the row IS the notification. EMAIL is attempted only
 * when the student has an address. A send failure marks the row FAILED but never
 * throws: one bad address must not abort a batch of hundreds.
 */
async function deliver(
  db: PrismaClient,
  claimId: string,
  studentId: string,
  { title, body, deepLink }: { title: string; body: string; deepLink: string },
): Promise<void> {
  const channels = ['IN_APP'];
  let failed = false;

  const student = await db.user.findUnique({
    where: { id: studentId },
    select: { email: true, firstName: true },
  });

  // A roster student's address is a reserved `.invalid` synthetic one that no
  // mail can ever reach. Attempting delivery would mark every such notification
  // FAILED and, with a real provider, burn reputation on guaranteed bounces.
  if (student?.email && !isInternalEmail(student.email)) {
    channels.push('EMAIL');
    try {
      await sendNotificationEmail({
        claimId,
        to: student.email,
        firstName: student.firstName,
        subject: title,
        body,
        deepLink,
      });
    } catch (err) {
      failed = true;
      logger.warn('Notification email failed', {
        studentId,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  await db.notification.update({
    where: { id: claimId },
    data: { channels, status: failed ? 'FAILED' : 'SENT' },
  });
}

// ───────────────────────── Daily due cards ─────────────────────────

export async function processDailyDueCards(db: PrismaClient = prisma): Promise<number> {
  const cutoff = new Date(Date.now() + HOUR_MS);

  const dueCards = await db.taskCard.findMany({
    where: { dueDate: { lte: cutoff } },
    select: {
      tenantId: true,
      studentId: true,
      question: {
        select: {
          board: true,
          grade: true,
          subtopic: {
            select: {
              topic: { select: { subjectId: true, subject: { select: { name: true } } } },
            },
          },
        },
      },
    },
  });

  interface Group {
    tenantId: string;
    studentId: string;
    subjectId: string;
    subjectName: string;
    board: Board;
    grade: Grade;
    count: number;
  }
  const groups = new Map<string, Group>();
  for (const card of dueCards) {
    const topic = card.question.subtopic.topic;
    // The tenant is part of the grouping key, not just the message: due cards
    // earned at school and due cards earned personally are two separate nudges,
    // and merging them would tell a student they have work due in a workspace
    // where they have none.
    const key = `${card.tenantId}::${card.studentId}::${topic.subjectId}`;
    const group =
      groups.get(key) ??
      ({
        tenantId: card.tenantId,
        studentId: card.studentId,
        subjectId: topic.subjectId,
        subjectName: topic.subject.name,
        board: card.question.board,
        grade: card.question.grade,
        count: 0,
      } satisfies Group);
    group.count += 1;
    groups.set(key, group);
  }

  let sent = 0;
  for (const group of groups.values()) {
    const title = 'Review time';
    const body = `You have ${group.count} card${group.count === 1 ? '' : 's'} due in ${group.subjectName}`;
    const deepLink = buildDeepLink(group.subjectId, group.board, group.grade);

    // At most one message per student, per subject, per IST day.
    const claim = await claimNotification(
      db,
      dedupeKey(group.tenantId, 'daily-due', group.studentId, group.subjectId, istDayKey()),
      {
        tenantId: group.tenantId,
        studentId: group.studentId,
        subjectId: group.subjectId,
        type: 'DUE_CARDS',
        title,
        body,
        deepLink,
        board: group.board,
        grade: group.grade,
      },
    );
    if (!claim) continue;

    await deliver(db, claim.id, group.studentId, { title, body, deepLink });
    sent += 1;
  }

  logger.info('Daily due-card notifications sent', { groups: sent });
  return sent;
}

// ───────────────────────── Quarterly brush-up ─────────────────────────

export async function processFormulaBrushup(db: PrismaClient = prisma): Promise<number> {
  const missed = await db.questionResult.findMany({
    where: { finalBin: { in: MISSED_BINS } },
    select: {
      studentPaper: { select: { tenantId: true, studentId: true } },
      question: {
        select: { board: true, grade: true, subtopic: { select: { id: true, name: true } } },
      },
    },
  });

  interface Miss {
    name: string;
    count: number;
    board: Board;
    grade: Grade;
  }
  // Keyed by "tenantId::studentId" — the same person's misses in two workspaces
  // are two separate bodies of work and produce two separate nudges.
  const byStudent = new Map<string, Map<string, Miss>>();
  for (const result of missed) {
    const { tenantId, studentId } = result.studentPaper;
    const subtopic = result.question.subtopic;
    const inner = byStudent.get(`${tenantId}::${studentId}`) ?? new Map<string, Miss>();
    const current = inner.get(subtopic.id) ?? {
      name: subtopic.name,
      count: 0,
      board: result.question.board,
      grade: result.question.grade,
    };
    current.count += 1;
    inner.set(subtopic.id, current);
    byStudent.set(`${tenantId}::${studentId}`, inner);
  }

  let sent = 0;
  for (const [key, inner] of byStudent) {
    const [tenantId, studentId] = key.split('::') as [string, string];
    const top5 = [...inner.values()].sort((a, b) => b.count - a.count).slice(0, 5);
    if (top5.length === 0) continue;
    const { board, grade } = top5[0];

    const title = 'Quarterly formula brushup';
    const body = `Revisit your trickiest topics: ${top5.map((t) => t.name).join(', ')}`;
    const deepLink = `/today?filter=brushup&board=${board}&grade=${grade}`;

    const claim = await claimNotification(
      db,
      dedupeKey(tenantId, 'formula-brushup', studentId, istDayKey()),
      {
        tenantId,
        studentId,
        type: 'FORMULA_BRUSHUP',
        title,
        body,
        deepLink,
        board,
        grade,
      },
    );
    if (!claim) continue;

    await deliver(db, claim.id, studentId, { title, body, deepLink });
    sent += 1;
  }

  logger.info('Formula-brushup notifications sent', { students: sent });
  return sent;
}

// ───────────────────────── Weekly revision sheet ─────────────────────────
//
// The same "what has this student struggled with" shape as the brush-up, scoped to
// the last seven days so each week's sheet is genuinely fresh, and persisted as a
// WeeklySheet row so the content outlives the notification banner.

function describeErrors(errors: unknown[]): string[] {
  return [
    ...new Set(
      errors
        .map((entry) =>
          typeof entry === 'object' && entry !== null && 'description' in entry
            ? String((entry as { description: unknown }).description)
            : String(entry),
        )
        .filter(Boolean),
    ),
  ];
}

/** Best-effort single-line rendering of a worked-example blob. */
function renderWorkedExample(example: unknown): string | undefined {
  if (typeof example !== 'object' || example === null) return undefined;
  const entry = example as { step?: unknown; explanation?: unknown };
  const parts = [entry.step, entry.explanation].filter(
    (part): part is string => typeof part === 'string' && part.length > 0,
  );
  return parts.length ? parts.join(' — ') : undefined;
}

interface SheetSubtopicAgg {
  subtopicName: string;
  board: Board;
  grade: Grade;
  count: number;
  formulas: Set<string>;
  errors: string[];
  workedExample?: string;
}

export interface WeeklySheetSection {
  subtopicId: string;
  subtopicName: string;
  formulas: string[];
  commonErrors: string[];
  workedExample?: string;
}

export async function processWeeklySheets(db: PrismaClient = prisma): Promise<number> {
  const cutoff = new Date(Date.now() - WEEK_MS);

  const [examMisses, practiceMisses] = await Promise.all([
    db.questionResult.findMany({
      where: { finalBin: { in: MISSED_BINS }, createdAt: { gte: cutoff } },
      select: {
        studentPaper: { select: { tenantId: true, studentId: true } },
        question: {
          select: {
            board: true,
            grade: true,
            tipsText: true,
            commonErrors: true,
            workedExamples: true,
            subtopic: { select: { id: true, name: true } },
          },
        },
      },
    }),
    db.practiceResult.findMany({
      where: { bin: { in: MISSED_BINS }, createdAt: { gte: cutoff } },
      select: { tenantId: true, studentId: true, questionId: true },
    }),
  ]);

  // PracticeResult has no relation to Question, so join separately.
  const practiceQIds = [...new Set(practiceMisses.map((p) => p.questionId))];
  const practiceQuestions = practiceQIds.length
    ? await db.question.findMany({
        where: { id: { in: practiceQIds } },
        select: {
          id: true,
          board: true,
          grade: true,
          tipsText: true,
          commonErrors: true,
          workedExamples: true,
          subtopic: { select: { id: true, name: true } },
        },
      })
    : [];
  const practiceQById = new Map(practiceQuestions.map((q) => [q.id, q]));

  // Keyed by "tenantId::studentId". A sheet is built from the work done in one
  // workspace, and WeeklySheet is unique on (tenantId, studentId, weekKey).
  const byStudent = new Map<string, Map<string, SheetSubtopicAgg>>();

  function record(
    tenantId: string,
    studentId: string,
    subtopic: { id: string; name: string },
    board: Board,
    grade: Grade,
    tipsText: string | null,
    commonErrors: unknown,
    workedExamples: unknown,
  ): void {
    const inner = byStudent.get(`${tenantId}::${studentId}`) ?? new Map<string, SheetSubtopicAgg>();
    const current =
      inner.get(subtopic.id) ??
      ({
        subtopicName: subtopic.name,
        board,
        grade,
        count: 0,
        formulas: new Set<string>(),
        errors: [],
        workedExample: undefined,
      } satisfies SheetSubtopicAgg);

    current.count += 1;
    if (tipsText) current.formulas.add(tipsText);
    current.errors.push(...describeErrors((commonErrors as unknown[]) ?? []));
    if (!current.workedExample) {
      for (const example of (workedExamples as unknown[]) ?? []) {
        const rendered = renderWorkedExample(example);
        if (rendered) {
          current.workedExample = rendered;
          break;
        }
      }
    }

    inner.set(subtopic.id, current);
    byStudent.set(`${tenantId}::${studentId}`, inner);
  }

  for (const miss of examMisses) {
    record(
      miss.studentPaper.tenantId,
      miss.studentPaper.studentId,
      miss.question.subtopic,
      miss.question.board,
      miss.question.grade,
      miss.question.tipsText,
      miss.question.commonErrors,
      miss.question.workedExamples,
    );
  }
  for (const miss of practiceMisses) {
    const question = practiceQById.get(miss.questionId);
    if (!question) continue;
    record(
      miss.tenantId,
      miss.studentId,
      question.subtopic,
      question.board,
      question.grade,
      question.tipsText,
      question.commonErrors,
      question.workedExamples,
    );
  }

  const weekKey = isoWeekKey();
  let sent = 0;

  for (const [key, inner] of byStudent) {
    const [tenantId, studentId] = key.split('::') as [string, string];
    const top = [...inner.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, MAX_SHEET_SUBTOPICS);
    if (top.length === 0) continue;
    const { board, grade } = top[0][1];

    const sections: WeeklySheetSection[] = top.map(([subtopicId, agg]) => ({
      subtopicId,
      subtopicName: agg.subtopicName,
      formulas: [...agg.formulas],
      commonErrors: agg.errors.slice(0, 5),
      workedExample: agg.workedExample,
    }));

    // One sheet per student per ISO week: a mid-week re-run replaces it rather
    // than stacking duplicates.
    await db.weeklySheet.upsert({
      where: { tenantId_studentId_weekKey: { tenantId, studentId, weekKey } },
      create: {
        tenantId,
        studentId,
        board,
        grade,
        weekKey,
        sections: sections as unknown as Prisma.InputJsonValue[],
      },
      update: {
        sections: sections as unknown as Prisma.InputJsonValue[],
        generatedAt: new Date(),
      },
    });

    const title = 'Your weekly revision sheet';
    const body = `Formulas and common errors for: ${sections.map((s) => s.subtopicName).join(', ')}`;
    const deepLink = `/practice/weekly-sheet/${weekKey}`;

    const claim = await claimNotification(
      db,
      dedupeKey(tenantId, 'weekly-sheet', studentId, weekKey),
      {
        tenantId,
        studentId,
        // Reuses the brush-up type: same theme, different cadence.
        type: 'FORMULA_BRUSHUP',
        title,
        body,
        deepLink,
        board,
        grade,
      },
    );
    if (!claim) continue;

    await deliver(db, claim.id, studentId, { title, body, deepLink });
    sent += 1;
  }

  logger.info('Weekly sheets generated', { students: sent });
  return sent;
}

// ───────────────────────── Parent weekly digest ─────────────────────────
//
// A growth-framed weekly summary for the parent: streak, time practised, concepts
// mastered. Deliberately NO marks or scores — that distinction from the
// teacher-only PTM report is a product decision, not an oversight.

export async function processParentDigest(db: PrismaClient = prisma): Promise<number> {
  const cutoff = new Date(Date.now() - WEEK_MS);

  // Iterates MEMBERSHIPS, not users.
  //
  // A student's board and grade are now properties of their membership, so a
  // person enrolled at a school and also using CWY personally has two — and two
  // genuinely separate weeks of work. One digest per membership is the correct
  // reading: a parent should not receive a single message that silently merges
  // the two, nor one that reports only whichever cohort happened to be sampled.
  const memberships = await db.tenantMembership.findMany({
    where: {
      role: 'STUDENT',
      status: 'ACTIVE',
      tenant: { status: 'ACTIVE' },
      user: { parentEmail: { not: null } },
      studentProfile: { isNot: null },
    },
    select: {
      tenantId: true,
      user: { select: { id: true, firstName: true, lastName: true, parentEmail: true } },
      studentProfile: { select: { board: true, grade: true } },
    },
  });

  let sent = 0;
  for (const membership of memberships) {
    const student = membership.user;
    const profile = membership.studentProfile;
    const parentEmail = student.parentEmail;
    const tenantId = membership.tenantId;
    if (!parentEmail || !profile) continue;
    const { board, grade } = profile;

    const [sessions, mastered, garden] = await Promise.all([
      db.studentPaper.findMany({
        where: { tenantId, studentId: student.id, startedAt: { gte: cutoff } },
        select: { totalTimeOnTask: true },
      }),
      db.questionResult.findMany({
        where: {
          studentPaper: { tenantId, studentId: student.id },
          finalBin: { in: MASTERY_BINS },
          createdAt: { gte: cutoff },
        },
        select: { question: { select: { subtopic: { select: { name: true } } } } },
      }),
      db.gardenState.findUnique({
        where: { tenantId_studentId: { tenantId, studentId: student.id } },
        select: { streak: true },
      }),
    ]);

    const totalSeconds = sessions.reduce((acc, s) => acc + s.totalTimeOnTask, 0);
    const hours = Math.round((totalSeconds / 3600) * 10) / 10;
    const streak = garden?.streak ?? 0;

    // Skip a silent week: there is nothing encouraging to say, and a digest
    // reporting zeros is just spam.
    if (sessions.length === 0 && mastered.length === 0 && streak === 0) continue;

    const topTopics = [...new Set(mastered.map((m) => m.question.subtopic.name))].slice(0, 3);
    const who = student.firstName || 'your child';
    const lines = [
      `Here is ${who}'s week of learning on CWY.`,
      `${streak}-day streak`,
      `${hours} h practised this week`,
      `${mastered.length} concept${mastered.length === 1 ? '' : 's'} mastered${
        topTopics.length ? ` (including ${topTopics.join(', ')})` : ''
      }`,
      'Keep cheering them on — small daily wins add up.',
    ];
    const body = lines.join('\n');
    const deepLink = `/progress?board=${board}&grade=${grade}`;

    // Claim first, send second: a re-run can never email a parent twice.
    const claim = await claimNotification(
      db,
      dedupeKey(tenantId, 'parent-digest', student.id, istDayKey()),
      {
        tenantId,
        studentId: student.id,
        type: 'PARENT_DIGEST',
        title: 'Weekly progress',
        body,
        deepLink,
        board,
        grade,
      },
    );
    if (!claim) continue;

    let failed = false;
    try {
      await sendParentDigestEmail({
        claimId: claim.id,
        to: parentEmail,
        studentFirstName: who,
        lines: lines.slice(1),
      });
    } catch (err) {
      failed = true;
      logger.warn('Parent digest email failed', {
        studentId: student.id,
        err: err instanceof Error ? err.message : String(err),
      });
    }

    await db.notification.update({
      where: { id: claim.id },
      data: { channels: ['IN_APP', 'EMAIL'], status: failed ? 'FAILED' : 'SENT' },
    });
    sent += 1;
  }

  logger.info('Parent weekly digests sent', { students: sent });
  return sent;
}
