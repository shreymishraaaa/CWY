/**
 * Practice-topic common errors, pooled per school.
 *
 * What students at ONE tenant most often get wrong in ONE Practice topic, built
 * only from that tenant's Practice → Practice by topic attempts and refreshed by
 * the nightly `common-errors` job. This summary uses MCQ attempts: its raw signal is
 * which wrong option was chosen, on which question, by how many students; each
 * question's authored `commonErrors` rides along as context.
 *
 * Practice by topic runs through the exam attempt route, so its answers are
 * ordinary `Attempt` rows (submittedAnswer = the option index) on a
 * StudentPaper whose paper is mode PRACTICE with a `practice_…` id. Drill papers
 * are PRACTICE too but start `drill_`, which is why the prefix — and not the
 * mode alone — is the filter. Attempts are grouped by the QUESTION's topic, never
 * by parsing the paper id: that id's shape belongs to the sessions route.
 *
 * The pure half (tally, threshold, clamp, resolve) is exported for tests; the
 * DB half takes its client as an argument so this module opens nothing at
 * import time and can be tested without a database.
 */

import type { Board, Grade } from '@cwy/config';
import {
  TOPIC_COMMON_ERRORS_MAX,
  topicCommonErrorSchema,
  type TopicCommonError,
} from '@cwy/config/contracts';
import { answeredOneOf, type Prisma, type PrismaClient } from '@cwy/db';
import type { CommonErrorsPromptQuestion } from './ai/prompts';
import { OpenRouterNotConfigured, OpenRouterQuotaExhausted } from './ai/providers/openrouter';
import {
  summariseCommonErrors,
  type CommonErrorsAiOutcome,
  type CommonErrorsResponse,
} from './ai/commonErrors';
import { clamp } from './ai/textguard';

// ─────────────────────────────── Policy ───────────────────────────────

/** Paper ids Practice by topic mints; see `POST /practice/sessions`. */
export const PRACTICE_TOPIC_PAPER_PREFIX = 'practice_';

const DAY_MS = 86_400_000;

/** How far back a summary reads. A term's practice; older attempts age out. */
export const COMMON_ERRORS_LOOKBACK_DAYS = 90;
/**
 * How far back the nightly sweep looks for NEW attempts. Wider than a day so a
 * missed night (worker down, Redis flushed) is caught up on the next one.
 */
export const COMMON_ERRORS_SWEEP_DAYS = 7;
/**
 * A pair looked at within this window is not looked at again. Shorter than the
 * 24h cron so a run that started late yesterday does not skip today's; long
 * enough that a re-delivered or re-enqueued job on the same night is a no-op.
 */
export const COMMON_ERRORS_REFRESH_WINDOW_MS = 20 * 60 * 60 * 1000;

/**
 * Below either floor there is no summary: a handful of attempts is noise, not a
 * pattern, and "common errors at your school" built from one or two students
 * would be describing those students to their classmates.
 */
export const COMMON_ERRORS_MIN_WRONG_ATTEMPTS = 10;
export const COMMON_ERRORS_MIN_STUDENTS = 3;

/** Bounds on what is read and what is sent (rule 8). */
export const COMMON_ERRORS_LIMITS = {
  /** Wrong attempts read per topic — the most recent. */
  attemptsRead: 5_000,
  /** Wrong attempts the sweep reads to find topics with new data. */
  sweepAttemptsRead: 50_000,
  /** Questions in one prompt — the most-missed ones. */
  questions: 12,
  options: 6,
  questionChars: 600,
  optionChars: 200,
  authoredErrors: 3,
  authoredErrorChars: 200,
  topicChars: 200,
} as const;

const WRONG_OPTION_ATTEMPT = { isCorrect: false, answerMethod: 'OPTION' as const };
// An option index is read against the question it ANSWERED — a similar one at
// a later try — never against the paper's: the same index is a different
// choice in a different question. So these queries key on `servedQuestionId`.
const PRACTICE_BY_TOPIC_PAPER = {
  mode: 'PRACTICE' as const,
  id: { startsWith: PRACTICE_TOPIC_PAPER_PREFIX },
};

// ─────────────────────────────── Pure rules ───────────────────────────────

export interface WrongAttemptRow {
  questionId: string;
  studentId: string;
  /** The chosen option index, as the attempt route stored it. */
  submittedAnswer: string | null;
}

export interface OptionTally {
  attempts: number;
  students: Set<string>;
}

export interface QuestionTally {
  questionId: string;
  attempts: number;
  students: Set<string>;
  /** Keyed by 0-based option index. */
  options: Map<number, OptionTally>;
}

/** Per question, per chosen option: how many wrong attempts, by whom. */
export function tallyWrongOptions(rows: readonly WrongAttemptRow[]): Map<string, QuestionTally> {
  const tallies = new Map<string, QuestionTally>();
  for (const row of rows) {
    // Not an option index — a skipped or malformed answer says nothing about
    // which wrong idea the student held.
    const option = Number(row.submittedAnswer);
    if (row.submittedAnswer === null || row.submittedAnswer.trim() === '') continue;
    if (!Number.isInteger(option) || option < 0) continue;

    let q = tallies.get(row.questionId);
    if (!q) {
      q = { questionId: row.questionId, attempts: 0, students: new Set(), options: new Map() };
      tallies.set(row.questionId, q);
    }
    q.attempts += 1;
    q.students.add(row.studentId);

    let o = q.options.get(option);
    if (!o) {
      o = { attempts: 0, students: new Set() };
      q.options.set(option, o);
    }
    o.attempts += 1;
    o.students.add(row.studentId);
  }
  return tallies;
}

export interface CommonErrorsSample {
  attempts: number;
  students: number;
}

export function sampleOf(tallies: ReadonlyMap<string, QuestionTally>): CommonErrorsSample {
  const students = new Set<string>();
  let attempts = 0;
  for (const q of tallies.values()) {
    attempts += q.attempts;
    for (const s of q.students) students.add(s);
  }
  return { attempts, students: students.size };
}

export function meetsCommonErrorsThreshold(sample: CommonErrorsSample): boolean {
  return (
    sample.attempts >= COMMON_ERRORS_MIN_WRONG_ATTEMPTS &&
    sample.students >= COMMON_ERRORS_MIN_STUDENTS
  );
}

/** The job's short-circuit: was this pair already looked at in this window? */
export function isFreshlyChecked(checkedAt: Date | null | undefined, now: Date): boolean {
  if (!checkedAt) return false;
  return now.getTime() - checkedAt.getTime() < COMMON_ERRORS_REFRESH_WINDOW_MS;
}

export interface TopicPair {
  tenantId: string;
  conceptKey: string;
}

/**
 * Pairs with a wrong attempt newer than their last look. A pair never looked
 * at is always due. This is what keeps the nightly bill proportional to new
 * practice rather than to every topic ever practised.
 */
export function pairsDueForRefresh(
  latest: ReadonlyArray<TopicPair & { latestAt: Date }>,
  existing: ReadonlyArray<TopicPair & { checkedAt: Date }>,
): TopicPair[] {
  const checked = new Map(existing.map((e) => [`${e.tenantId}\u0000${e.conceptKey}`, e.checkedAt]));
  return latest
    .filter((l) => {
      const at = checked.get(`${l.tenantId}\u0000${l.conceptKey}`);
      return !at || l.latestAt.getTime() > at.getTime();
    })
    .map(({ tenantId, conceptKey }) => ({ tenantId, conceptKey }));
}

/** A question as loaded for the prompt — WITH its answer key, server-side only. */
export interface CommonErrorsSourceQuestion {
  id: string;
  prompt: string | null;
  options: unknown;
  correctOptionIdx: number | null;
  commonErrors: unknown[];
}

export type PromptQuestion = CommonErrorsPromptQuestion & { questionId: string };

function authoredErrorText(entry: unknown): string | null {
  if (typeof entry === 'string') return entry.trim() || null;
  if (entry && typeof entry === 'object' && 'description' in entry) {
    const text = String((entry as { description: unknown }).description).trim();
    return text || null;
  }
  return null;
}

/**
 * The most-missed questions, clamped for the prompt.
 *
 * A question whose options are not a plain list of strings, or whose answer
 * key is missing, is skipped rather than guessed at. A "wrong" choice that is
 * out of range or equal to the answer key is dropped — the attempt route
 * already decided correctness, so either means the question was edited since.
 */
export function buildPromptQuestions(
  tallies: ReadonlyMap<string, QuestionTally>,
  questions: readonly CommonErrorsSourceQuestion[],
): PromptQuestion[] {
  const L = COMMON_ERRORS_LIMITS;
  const byId = new Map(questions.map((q) => [q.id, q]));
  const ranked = [...tallies.values()].sort(
    (a, b) => b.attempts - a.attempts || b.students.size - a.students.size,
  );

  const out: PromptQuestion[] = [];
  for (const tally of ranked) {
    if (out.length >= L.questions) break;
    const q = byId.get(tally.questionId);
    if (!q || !q.prompt?.trim()) continue;
    if (!Array.isArray(q.options)) continue;
    const options: unknown[] = q.options;
    if (options.length < 2 || options.length > L.options) continue;
    if (!options.every((o): o is string => typeof o === 'string')) continue;
    const correct = q.correctOptionIdx;
    if (correct === null || correct < 0 || correct >= options.length) continue;

    const wrongChoices = [...tally.options.entries()]
      .filter(([option]) => option < options.length && option !== correct)
      .map(([option, t]) => ({ option, attempts: t.attempts, students: t.students.size }))
      .sort((a, b) => b.attempts - a.attempts);
    if (wrongChoices.length === 0) continue;

    out.push({
      questionId: q.id,
      ref: `Q${out.length + 1}`,
      text: clamp(q.prompt.trim(), L.questionChars, { surface: 'common_errors' }),
      options: (options as string[]).map((o) =>
        clamp(o.trim(), L.optionChars, { surface: 'common_errors' }),
      ),
      correctOptionIdx: correct,
      wrongChoices,
      authoredErrors: (q.commonErrors ?? [])
        .map(authoredErrorText)
        .filter((t): t is string => t !== null)
        .slice(0, L.authoredErrors)
        .map((t) => clamp(t, L.authoredErrorChars, { surface: 'common_errors' })),
    });
  }
  return out;
}

/**
 * Text that points at a specific option or question. The summary is read
 * before practising the very questions it came from, so "option B" or "Q3"
 * would hand over an answer; the prompt forbids it and this enforces it.
 */
const POINTS_AT_AN_OPTION = /\b(option|choice)\s*[([]?\s*(?:[a-f]|\d)\b|\bQ\d{1,2}\b/i;

export function pointsAtAnOption(text: string): boolean {
  return POINTS_AT_AN_OPTION.test(text);
}

/**
 * Turn the model's answer into what is stored.
 *
 * The model says WHICH wrong choices an error explains; the counts are
 * computed here from the tallies, so a number on a student's screen is never
 * the model's guess. A choice that was not in the data — a hallucinated ref, an
 * option nobody chose, the correct option — is dropped, and an error left with
 * none is dropped with it.
 */
export function resolveCommonErrors(
  aiErrors: CommonErrorsResponse['errors'],
  promptQuestions: readonly PromptQuestion[],
  tallies: ReadonlyMap<string, QuestionTally>,
): TopicCommonError[] {
  const byRef = new Map(promptQuestions.map((q) => [q.ref.toUpperCase(), q]));
  const resolved: TopicCommonError[] = [];

  for (const error of aiErrors) {
    if ([error.title, error.misconception, error.howToAvoid].some(pointsAtAnOption)) continue;

    const seen = new Set<string>();
    const students = new Set<string>();
    const questionIds: string[] = [];
    let attempts = 0;
    for (const { question, option } of error.seenOn) {
      const pq = byRef.get(question.trim().toUpperCase());
      if (!pq) continue;
      // The prompt numbers options from 1.
      const index = option - 1;
      if (!pq.wrongChoices.some((w) => w.option === index)) continue;
      const key = `${pq.questionId}\u0000${index}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const tally = tallies.get(pq.questionId)?.options.get(index);
      if (!tally) continue;
      attempts += tally.attempts;
      for (const s of tally.students) students.add(s);
      if (!questionIds.includes(pq.questionId)) questionIds.push(pq.questionId);
    }
    if (attempts === 0) continue;

    const parsed = topicCommonErrorSchema.safeParse({
      title: error.title,
      misconception: error.misconception,
      howToAvoid: error.howToAvoid,
      attempts,
      students: students.size,
      questionIds,
    });
    if (parsed.success) resolved.push(parsed.data);
  }

  return resolved.sort((a, b) => b.attempts - a.attempts).slice(0, TOPIC_COMMON_ERRORS_MAX);
}

// ─────────────────────────────── Database ───────────────────────────────

type Db = Pick<PrismaClient, 'attempt' | 'question' | 'topic' | 'tenant' | 'topicCommonErrors'>;

/**
 * The nightly sweep: every (tenant, topic) with a wrong practice-by-topic
 * attempt newer than its last look.
 */
export async function findTopicsDueForCommonErrors(
  db: Db,
  now: Date = new Date(),
): Promise<TopicPair[]> {
  const since = new Date(now.getTime() - COMMON_ERRORS_SWEEP_DAYS * DAY_MS);
  const attempts = await db.attempt.findMany({
    where: {
      ...WRONG_OPTION_ATTEMPT,
      createdAt: { gte: since },
      studentPaper: { paper: PRACTICE_BY_TOPIC_PAPER },
    },
    select: {
      questionId: true,
      servedQuestionId: true,
      createdAt: true,
      studentPaper: { select: { tenantId: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: COMMON_ERRORS_LIMITS.sweepAttemptsRead,
  });
  if (attempts.length === 0) return [];

  const questions = await db.question.findMany({
    where: { id: { in: [...new Set(attempts.map((a) => a.servedQuestionId ?? a.questionId))] } },
    select: { id: true, subtopic: { select: { topic: { select: { conceptKey: true } } } } },
  });
  const conceptOf = new Map(questions.map((q) => [q.id, q.subtopic.topic.conceptKey]));

  // Newest first, so the first sighting of a pair is its latest attempt.
  const latest = new Map<string, TopicPair & { latestAt: Date }>();
  for (const a of attempts) {
    const conceptKey = conceptOf.get(a.servedQuestionId ?? a.questionId);
    if (!conceptKey) continue;
    const key = `${a.studentPaper.tenantId}\u0000${conceptKey}`;
    if (!latest.has(key)) {
      latest.set(key, { tenantId: a.studentPaper.tenantId, conceptKey, latestAt: a.createdAt });
    }
  }

  const pairs = [...latest.values()];
  const existing = await db.topicCommonErrors.findMany({
    where: {
      tenantId: { in: [...new Set(pairs.map((p) => p.tenantId))] },
      conceptKey: { in: [...new Set(pairs.map((p) => p.conceptKey))] },
    },
    select: { tenantId: true, conceptKey: true, checkedAt: true },
  });
  return pairsDueForRefresh(pairs, existing);
}

export type CommonErrorsRefreshResult =
  | { status: 'refreshed'; errors: number; sampleSize: number; studentCount: number }
  | { status: 'fresh' }
  | { status: 'below_threshold'; sampleSize: number; studentCount: number }
  | { status: 'no_pattern' }
  | { status: 'skipped'; reason: 'tenant_inactive' | 'topic_missing' }
  /** The model refused or is unavailable; nothing written, tomorrow retries. */
  | { status: 'ai_unavailable' | 'refused' };

export interface CommonErrorsDeps {
  db: Db;
  now?: Date;
  /** Injected for tests; the real model call otherwise. */
  summarise?: typeof summariseCommonErrors;
}

/**
 * Rebuild one (tenant, topic) summary. Safe to run any number of times:
 * it upserts on the natural key and short-circuits on a pair already looked
 * at in this window, so a re-delivered job neither re-pays for a model call
 * nor rewrites a summary.
 */
export async function refreshTopicCommonErrors(
  pair: TopicPair,
  deps: CommonErrorsDeps,
): Promise<CommonErrorsRefreshResult> {
  const { db } = deps;
  const now = deps.now ?? new Date();
  const summarise = deps.summarise ?? summariseCommonErrors;
  const where = { tenantId_conceptKey: { tenantId: pair.tenantId, conceptKey: pair.conceptKey } };

  // The payload's tenant is the root record here: everything below is read
  // THROUGH it, so a tenant that is gone or switched off ends the job.
  const tenant = await db.tenant.findUnique({
    where: { id: pair.tenantId },
    select: { status: true },
  });
  if (!tenant || tenant.status !== 'ACTIVE')
    return { status: 'skipped', reason: 'tenant_inactive' };

  const existing = await db.topicCommonErrors.findUnique({ where, select: { checkedAt: true } });
  if (isFreshlyChecked(existing?.checkedAt, now)) return { status: 'fresh' };

  // The newest year's row names the topic; the concept spans every year's.
  const topic = await db.topic.findFirst({
    where: { conceptKey: pair.conceptKey },
    orderBy: { createdAt: 'desc' },
    select: { name: true, subject: { select: { board: true, grade: true } } },
  });
  if (!topic) return { status: 'skipped', reason: 'topic_missing' };

  const markChecked = () =>
    db.topicCommonErrors.upsert({
      where,
      create: { tenantId: pair.tenantId, conceptKey: pair.conceptKey, checkedAt: now },
      update: { checkedAt: now },
    });

  const conceptQuestions = await db.question.findMany({
    where: { subtopic: { topic: { conceptKey: pair.conceptKey } } },
    select: { id: true },
  });
  const rows = conceptQuestions.length
    ? await db.attempt.findMany({
        where: {
          ...WRONG_OPTION_ATTEMPT,
          ...answeredOneOf(conceptQuestions.map((q) => q.id)),
          createdAt: { gte: new Date(now.getTime() - COMMON_ERRORS_LOOKBACK_DAYS * DAY_MS) },
          // Tenant is part of the lookup: another school's attempts are never read.
          studentPaper: { tenantId: pair.tenantId, paper: PRACTICE_BY_TOPIC_PAPER },
        },
        select: {
          questionId: true,
          servedQuestionId: true,
          submittedAnswer: true,
          studentPaper: { select: { studentId: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: COMMON_ERRORS_LIMITS.attemptsRead,
      })
    : [];

  const tallies = tallyWrongOptions(
    rows.map((r) => ({
      questionId: r.servedQuestionId ?? r.questionId,
      studentId: r.studentPaper.studentId,
      submittedAnswer: r.submittedAnswer,
    })),
  );
  const sample = sampleOf(tallies);
  if (!meetsCommonErrorsThreshold(sample)) {
    await markChecked();
    return {
      status: 'below_threshold',
      sampleSize: sample.attempts,
      studentCount: sample.students,
    };
  }

  const topIds = [...tallies.values()]
    .sort((a, b) => b.attempts - a.attempts)
    .slice(0, COMMON_ERRORS_LIMITS.questions * 2)
    .map((t) => t.questionId);
  const sources = await db.question.findMany({
    where: { id: { in: topIds }, type: 'MCQ' },
    select: { id: true, prompt: true, options: true, correctOptionIdx: true, commonErrors: true },
  });
  const promptQuestions = buildPromptQuestions(tallies, sources);
  if (promptQuestions.length === 0) {
    await markChecked();
    return { status: 'no_pattern' };
  }

  let outcome: CommonErrorsAiOutcome;
  try {
    outcome = await summarise({
      board: topic.subject.board as Board,
      grade: topic.subject.grade as Grade,
      topic: clamp(topic.name, COMMON_ERRORS_LIMITS.topicChars, { surface: 'common_errors' }),
      questions: promptQuestions,
    });
  } catch (err) {
    // Neither gets better with a BullMQ retry tonight. Leaving `checkedAt`
    // alone means tomorrow's sweep tries again.
    if (err instanceof OpenRouterNotConfigured || err instanceof OpenRouterQuotaExhausted) {
      return { status: 'ai_unavailable' };
    }
    throw err;
  }
  if (outcome.status === 'refused') return { status: 'refused' };
  if (outcome.status === 'no_input') {
    await markChecked();
    return { status: 'no_pattern' };
  }

  const errors = resolveCommonErrors(outcome.errors, promptQuestions, tallies);
  // Nothing usable survived: keep whatever summary is on screen rather than
  // blanking it on one unhelpful answer.
  if (errors.length === 0) {
    await markChecked();
    return { status: 'no_pattern' };
  }

  const data = {
    errors: errors as unknown as Prisma.InputJsonValue,
    sampleSize: sample.attempts,
    studentCount: sample.students,
    model: outcome.model,
    refreshedAt: now,
    checkedAt: now,
  };
  await db.topicCommonErrors.upsert({
    where,
    create: { tenantId: pair.tenantId, conceptKey: pair.conceptKey, ...data },
    update: data,
  });
  return {
    status: 'refreshed',
    errors: errors.length,
    sampleSize: sample.attempts,
    studentCount: sample.students,
  };
}
