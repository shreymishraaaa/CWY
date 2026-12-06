export interface ScopeRow {
  classroomId: string;
  membershipId: string;
  subjectId: string;
  unitId: string | null;
}

const subjectKey = (row: ScopeRow) => `${row.classroomId}:${row.membershipId}:${row.subjectId}`;

export function normalizeScopeRows<T extends ScopeRow>(rows: readonly T[]): T[] {
  const whole = new Set(rows.filter((row) => row.unitId === null).map(subjectKey));
  const out = new Map<string, T>();
  for (const row of rows) {
    if (row.unitId !== null && whole.has(subjectKey(row))) continue;
    const key = `${subjectKey(row)}:${row.unitId ?? 'ALL'}`;
    if (!out.has(key)) out.set(key, row);
  }
  return [...out.values()];
}

export interface AssignmentInput {
  classroomId: string;
  subjectId: string;
  unitIds: readonly string[] | null;
}

export function expandAssignments(
  membershipId: string,
  assignments: readonly AssignmentInput[],
): ScopeRow[] {
  return assignments.flatMap((assignment): ScopeRow[] =>
    assignment.unitIds === null
      ? [{ ...pick(assignment), membershipId, unitId: null }]
      : assignment.unitIds.map((unitId) => ({ ...pick(assignment), membershipId, unitId })),
  );
}

const pick = (a: AssignmentInput) => ({ classroomId: a.classroomId, subjectId: a.subjectId });

export function mergeTeacherScope(
  existing: readonly ScopeRow[],
  incoming: readonly ScopeRow[],
  mode: 'merge' | 'replace',
): ScopeRow[] {
  return normalizeScopeRows(mode === 'replace' ? incoming : [...existing, ...incoming]);
}
