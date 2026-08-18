/**
 * Student display names and teacher↔student relationship checks.
 *
 * Reads from `User`, which is now the single identity table. In the old codebase
 * these names lived only in the identity provider behind an API nothing ever
 * called, so every teacher roster, report and PTM document showed a placeholder
 * id instead of a name.
 */

import { prisma } from '@cwy/db';

export function fallbackName(studentId: string): string {
  return `Student-${studentId.slice(0, 6)}`;
}

/**
 * Map of `studentId → display name` for the given ids.
 *
 * ONE query for the whole batch, deliberately: this is called from list
 * endpoints covering hundreds of students, and a per-student lookup here is
 * precisely the N+1 this function is prone to becoming.
 */
export async function resolveStudentNames(studentIds: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(studentIds)];
  const map = new Map<string, string>();
  if (unique.length === 0) return map;

  const users = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, firstName: true, lastName: true, name: true },
  });

  const byId = new Map(users.map((u) => [u.id, u]));
  for (const id of unique) {
    const user = byId.get(id);
    const full = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
    // `name` is Better Auth's required display field, so it is the natural
    // second choice before falling back to a truncated id.
    map.set(id, full || user?.name?.trim() || fallbackName(id));
  }

  return map;
}

/**
 * `teacherTeachesStudent()` used to live here.
 *
 * It answered "is this my student" with "has this student ever sat a paper I
 * created", which granted access the school never gave and withheld access it
 * did. Its replacement is `staffTeachesStudent()` in ./tenancy/roster, which
 * reads ClassroomEnrollment — an administrative fact stated by someone with the
 * authority to state it. Deliberately deleted rather than deprecated: leaving it
 * importable is how the old rule survives in whichever caller nobody migrated.
 */
