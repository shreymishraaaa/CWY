import { Router } from 'express';
import { prisma, ScopeChangeReason } from '@cwy/db';
import {
  isoWeekKey,
  istDayKey,
  logger,
  slugifySchool,
  type Board,
  type Grade,
  type Role,
} from '@cwy/config';
import { fromNodeHeaders } from 'better-auth/node';
import { academicScopeBody, profileBody } from '@cwy/config/contracts';
import { auth } from '../auth';
import { requireAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';

/**
 * The caller's own profile.
 *
 * Deliberately keyed by the session subject with no id in the path, so there is
 * no IDOR surface to get wrong — a caller can only ever read or write their own
 * profile.
 *
 * Notably shorter than its predecessor. The old version had to mirror
 * name/board/grade/school onto the identity provider so the values would reach
 * the next token, and returned a `tokenRefreshRequired` flag telling the client
 * to refresh. With identity in the same database, a write is immediately visible
 * to the next request and all of that disappears.
 */
export const profileRouter: Router = Router();
profileRouter.use(requireAuth);

interface OnboardingFields {
  firstName: string | null;
  lastName: string | null;
  board: string | null;
  grade: string | null;
  school: string | null;
  onboardedAt: Date | null;
}

/**
 * Everything the sign-up questionnaire asks for.
 *
 * Onboarding is "done" only when all of it is present — and once done it is
 * stamped, so a later edit (a student clearing their surname in settings) can
 * never push them back into the questionnaire.
 *
 * Teachers and admins are exempt: they have no board or grade, and their school
 * is assigned, so requiring the set would strand them in a form they cannot
 * complete.
 */
function isOnboardingComplete(user: OnboardingFields | null, role: Role): boolean {
  if (role !== 'STUDENT') return true;
  if (!user) return false;
  if (user.onboardedAt) return true;
  return Boolean(user.firstName && user.lastName && user.board && user.grade && user.school);
}

/** GET /api/v1/me/profile */
profileRouter.get(
  '/profile',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const row = await prisma.user.findUnique({ where: { id: user.id } });

    ok(res, {
      id: user.id,
      email: row?.email ?? user.email,
      firstName: row?.firstName ?? null,
      lastName: row?.lastName ?? null,
      board: row?.board ?? null,
      grade: row?.grade ?? null,
      school: row?.school ?? null,
      phone: row?.phone ?? null,
      parentEmail: row?.parentEmail ?? null,
      // The single source of truth for "show the questionnaire or not". The SPA
      // routes on this and nothing else.
      onboardingComplete: isOnboardingComplete(row, user.role),
      onboardedAt: row?.onboardedAt ?? null,
    });
  }),
);

/**
 * PUT /api/v1/me/profile — create or update the caller's own profile.
 *
 * Idempotent, so onboarding and settings share one endpoint and a retry is safe.
 */
profileRouter.put(
  '/profile',
  asyncHandler(async (req, res) => {
    const parsed = profileBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid profile fields.');

    const user = req.user!;
    const { school, ...rest } = parsed.data;

    // Board and grade are answered here once, at onboarding, and are read-only
    // afterwards. Changing an established scope re-points every scoped query the
    // student makes and has to open a new StudentScopePeriod, so it cannot be a
    // side effect of saving a surname.
    if (rest.board !== undefined || rest.grade !== undefined) {
      const current = await prisma.user.findUnique({
        where: { id: user.id },
        select: { board: true, grade: true },
      });
      const changingBoard = rest.board !== undefined && current?.board && rest.board !== current.board;
      const changingGrade = rest.grade !== undefined && current?.grade && rest.grade !== current.grade;
      if (changingBoard || changingGrade) {
        return fail(res, 409, 'Change your board or grade under Advanced in profile settings.');
      }
    }

    // Slugify on write so a comparison against a teacher's school works
    // regardless of how the student typed it ("DPS R.K. Puram").
    const schoolSlug = school !== undefined ? slugifySchool(school) : undefined;
    if (school !== undefined && school !== '' && !schoolSlug) {
      // Punctuation-only input slugifies to nothing. Rejecting it matters: a
      // silently-null school leaves onboarding permanently incomplete and
      // re-prompts the student on every sign-in.
      return fail(res, 400, 'Enter a valid school or organisation name.');
    }

    const existing = await prisma.user.findUnique({ where: { id: user.id } });

    // Judge completion on the MERGED row: onboarding sends names and school in
    // one call and board/grade in the next, and neither looks complete alone.
    const merged: OnboardingFields = {
      firstName: rest.firstName ?? existing?.firstName ?? null,
      lastName: rest.lastName ?? existing?.lastName ?? null,
      board: rest.board ?? existing?.board ?? null,
      grade: rest.grade ?? existing?.grade ?? null,
      school: school !== undefined ? (schoolSlug ?? null) : (existing?.school ?? null),
      onboardedAt: existing?.onboardedAt ?? null,
    };

    // Stamp once, never re-stamp.
    const onboardedAt =
      existing?.onboardedAt ??
      (isOnboardingComplete({ ...merged, onboardedAt: null }, user.role) ? new Date() : null);

    // Keep Better Auth's required `name` in step with the split fields, so the
    // two never disagree about what to call someone.
    const displayName =
      [merged.firstName, merged.lastName].filter(Boolean).join(' ').trim() || undefined;

    const saved = await prisma.user.update({
      where: { id: user.id },
      data: {
        ...rest,
        ...(school !== undefined ? { school: schoolSlug ?? null } : {}),
        ...(displayName ? { name: displayName } : {}),
        onboardedAt,
      },
    });

    // First time the questionnaire yields a full scope, open the period that
    // every later change will close. `createMany` with skipDuplicates is not
    // enough — the guard is a partial unique index on the open period — so this
    // checks first and relies on the index to reject a concurrent double-save.
    if (saved.board && saved.grade && !(existing?.board && existing.grade)) {
      await prisma.studentScopePeriod
        .create({
          data: {
            studentId: saved.id,
            board: saved.board,
            grade: saved.grade,
            reason: ScopeChangeReason.ONBOARDING,
          },
        })
        .catch(() => {
          // Losing the race means the period already exists, which is the
          // desired state. Onboarding must not fail over its audit trail.
        });
    }

    ok(res, {
      id: saved.id,
      firstName: saved.firstName,
      lastName: saved.lastName,
      board: saved.board,
      grade: saved.grade,
      school: saved.school,
      phone: saved.phone,
      parentEmail: saved.parentEmail,
      onboardingComplete: isOnboardingComplete(saved, user.role),
      onboardedAt: saved.onboardedAt,
    });
  }),
);

// ─────────────────────── Academic scope ───────────────────────
//
// A student's board+grade changes for two very different reasons, and the
// handling has to differ:
//
//   CORRECTION  — they mis-answered the questionnaire. The scope they are
//                 leaving was never real, and nothing was earned in it.
//   PROGRESSION — they genuinely moved on (Grade 10 CBSE this year, Grade 12
//                 next). The scope they are leaving is a year of work.
//
// Neither deletes anything. Every scoped read already filters on board+grade, so
// the previous cohort's rows simply stop matching — the student keeps their
// history and sees only what is current. The two exceptions are DailyStudyPlan
// and WeeklySheet, whose unique keys are (studentId, dayKey) and
// (studentId, weekKey): time-based and board-blind, so the outgoing scope's row
// physically occupies the incoming scope's key. Those two are cleared and
// regenerate on the next read or cron run.
//
// The reason is derived, not supplied by the client: a student with submitted
// work in the outgoing scope is progressing, and one without is correcting.

/** Has this student actually done anything in the scope they are leaving? */
async function countScopedWork(
  studentId: string,
  board: Board,
  grade: Grade,
): Promise<{ submittedPapers: number; practiceAnswers: number }> {
  const [submittedPapers, practiceAnswers] = await Promise.all([
    prisma.studentPaper.count({
      where: { studentId, status: 'submitted', paper: { board, grade } },
    }),
    prisma.practiceResult.count({ where: { studentId, board, grade } }),
  ]);
  return { submittedPapers, practiceAnswers };
}

/**
 * GET /api/v1/me/academic-scope — current scope, past periods, and what a change
 * would carry over. Powers the confirmation dialog, which should describe this
 * student's actual situation rather than a generic warning.
 */
profileRouter.get(
  '/academic-scope',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    if (user.role !== 'STUDENT') return fail(res, 403, 'Only students have a board and grade.');

    const row = await prisma.user.findUnique({
      where: { id: user.id },
      select: { board: true, grade: true },
    });
    if (!row?.board || !row.grade) {
      return fail(res, 409, 'Finish onboarding to set your board and grade first.');
    }

    const [periods, work] = await Promise.all([
      prisma.studentScopePeriod.findMany({
        where: { studentId: user.id },
        orderBy: { startedAt: 'desc' },
        select: { board: true, grade: true, reason: true, startedAt: true, endedAt: true },
      }),
      countScopedWork(user.id, row.board, row.grade),
    ]);

    ok(res, { board: row.board, grade: row.grade, periods, current: work });
  }),
);

/**
 * PATCH /api/v1/me/academic-scope — move the caller to a different board/grade.
 *
 * Self-only by construction: the id comes from the session, never the path.
 */
profileRouter.patch(
  '/academic-scope',
  rateLimit({ windowMs: 60 * 60_000, max: 5, label: 'academic-scope', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = academicScopeBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose a valid board and grade.');

    const user = req.user!;
    if (user.role !== 'STUDENT') return fail(res, 403, 'Only students have a board and grade.');

    const { board, grade } = parsed.data;
    const current = await prisma.user.findUnique({
      where: { id: user.id },
      select: { board: true, grade: true },
    });
    if (!current?.board || !current.grade) {
      return fail(res, 409, 'Finish onboarding to set your board and grade first.');
    }
    if (current.board === board && current.grade === grade) {
      return fail(res, 400, "That's already your board and grade.");
    }

    const work = await countScopedWork(user.id, current.board, current.grade);
    const reason =
      work.submittedPapers > 0 || work.practiceAnswers > 0
        ? ScopeChangeReason.PROGRESSION
        : ScopeChangeReason.CORRECTION;

    const dayKey = istDayKey();
    const weekKey = isoWeekKey();

    await prisma.$transaction(async (tx) => {
      await tx.studentScopePeriod.updateMany({
        where: { studentId: user.id, endedAt: null },
        data: { endedAt: new Date() },
      });
      await tx.studentScopePeriod.create({
        data: { studentId: user.id, board, grade, reason },
      });
      await tx.user.update({ where: { id: user.id }, data: { board, grade } });

      // The two board-blind unique keys. Deleted rather than reassigned: a plan
      // built from the outgoing syllabus is not a plan for the incoming one.
      await tx.dailyStudyPlan.deleteMany({ where: { studentId: user.id, dayKey } });
      await tx.weeklySheet.deleteMany({ where: { studentId: user.id, weekKey } });
    });

    // Re-issue the session cookie before answering.
    //
    // Better Auth caches the session — board and grade included — in a signed
    // cookie for five minutes (`session.cookieCache` in auth.ts). Every scoped
    // read goes through `req.user`, which is that cache, so without this the
    // student spends up to five minutes writing to the new scope while still
    // reading the old one: `scopeFor()` hands the previous board to the study
    // plan generator, which promptly rebuilds the row this transaction just
    // deleted, under the cohort they have left.
    //
    // This is the same failure the old codebase had with provider token claims,
    // in a new place — see the comment above `model User`.
    const refreshed = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
      query: { disableCookieCache: true },
      returnHeaders: true,
    });
    const setCookie = refreshed.headers?.getSetCookie?.() ?? [];
    if (setCookie.length > 0) res.append('Set-Cookie', setCookie);

    // No report-cache invalidation needed: the cache key carries the scope, so
    // the new cohort reads a fresh key and the old entries expire unread.
    logger.info('Academic scope changed', {
      studentId: user.id,
      from: `${current.board}/${current.grade}`,
      to: `${board}/${grade}`,
      reason,
    });

    ok(res, { board, grade, reason, archived: work });
  }),
);

/**
 * GET /api/v1/me — the session-derived account.
 *
 * Replaces the old `/auth/me`. Better Auth owns `/api/auth/*`, so the
 * application's own view of the caller lives here.
 */
profileRouter.get('/', (req, res) => {
  const user = req.user!;
  ok(res, {
    id: user.id,
    role: user.role,
    email: user.email,
    emailVerified: user.emailVerified,
    name: user.name,
    board: user.board,
    grade: user.grade,
    school: user.school,
    subject: user.subject,
  });
});
