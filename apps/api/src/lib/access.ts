import type { Request } from 'express';
import { prisma, type Prisma } from '@cwy/db';
import {
  can,
  gradeMatesOf,
  scopeOfStudentInTenant,
  staffTaughtStudentInClassroom,
  staffTeachesStudent,
  studentReachedByClassPaper,
} from '@cwy/core';
import type { Board, Grade } from '@cwy/config';
import { capabilityContext } from '../middleware/tenant';

export async function canAccessStudent(req: Request, studentId: string): Promise<boolean> {
  const user = req.user;
  const tenant = req.tenant;
  const membership = req.membership;
  if (!user || !tenant || !membership) return false;

  if (user.id === studentId) return true;

  const ctx = capabilityContext(req);

  if (can(ctx, 'read:tenant-students')) {
    const target = await prisma.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId: tenant.id, userId: studentId } },
      select: { status: true, role: true },
    });
    return target?.status === 'ACTIVE' && target.role === 'STUDENT';
  }

  if (can(ctx, 'read:assigned-students')) {
    return staffTeachesStudent(tenant.id, membership.id, studentId);
  }

  return false;
}

export async function canAccessPaper(req: Request, studentPaperId: string): Promise<boolean> {
  const tenant = req.tenant;
  if (!tenant) return false;

  const session = await prisma.studentPaper.findFirst({
    where: { id: studentPaperId, tenantId: tenant.id },
    select: { studentId: true, paperId: true, paper: { select: { classroomId: true } } },
  });
  if (!session) return false;
  const classroomId = session.paper.classroomId;

  if (req.user?.id === session.studentId) {
    if ((await papersRemovedByTeacher([session.paperId])).size > 0) return false;
    return !classroomId || studentReachedByClassPaper(tenant.id, session.studentId, classroomId);
  }
  if (await canAccessStudent(req, session.studentId)) return true;

  const membership = req.membership;
  if (!classroomId || !membership || !can(capabilityContext(req), 'read:assigned-students')) {
    return false;
  }
  for (const room of await gradeMatesOf(tenant.id, classroomId)) {
    if (await staffTaughtStudentInClassroom(tenant.id, membership.id, session.studentId, room)) {
      return true;
    }
  }
  return false;
}

export function studentScope(req: Request): { board: Board; grade: Grade } | null {
  const membership = req.membership;
  if (!membership || membership.role !== 'STUDENT') return null;
  return membership.board && membership.grade
    ? { board: membership.board, grade: membership.grade }
    : null;
}

export async function scopeOfStudent(
  tenantId: string,
  studentId: string,
): Promise<{ board: Board; grade: Grade } | null> {
  return scopeOfStudentInTenant(tenantId, studentId);
}

export const DRILL_PAPER_PREFIX = 'drill_';

async function withSimilarQuestions(questionIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map(questionIds.map((id) => [id, [id]]));
  const grouped = await prisma.question.findMany({
    where: { id: { in: questionIds }, variantGroupId: { not: null } },
    select: { id: true, variantGroupId: true },
  });
  if (grouped.length === 0) return out;
  const members = await prisma.question.findMany({
    where: { variantGroupId: { in: [...new Set(grouped.map((q) => q.variantGroupId!))] } },
    select: { id: true, variantGroupId: true },
  });
  for (const question of grouped) {
    const group = members
      .filter((m) => m.variantGroupId === question.variantGroupId)
      .map((m) => m.id);
    out.set(question.id, [...new Set([question.id, ...group])]);
  }
  return out;
}

export async function questionInOpenSitting(
  tenantId: string,
  studentId: string,
  questionId: string,
): Promise<boolean> {
  const asked = (await withSimilarQuestions([questionId])).get(questionId)!;
  const open = await prisma.studentPaper.findFirst({
    where: {
      tenantId,
      studentId,
      status: 'in_progress',
      paper: {
        questionIds: { hasSome: asked },
        NOT: { id: { startsWith: DRILL_PAPER_PREFIX } },
      },
    },
    select: { id: true },
  });
  return open !== null;
}

export async function questionOnUnsatTeacherPaper(
  tenantId: string,
  studentId: string,
  questionId: string,
): Promise<boolean> {
  const asked = (await withSimilarQuestions([questionId])).get(questionId)!;
  const paper = await prisma.paper.findFirst({
    where: {
      ...teacherSetPaperWhere,
      ownerTenantId: tenantId,
      withdrawnAt: null,
      questionIds: { hasSome: asked },
      studentPapers: { none: { tenantId, studentId, status: 'submitted' } },
    },
    select: { id: true },
  });
  if (!paper) return false;
  const question = await prisma.question.findUnique({
    where: { id: questionId },
    select: { ownerTenantId: true },
  });
  return question?.ownerTenantId === tenantId;
}

export async function questionsWithAnswerWithheld(
  tenantId: string,
  studentId: string,
  questionIds: string[],
): Promise<Set<string>> {
  if (questionIds.length === 0) return new Set();
  const groups = await withSimilarQuestions(questionIds);
  const asked = [...new Set([...groups.values()].flat())];
  const [open, unsat, owned] = await Promise.all([
    prisma.studentPaper.findMany({
      where: {
        tenantId,
        studentId,
        status: 'in_progress',
        paper: {
          questionIds: { hasSome: asked },
          NOT: { id: { startsWith: DRILL_PAPER_PREFIX } },
        },
      },
      select: { paper: { select: { questionIds: true } } },
    }),
    prisma.paper.findMany({
      where: {
        ...teacherSetPaperWhere,
        ownerTenantId: tenantId,
        withdrawnAt: null,
        questionIds: { hasSome: asked },
        studentPapers: { none: { tenantId, studentId, status: 'submitted' } },
      },
      select: { questionIds: true },
    }),
    prisma.question.findMany({
      where: { id: { in: questionIds }, ownerTenantId: tenantId },
      select: { id: true },
    }),
  ]);
  const ownIds = new Set(owned.map((q) => q.id));
  const openIds = new Set(open.flatMap((sitting) => sitting.paper.questionIds));
  const unsatIds = new Set(unsat.flatMap((paper) => paper.questionIds));
  const withheld = new Set<string>(openIds);
  for (const [id, group] of groups) {
    if (group.some((member) => openIds.has(member))) withheld.add(id);
    if (ownIds.has(id) && group.some((member) => unsatIds.has(member))) withheld.add(id);
  }
  return withheld;
}

export const DIAGNOSTIC_PAPER_PREFIX = 'diagnostic_';

export const teacherSetPaperWhere = {
  OR: [
    { source: 'TEACHER_UPLOAD' },
    { classroomId: { not: null } },
    { mode: 'MINI_TEST' as const },
  ],
} satisfies Prisma.PaperWhereInput;

export const beatYourBestPaperWhere = {
  mode: 'EXAM' as const,
  withdrawnAt: null,
  NOT: [teacherSetPaperWhere, { id: { startsWith: DIAGNOSTIC_PAPER_PREFIX } }],
} satisfies Prisma.PaperWhereInput;

export const removedTeacherPaperWhere = {
  AND: [teacherSetPaperWhere, { withdrawnAt: { not: null } }],
} satisfies Prisma.PaperWhereInput;

export async function papersRemovedByTeacher(paperIds: readonly string[]): Promise<Set<string>> {
  if (paperIds.length === 0) return new Set();
  const removed = await prisma.paper.findMany({
    where: { id: { in: [...new Set(paperIds)] }, ...removedTeacherPaperWhere },
    select: { id: true },
  });
  return new Set(removed.map((paper) => paper.id));
}

export async function questionsOfRemovedPapers(tenantId: string): Promise<string[]> {
  const removed = await prisma.paper.findMany({
    where: { ownerTenantId: tenantId, ...removedTeacherPaperWhere },
    select: { questionIds: true },
  });
  const ids = [...new Set(removed.flatMap((paper) => paper.questionIds))];
  if (ids.length === 0) return [];
  const standing = await prisma.paper.findMany({
    where: {
      questionIds: { hasSome: ids },
      OR: [{ ownerTenantId: tenantId }, { visibility: 'GLOBAL' }],
      NOT: removedTeacherPaperWhere,
    },
    select: { questionIds: true },
  });
  const kept = new Set(standing.flatMap((paper) => paper.questionIds));
  return ids.filter((id) => !kept.has(id));
}
