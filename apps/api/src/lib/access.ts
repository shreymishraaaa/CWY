import type { Request } from 'express';
import { prisma, type Prisma } from '@cwy/db';
import {
  can,
  scopeOfStudentInTenant,
  staffTaughtStudentInClassroom,
  staffTeachesStudent,
  studentInClassroomNow,
} from '@cwy/core';
import type { Board, Grade } from '@cwy/config';
import { capabilityContext } from '../middleware/tenant';

/**
 * Shared authorization predicates.
 *
 * Extracted so the reports, dashboard and teacher routers cannot drift apart on
 * what "may this caller see this student" means.
 *
 * What changed with tenancy, and why it matters:
 *
 *  - `user.role === 'ADMIN'` as an all-data bypass is GONE. There is no role
 *    that reads every student on the platform. A school admin reads their own
 *    tenant; a platform operator reads a tenant only through an audited support
 *    action, which `can()` gates behind `supportAccess`.
 *  - the teacher relationship no longer comes from paper history. It comes from
 *    ClassroomEnrollment — see staffTeachesStudent() and the note in
 *    packages/core/src/students.ts about what the old rule got wrong.
 *  - every check is now scoped by tenant FIRST. An id from another workspace
 *    fails before any relationship is even considered.
 */

/** May the caller see this student's data? */
export async function canAccessStudent(req: Request, studentId: string): Promise<boolean> {
  const user = req.user;
  const tenant = req.tenant;
  const membership = req.membership;
  if (!user || !tenant || !membership) return false;

  // A student reads only themselves — and only in a workspace where they are
  // an active member, which requireTenantContext has already established.
  if (user.id === studentId) return true;

  const ctx = capabilityContext(req);

  // Whole-tenant read: school admins, and platform operators inside an audited
  // support action. Still bounded by the tenant — never "all students".
  if (can(ctx, 'read:tenant-students')) {
    const target = await prisma.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId: tenant.id, userId: studentId } },
      select: { status: true, role: true },
    });
    return target?.status === 'ACTIVE' && target.role === 'STUDENT';
  }

  // Roster read: teachers and counsellors, bounded to their own classrooms.
  if (can(ctx, 'read:assigned-students')) {
    return staffTeachesStudent(tenant.id, membership.id, studentId);
  }

  return false;
}

/**
 * May the caller see this exam session's reports?
 *
 * A sitting of a paper set for a class is that class's record:
 *   - its student reads it while they are in the class, and not after they
 *     move on — they start afresh in the new class;
 *   - a teacher of the class keeps it after the student moves on, which is
 *     what Past records opens.
 * A paper set for nobody in particular (CWY's own, practice) stays the
 * student's wherever they go.
 */
export async function canAccessPaper(req: Request, studentPaperId: string): Promise<boolean> {
  const tenant = req.tenant;
  if (!tenant) return false;

  // Loaded WITH the tenant filter rather than by bare id: a session belonging to
  // another workspace must not even be found here, or the ownership check below
  // would be evaluating a row the caller was never entitled to know exists.
  const session = await prisma.studentPaper.findFirst({
    where: { id: studentPaperId, tenantId: tenant.id },
    select: { studentId: true, paperId: true, paper: { select: { classroomId: true } } },
  });
  if (!session) return false;
  const classroomId = session.paper.classroomId;

  if (req.user?.id === session.studentId) {
    // TEMPORARY — a paper its teacher removed is gone from its students' side.
    if ((await papersRemovedByTeacher([session.paperId])).size > 0) return false;
    return !classroomId || studentInClassroomNow(tenant.id, session.studentId, classroomId);
  }
  if (await canAccessStudent(req, session.studentId)) return true;

  const membership = req.membership;
  return Boolean(
    classroomId &&
    membership &&
    can(capabilityContext(req), 'read:assigned-students') &&
    (await staffTaughtStudentInClassroom(tenant.id, membership.id, session.studentId, classroomId)),
  );
}

/**
 * The student's own board+grade scope, within the current tenant.
 *
 * Practice, scaffold, drills, diagnostic and challenge are all student-only
 * surfaces scoped to the caller's own cohort, and each had its own copy of this
 * helper. One copy, one meaning.
 */
export function studentScope(req: Request): { board: Board; grade: Grade } | null {
  const membership = req.membership;
  if (!membership || membership.role !== 'STUDENT') return null;
  return membership.board && membership.grade
    ? { board: membership.board, grade: membership.grade }
    : null;
}

/**
 * The scope a *subject* student is currently in — not the caller's.
 *
 * Student-level reports are read by the student and by their teacher, and both
 * want the same answer: the cohort that student is in today, IN THIS WORKSPACE.
 * The same person may sit a different cohort elsewhere, and a report addressed
 * to a school must state the one the school teaches.
 */
export async function scopeOfStudent(
  tenantId: string,
  studentId: string,
): Promise<{ board: Board; grade: Grade } | null> {
  return scopeOfStudentInTenant(tenantId, studentId);
}

/**
 * The id prefix of the reusable weak-areas drill paper. Drill sessions are
 * answered one question at a time through `/practice/sessions/:id/attempts`
 * and are never submitted, so they stay `in_progress` for good.
 */
export const DRILL_PAPER_PREFIX = 'drill_';

/**
 * Each question, with every question that may stand in for it at a try — its
 * similar-question group. A paper asks a group, not one question: the
 * student meets its other members at tries 2 and 3. So a question is "on" a
 * paper when any member of its group is, and the guards below withhold the
 * whole group: graded on the spot elsewhere, any member would hand over an
 * answer a try is about to ask for.
 */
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

/**
 * Is this question — or a question it stands in for at a try — in a sitting
 * the student has open (an exam, a mini test, a practice-by-topic paper)
 * anywhere in this workspace?
 *
 * The routes that grade a single answer on the spot (drills, scaffold) must
 * refuse such a question. Otherwise each one is an answer-key oracle for the
 * open paper: try the four options there, then answer the paper first time for
 * Green. Drill sittings are excluded because they are never closed; they are
 * graded by exactly the route this guards.
 */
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

/**
 * Is this one of the school's own questions, on a paper a teacher set that the
 * student has not yet sat?
 *
 * `questionInOpenSitting` covers a paper the student has OPEN. This covers the
 * one they have not opened yet — or that was set for another class: a question
 * graded on the spot with unlimited retries (a drill, the scaffold, a card
 * reattempt) yields its key, which can then be answered first time, or passed
 * to the class it was set for. Only the workspace's own questions: CWY's shared
 * bank is answerable from any workspace, so withholding it here protects nothing.
 */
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

/**
 * Of these questions, the ones whose answer must not be shown to this student
 * yet: in a sitting they have open, or one of the workspace's own questions on
 * a teacher-set paper they have not sat. The batch form of the two checks
 * above, for lists such as the task-card board.
 */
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

/** The id prefix of the per-cohort diagnostic — a placement test, not a paper to beat. */
export const DIAGNOSTIC_PAPER_PREFIX = 'diagnostic_';

/**
 * A paper a teacher set: published for a class, or spun off one as a mini test.
 * Sat once — it is the teacher's measurement, and a re-sit would overwrite the
 * reading the teacher set it to take. Defined once, so "Beat your best" and the
 * start route cannot disagree about which papers it covers.
 */
export const teacherSetPaperWhere = {
  OR: [
    { source: 'TEACHER_UPLOAD' },
    { classroomId: { not: null } },
    { mode: 'MINI_TEST' as const },
  ],
} satisfies Prisma.PaperWhereInput;

/**
 * The papers "Beat your best" offers: CWY's own full papers — past board papers
 * and mocks. Not a teacher's, not practice or a drill, not the diagnostic.
 */
export const beatYourBestPaperWhere = {
  mode: 'EXAM' as const,
  // A withdrawn past paper leaves the list; its sittings and reports remain.
  withdrawnAt: null,
  NOT: [teacherSetPaperWhere, { id: { startsWith: DIAGNOSTIC_PAPER_PREFIX } }],
} satisfies Prisma.PaperWhereInput;

// ───────────── TEMPORARY: papers a teacher removed (teacherPaperRemoval.ts) ─────────────

/**
 * TEMPORARY — a paper its teacher removed from My papers: a teacher-set paper
 * that has been withdrawn. Only that Remove withdraws one; CWY's own past
 * papers are withdrawn from the platform console, and theirs is a different
 * rule (their sittings and reports stay). Its students no longer meet it
 * anywhere — not in Assigned or homework, not in their results or reports,
 * not by reopening the exam, not as review cards. Nothing is deleted, and its
 * teachers keep their records. Taken out with the Remove button.
 */
export const removedTeacherPaperWhere = {
  AND: [teacherSetPaperWhere, { withdrawnAt: { not: null } }],
} satisfies Prisma.PaperWhereInput;

/** TEMPORARY — of these papers, the ones their teacher removed. */
export async function papersRemovedByTeacher(paperIds: readonly string[]): Promise<Set<string>> {
  if (paperIds.length === 0) return new Set();
  const removed = await prisma.paper.findMany({
    where: { id: { in: [...new Set(paperIds)] }, ...removedTeacherPaperWhere },
    select: { id: true },
  });
  return new Set(removed.map((paper) => paper.id));
}

/**
 * TEMPORARY — the questions whose review cards leave a student's board: on a
 * paper this workspace's teacher removed, and on no paper still standing that
 * the workspace can see. A mini test spun off a class paper shares its
 * questions, and removing the mini test must not take the class paper's
 * cards with it.
 */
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
