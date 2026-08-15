import { Router } from 'express';
import { prisma } from '@cwy/db';
import { slugifySchool, type Role } from '@cwy/config';
import { profileBody } from '@cwy/config/contracts';
import { requireAuth } from '../middleware/auth';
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
