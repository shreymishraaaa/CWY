import { Router } from 'express';
import { prisma, ScopeChangeReason } from '@cwy/db';
import {
  isInternalEmail,
  isoWeekKey,
  istDayKey,
  logger,
  type Board,
  type Grade,
} from '@cwy/config';
import { fromNodeHeaders } from 'better-auth/node';
import { academicScopeBody, profileBody } from '@cwy/config/contracts';
import {
  capabilitiesFor,
  classMoveStatusFor,
  listMemberships,
  listStudentHomework,
} from '@cwy/core';
import type { ClassMoveStatusDTO } from '@cwy/config/contracts';
import { auth } from '../auth';
import { requireAuth, requireTenantContext, capabilityContext } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';
import { papersRemovedByTeacher } from '../lib/access';

/**
 * The caller's own profile.
 *
 * Deliberately keyed by the session subject with no id in the path, so there is
 * no IDOR surface to get wrong — a caller can only ever read or write their own
 * profile.
 *
 * What tenancy changed here: board, grade and school were columns on `User`, so
 * a person had exactly one of each forever. Board and grade now live on the
 * student's profile FOR THE CURRENT TENANT, and school is gone entirely — the
 * workspace is the school, and it is resolved from the URL rather than typed
 * into a form. A student in two workspaces genuinely has two answers, and this
 * router returns the one for the workspace they are currently in.
 */
export const profileRouter: Router = Router();
profileRouter.use(requireAuth);

/**
 * GET /api/v1/me/class-move — a move staff made while this student was in a
 * test. Once that test is submitted, the report screen counts down to
 * `effectiveAt`; asking again after it applies the move if nothing else has,
 * so the countdown ending IS the move.
 */
profileRouter.get(
  '/class-move',
  requireTenantContext,
  rateLimit({ windowMs: 60_000, max: 60, label: 'class-move-status', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const membership = req.membership;
    if (!membership || membership.role !== 'STUDENT') {
      return ok(res, { status: 'none' } satisfies ClassMoveStatusDTO);
    }
    const status = await classMoveStatusFor(req.tenant!.id, membership.id);
    ok(
      res,
      (status.status === 'counting'
        ? { ...status, effectiveAt: status.effectiveAt.toISOString() }
        : status) satisfies ClassMoveStatusDTO,
    );
  }),
);

/**
 * Everything the sign-up questionnaire asks for.
 *
 * Onboarding is "done" only when all of it is present — and once done it is
 * stamped, so a later edit (a student clearing their surname in settings) can
 * never push them back into the questionnaire.
 *
 * Staff are exempt: they have no board or grade, so requiring the set would
 * strand them in a form they cannot complete. School-provisioned students are
 * also exempt — the staff member who created them supplied every field, so
 * showing them a questionnaire would ask them to re-enter what the school
 * already stated authoritatively.
 */
function isOnboardingComplete(input: {
  role: string;
  credentialMode: string;
  firstName: string | null;
  lastName: string | null;
  board: Board | null;
  grade: Grade | null;
  onboardedAt: Date | null;
}): boolean {
  if (input.role !== 'STUDENT') return true;
  if (input.credentialMode === 'TENANT_MANAGED') return true;
  if (input.onboardedAt) return true;
  return Boolean(input.firstName && input.lastName && input.board && input.grade);
}

/** GET /api/v1/me/profile */
profileRouter.get(
  '/profile',
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const membership = req.membership!;
    const row = await prisma.user.findUnique({ where: { id: user.id } });

    ok(res, {
      id: user.id,
      // A roster student's address is a reserved `.invalid` synthetic one. It is
      // an authentication-adapter detail, never theirs, and showing it would
      // invite them to try to receive mail at it.
      email: isInternalEmail(row?.email) ? null : (row?.email ?? user.email),
      firstName: row?.firstName ?? null,
      lastName: row?.lastName ?? null,
      board: membership.board,
      grade: membership.grade,
      phone: row?.phone ?? null,
      parentEmail: row?.parentEmail ?? null,
      // The single source of truth for "show the questionnaire or not". The SPA
      // routes on this and nothing else.
      onboardingComplete: isOnboardingComplete({
        role: membership.role,
        credentialMode: user.credentialMode,
        firstName: row?.firstName ?? null,
        lastName: row?.lastName ?? null,
        board: membership.board,
        grade: membership.grade,
        onboardedAt: row?.onboardedAt ?? null,
      }),
      onboardedAt: row?.onboardedAt ?? null,
      // A school student's name is fixed once their school enters it; a
      // self-managed B2C student owns theirs.
      canEditName: user.credentialMode === 'SELF_MANAGED',
      canEditScope: user.credentialMode === 'SELF_MANAGED',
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
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const parsed = profileBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid profile fields.');

    const user = req.user!;
    const membership = req.membership!;
    const rest = parsed.data;

    // A school-managed student's name is the school's record of them, fixed
    // once entered — the roster cannot change it either.
    if (
      user.credentialMode === 'TENANT_MANAGED' &&
      (rest.firstName !== undefined || rest.lastName !== undefined)
    ) {
      return fail(res, 403, 'Your name is kept by your school and cannot be changed here.');
    }

    // Board and grade are answered here once, at onboarding, and are read-only
    // afterwards. Changing an established scope re-points every scoped query the
    // student makes and has to open a new StudentScopePeriod, so it cannot be a
    // side effect of saving a surname.
    if (rest.board !== undefined || rest.grade !== undefined) {
      const changingBoard =
        rest.board !== undefined && membership.board && rest.board !== membership.board;
      const changingGrade =
        rest.grade !== undefined && membership.grade && rest.grade !== membership.grade;
      if (changingBoard || changingGrade) {
        return fail(res, 409, 'Change your board or grade under Advanced in profile settings.');
      }
    }

    const existing = await prisma.user.findUnique({ where: { id: user.id } });

    // Judge completion on the MERGED values: onboarding sends names in one call
    // and board/grade in the next, and neither looks complete alone.
    const mergedFirst = rest.firstName ?? existing?.firstName ?? null;
    const mergedLast = rest.lastName ?? existing?.lastName ?? null;
    const mergedBoard = rest.board ?? membership.board;
    const mergedGrade = rest.grade ?? membership.grade;

    // Stamp once, never re-stamp.
    const onboardedAt =
      existing?.onboardedAt ??
      (isOnboardingComplete({
        role: membership.role,
        credentialMode: user.credentialMode,
        firstName: mergedFirst,
        lastName: mergedLast,
        board: mergedBoard,
        grade: mergedGrade,
        onboardedAt: null,
      })
        ? new Date()
        : null);

    // Keep Better Auth's required `name` in step with the split fields, so the
    // two never disagree about what to call someone.
    const displayName = [mergedFirst, mergedLast].filter(Boolean).join(' ').trim() || undefined;

    const hadScope = Boolean(membership.board && membership.grade);
    const settingScope = Boolean(mergedBoard && mergedGrade) && !hadScope;

    const saved = await prisma.$transaction(async (tx) => {
      const updatedUser = await tx.user.update({
        where: { id: user.id },
        data: {
          firstName: rest.firstName,
          lastName: rest.lastName,
          phone: rest.phone,
          parentEmail: rest.parentEmail,
          ...(displayName ? { name: displayName } : {}),
          onboardedAt,
        },
      });

      // The academic profile belongs to the MEMBERSHIP, so answering the
      // questionnaire in the first-party tenant cannot overwrite the board and
      // grade a school assigned in theirs.
      if (membership.role === 'STUDENT' && mergedBoard && mergedGrade) {
        await tx.studentMembershipProfile.upsert({
          where: { membershipId: membership.id },
          create: {
            membershipId: membership.id,
            tenantId: req.tenant!.id,
            board: mergedBoard,
            grade: mergedGrade,
          },
          update: { board: mergedBoard, grade: mergedGrade },
        });
      }

      // First time the questionnaire yields a full scope, open the period that
      // every later change will close. A partial unique index guards against a
      // concurrent double-save creating two open periods.
      if (settingScope && mergedBoard && mergedGrade) {
        await tx.studentScopePeriod
          .create({
            data: {
              tenantId: req.tenant!.id,
              membershipId: membership.id,
              board: mergedBoard,
              grade: mergedGrade,
              reason: ScopeChangeReason.ONBOARDING,
            },
          })
          .catch(() => {
            // Losing the race means the period already exists, which is the
            // desired state. Onboarding must not fail over its audit trail.
          });
      }

      return updatedUser;
    });

    ok(res, {
      id: saved.id,
      firstName: saved.firstName,
      lastName: saved.lastName,
      board: mergedBoard,
      grade: mergedGrade,
      phone: saved.phone,
      parentEmail: saved.parentEmail,
      onboardingComplete: isOnboardingComplete({
        role: membership.role,
        credentialMode: user.credentialMode,
        firstName: saved.firstName,
        lastName: saved.lastName,
        board: mergedBoard,
        grade: mergedGrade,
        onboardedAt: saved.onboardedAt,
      }),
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
// and WeeklySheet, whose unique keys are (tenantId, studentId, dayKey) and
// (tenantId, studentId, weekKey): time-based and board-blind, so the outgoing
// scope's row physically occupies the incoming scope's key. Those two are
// cleared and regenerate on the next read or cron run.
//
// The reason is derived, not supplied by the client: a student with submitted
// work in the outgoing scope is progressing, and one without is correcting.

/** Has this student actually done anything in the scope they are leaving? */
async function countScopedWork(
  tenantId: string,
  studentId: string,
  board: Board,
  grade: Grade,
): Promise<{ submittedPapers: number; practiceAnswers: number }> {
  const [submittedPapers, practiceAnswers] = await Promise.all([
    prisma.studentPaper.count({
      where: { tenantId, studentId, status: 'submitted', paper: { board, grade } },
    }),
    prisma.practiceResult.count({ where: { tenantId, studentId, board, grade } }),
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
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const membership = req.membership!;
    if (membership.role !== 'STUDENT') {
      return fail(res, 403, 'Only students have a board and grade.');
    }
    if (!membership.board || !membership.grade) {
      return fail(res, 409, 'Finish onboarding to set your board and grade first.');
    }

    const [periods, work] = await Promise.all([
      prisma.studentScopePeriod.findMany({
        where: { membershipId: membership.id },
        orderBy: { startedAt: 'desc' },
        select: { board: true, grade: true, reason: true, startedAt: true, endedAt: true },
      }),
      countScopedWork(req.tenant!.id, req.user!.id, membership.board, membership.grade),
    ]);

    ok(res, {
      board: membership.board,
      grade: membership.grade,
      periods,
      current: work,
      // A school owns its students' academic scope. Letting a managed student
      // promote themselves would silently move them out of the cohort their
      // teacher assigns work to.
      editable: req.user!.credentialMode === 'SELF_MANAGED',
    });
  }),
);

/**
 * PATCH /api/v1/me/academic-scope — move the caller to a different board/grade.
 *
 * Self-only by construction: the id comes from the session, never the path.
 */
profileRouter.patch(
  '/academic-scope',
  requireTenantContext,
  rateLimit({ windowMs: 60 * 60_000, max: 5, label: 'academic-scope', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = academicScopeBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose a valid board and grade.');

    const user = req.user!;
    const membership = req.membership!;
    const tenantId = req.tenant!.id;
    if (membership.role !== 'STUDENT') {
      return fail(res, 403, 'Only students have a board and grade.');
    }
    // A school-managed student's cohort is the school's to set. Their teacher
    // assigns work by board and grade, so self-service promotion here would
    // remove them from their own class's assignments.
    if (user.credentialMode === 'TENANT_MANAGED') {
      return fail(res, 403, 'Ask your school to change your board or grade.');
    }

    const { board, grade } = parsed.data;
    if (!membership.board || !membership.grade) {
      return fail(res, 409, 'Finish onboarding to set your board and grade first.');
    }
    if (membership.board === board && membership.grade === grade) {
      return fail(res, 400, "That's already your board and grade.");
    }

    const work = await countScopedWork(tenantId, user.id, membership.board, membership.grade);
    const reason =
      work.submittedPapers > 0 || work.practiceAnswers > 0
        ? ScopeChangeReason.PROGRESSION
        : ScopeChangeReason.CORRECTION;

    const dayKey = istDayKey();
    const weekKey = isoWeekKey();

    await prisma.$transaction(async (tx) => {
      await tx.studentScopePeriod.updateMany({
        where: { membershipId: membership.id, endedAt: null },
        data: { endedAt: new Date() },
      });
      await tx.studentScopePeriod.create({
        data: { tenantId, membershipId: membership.id, board, grade, reason },
      });
      await tx.studentMembershipProfile.update({
        where: { membershipId: membership.id },
        data: { board, grade },
      });

      // The two board-blind unique keys. Deleted rather than reassigned: a plan
      // built from the outgoing syllabus is not a plan for the incoming one.
      // Scoped to this tenant so a change here cannot clear the plan the same
      // student has in another workspace.
      await tx.dailyStudyPlan.deleteMany({ where: { tenantId, studentId: user.id, dayKey } });
      await tx.weeklySheet.deleteMany({ where: { tenantId, studentId: user.id, weekKey } });
    });

    // Re-issue the session cookie before answering.
    //
    // Better Auth caches the session in a signed cookie for five minutes
    // (`session.cookieCache` in auth.ts). Board and grade no longer live on it —
    // they are re-read from the membership on every request — but the cookie is
    // still refreshed here so any other cached user field a caller reads
    // immediately after this write is current.
    const refreshed = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
      query: { disableCookieCache: true },
      returnHeaders: true,
    });
    const setCookie = refreshed.headers?.getSetCookie?.() ?? [];
    if (setCookie.length > 0) res.append('Set-Cookie', setCookie);

    // No report-cache invalidation needed: the cache key carries tenant and
    // scope, so the new cohort reads a fresh key and the old entries expire
    // unread.
    logger.info('Academic scope changed', {
      tenantId,
      studentId: user.id,
      from: `${membership.board}/${membership.grade}`,
      to: `${board}/${grade}`,
      reason,
    });

    ok(res, { board, grade, reason, archived: work });
  }),
);

/**
 * GET /api/v1/me/homework — the lists the caller's teachers have sent, here.
 *
 * The other half of "Send" on the teacher's homework preview, which used to
 * flip a status and reach nobody. Only SENT lists, only in this workspace, and
 * every link on them was built by the server when the list was generated.
 */
profileRouter.get(
  '/homework',
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const lists = await listStudentHomework(req.tenant!.id, req.user!.id);
    // TEMPORARY — homework on a paper its teacher removed goes with the paper.
    const removed = await papersRemovedByTeacher(lists.map((list) => list.paperId));
    ok(
      res,
      lists.filter((list) => !removed.has(list.paperId)),
    );
  }),
);

/**
 * GET /api/v1/me — the session-derived account, in the current workspace.
 *
 * Deliberately NOT behind requireTenantContext: a person with no membership in
 * the resolved tenant still needs to load this to be told so, and to see which
 * workspaces they DO belong to. It returns `membership: null` in that case
 * rather than 403ing, which is what lets the web app render a workspace chooser
 * instead of a dead end.
 */
profileRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const tenant = req.tenant ?? null;

    const [membership, memberships] = await Promise.all([
      tenant
        ? prisma.tenantMembership.findUnique({
            where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
            select: {
              id: true,
              role: true,
              status: true,
              studentProfile: { select: { board: true, grade: true } },
              classroomScope: { select: { subject: { select: { name: true } } } },
            },
          })
        : Promise.resolve(null),
      listMemberships(user.id),
    ]);

    const active = membership && membership.status === 'ACTIVE' ? membership : null;
    if (active) {
      req.membership = {
        id: active.id,
        role: active.role,
        status: active.status,
        board: active.studentProfile?.board ?? null,
        grade: active.studentProfile?.grade ?? null,
        subjects: [...new Set(active.classroomScope.map((a) => a.subject.name))],
      };
    }

    ok(res, {
      id: user.id,
      email: isInternalEmail(user.email) ? null : user.email,
      emailVerified: user.emailVerified,
      name: user.name,
      platformRole: user.platformRole,
      tenant: tenant
        ? { id: tenant.id, slug: tenant.slug, name: tenant.name, type: tenant.type }
        : null,
      membership: req.membership ?? null,
      mustChangePassword: user.mustChangePassword,
      viaDevelopmentBypass: false,
      memberships,
      // For UI gating only — hiding a button the server would refuse anyway.
      // Never the authorization itself; that is `can()` on the server.
      capabilities: capabilitiesFor(capabilityContext(req)),
    });
  }),
);
