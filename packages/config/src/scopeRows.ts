/**
 * The shape rules of `ClassroomTeacherScope`, as pure functions.
 *
 * Two editors write that table — the classroom card ("who teaches 10-A") and
 * the staff page ("what does Priya teach") — and they must normalize the same
 * way, or the same intent saved from two screens would leave two different sets
 * of rows. So the rule lives here once, with no database in it: both writers in
 * @cwy/core's `tenancy/classrooms.ts` call it, and so does the prototype's mock,
 * which is why it sits in @cwy/config rather than next to them.
 *
 * The rule (AGENTS.md rule 5): a null `unitId` is the whole subject. It absorbs
 * any unit row for the same teacher, classroom and subject — holding both says
 * nothing the null row does not, and the pair reads as a narrower scope than it
 * is. And rows are deduplicated HERE rather than by the unique index, which does
 * not constrain the null-unit rows at all: Postgres treats each NULL as distinct,
 * so two identical "all of Mathematics" rows would both insert and both render.
 */

export interface ScopeRow {
  classroomId: string;
  membershipId: string;
  subjectId: string;
  /** Null is the whole subject. */
  unitId: string | null;
}

const subjectKey = (row: ScopeRow) => `${row.classroomId}:${row.membershipId}:${row.subjectId}`;

/**
 * Deduplicate, and let a whole-subject row absorb that subject's unit rows.
 * Order-preserving for what survives, so a form's list does not reshuffle.
 */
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

/** The per-teacher form's shape: a subject in a class, and all of it or some units. */
export interface AssignmentInput {
  classroomId: string;
  subjectId: string;
  /** Null is the whole subject. */
  unitIds: readonly string[] | null;
}

/** One scope row per unit, or one null-unit row for the whole subject. */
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

/**
 * One teacher's rows after an edit.
 *
 * `replace` — the form sent the teacher's complete set, so it IS the answer.
 * `merge` — add to what they hold (creating a teacher who may already exist
 * here, attached from another school): existing ∪ incoming, then normalized, so
 * adding "all of Mathematics" over a held "Algebra" leaves one row, not two.
 */
export function mergeTeacherScope(
  existing: readonly ScopeRow[],
  incoming: readonly ScopeRow[],
  mode: 'merge' | 'replace',
): ScopeRow[] {
  return normalizeScopeRows(mode === 'replace' ? incoming : [...existing, ...incoming]);
}
