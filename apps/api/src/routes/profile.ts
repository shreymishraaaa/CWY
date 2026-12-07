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

export const profileRouter: Router = Router();
profileRouter.use(requireAuth);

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

profileRouter.get(
  '/profile',
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const membership = req.membership!;
    const row = await prisma.user.findUnique({ where: { id: user.id } });

    ok(res, {
      id: user.id,
      email: isInternalEmail(row?.email) ? null : (row?.email ?? user.email),
      firstName: row?.firstName ?? null,
      lastName: row?.lastName ?? null,
      board: membership.board,
      grade: membership.grade,
      phone: row?.phone ?? null,
      parentEmail: row?.parentEmail ?? null,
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
      canEditName: user.credentialMode === 'SELF_MANAGED',
      canEditScope: user.credentialMode === 'SELF_MANAGED',
    });
  }),
);

profileRouter.put(
  '/profile',
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const parsed = profileBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid profile fields.');

    const user = req.user!;
    const membership = req.membership!;
    const rest = parsed.data;

    if (
      user.credentialMode === 'TENANT_MANAGED' &&
      (rest.firstName !== undefined || rest.lastName !== undefined)
    ) {
      return fail(res, 403, 'Your name is kept by your school and cannot be changed here.');
    }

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

    const mergedFirst = rest.firstName ?? existing?.firstName ?? null;
    const mergedLast = rest.lastName ?? existing?.lastName ?? null;
    const mergedBoard = rest.board ?? membership.board;
    const mergedGrade = rest.grade ?? membership.grade;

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
          .catch(() => {});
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
      editable: req.user!.credentialMode === 'SELF_MANAGED',
    });
  }),
);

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

      await tx.dailyStudyPlan.deleteMany({ where: { tenantId, studentId: user.id, dayKey } });
      await tx.weeklySheet.deleteMany({ where: { tenantId, studentId: user.id, weekKey } });
    });

    const refreshed = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
      query: { disableCookieCache: true },
      returnHeaders: true,
    });
    const setCookie = refreshed.headers?.getSetCookie?.() ?? [];
    if (setCookie.length > 0) res.append('Set-Cookie', setCookie);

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

profileRouter.get(
  '/homework',
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const lists = await listStudentHomework(req.tenant!.id, req.user!.id);
    const removed = await papersRemovedByTeacher(lists.map((list) => list.paperId));
    ok(
      res,
      lists.filter((list) => !removed.has(list.paperId)),
    );
  }),
);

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
      capabilities: capabilitiesFor(capabilityContext(req)),
    });
  }),
);
