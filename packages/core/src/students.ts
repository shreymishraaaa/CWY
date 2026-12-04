import { prisma } from '@cwy/db';

export function fallbackName(studentId: string): string {
  return `Student-${studentId.slice(0, 6)}`;
}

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
    map.set(id, full || user?.name?.trim() || fallbackName(id));
  }

  return map;
}
