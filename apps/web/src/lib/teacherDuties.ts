/**
 * A teacher's duties as the staff form holds them, and the two translations
 * to and from what the server stores.
 *
 * The server keeps a row per (classroom, subject, unit) in
 * ClassroomTeacherScope and the class teacher on the classroom. The form says
 * it the way a school does — "subject teacher of Mathematics in 10 A and 10 B,
 * and class teacher of 10 C" — so a line here may be several rows there.
 * Kept apart from the page so both directions are tested: a fold that loses a
 * section would quietly take a class away from a teacher on their next save.
 */
import { gradeLabel } from '@cwy/config/contracts';
import type { ClassroomDTO, TeacherAssignment, TenantStaffMemberDTO } from '@cwy/config/contracts';

/** A class as the pickers name it — board and grade, before a section. */
export const cohortKey = (room: Pick<ClassroomDTO, 'board' | 'grade'>) =>
  `${room.board}:${room.grade}`;

/** The classes the school runs, in the classroom list's order, once each. */
export function cohortsOf(rooms: readonly ClassroomDTO[]): { key: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const room of rooms) {
    const key = cohortKey(room);
    if (!seen.has(key)) seen.set(key, `${room.board} · Class ${gradeLabel(room.grade)}`);
  }
  return [...seen].map(([key, label]) => ({ key, label }));
}

export const sectionLabel = (room: Pick<ClassroomDTO, 'section'>) => room.section ?? 'No section';

/**
 * One line of what a subject teacher takes: a subject, in one or more
 * sections of a class. The server keeps a row per section; a line here may be
 * several of them, so "Mathematics in 10 A, B and C" is said once.
 */
export interface SubjectLine {
  /** `board:grade` — the class, chosen before its sections. */
  cohort: string;
  classroomIds: string[];
  subjectId: string;
  /** Null is the whole subject. */
  unitIds: string[] | null;
}

/** A teacher's duties as the form holds them: either, both, or — for now — neither. */
export interface DutiesValue {
  subjectTeacher: boolean;
  lines: SubjectLine[];
  classTeacher: boolean;
  /** The class teacher's class, before its section is chosen. */
  classTeacherCohort: string;
  classTeacherOf: string | null;
}

export const NEW_LINE: SubjectLine = { cohort: '', classroomIds: [], subjectId: '', unitIds: null };

export const NO_DUTIES: DutiesValue = {
  subjectTeacher: false,
  lines: [],
  classTeacher: false,
  classTeacherCohort: '',
  classTeacherOf: null,
};

/**
 * The server's scope rows, folded back into the form's lines: one per class
 * and subject, with every section that holds the same units on that line.
 */
export function dutiesOf(
  member: Pick<TenantStaffMemberDTO, 'assignments' | 'classTeacherOf'>,
  rooms: readonly Pick<ClassroomDTO, 'id' | 'board' | 'grade'>[],
): DutiesValue {
  // (classroom, subject) → its units; null is the whole subject.
  const held = new Map<string, TeacherAssignment>();
  for (const row of member.assignments) {
    const key = `${row.classroomId}:${row.subjectId}`;
    const prior = held.get(key);
    if (!prior) {
      held.set(key, {
        classroomId: row.classroomId,
        subjectId: row.subjectId,
        unitIds: row.unitId === null ? null : [row.unitId],
      });
    } else if (prior.unitIds !== null) {
      prior.unitIds = row.unitId === null ? null : [...prior.unitIds, row.unitId];
    }
  }

  const roomById = new Map(rooms.map((room) => [room.id, room]));
  const lines = new Map<string, SubjectLine>();
  for (const each of held.values()) {
    const room = roomById.get(each.classroomId);
    const cohort = room ? cohortKey(room) : '';
    const units = each.unitIds === null ? 'ALL' : [...each.unitIds].sort().join(',');
    // A class the page does not list folds alone: grouping it under an empty
    // cohort would merge it with another unlisted class's line.
    const key = room
      ? `${cohort}|${each.subjectId}|${units}`
      : `?${each.classroomId}|${each.subjectId}`;
    const line = lines.get(key);
    if (line) line.classroomIds.push(each.classroomId);
    else {
      lines.set(key, {
        cohort,
        classroomIds: [each.classroomId],
        subjectId: each.subjectId,
        unitIds: each.unitIds,
      });
    }
  }

  const classTeacherOf = member.classTeacherOf[0]?.id ?? null;
  const classRoom = classTeacherOf ? roomById.get(classTeacherOf) : undefined;
  return {
    subjectTeacher: lines.size > 0,
    lines: [...lines.values()],
    classTeacher: classTeacherOf !== null,
    classTeacherCohort: classRoom ? cohortKey(classRoom) : '',
    classTeacherOf,
  };
}

/**
 * What the request carries: a row per section, and nothing for an unticked
 * duty — which is how unticking one takes it away.
 */
export function dutiesPayload(value: DutiesValue): {
  assignments: TeacherAssignment[];
  classTeacherOf: string | null;
} {
  return {
    assignments: value.subjectTeacher
      ? value.lines.flatMap((line) =>
          line.classroomIds.map((classroomId) => ({
            classroomId,
            subjectId: line.subjectId,
            unitIds: line.unitIds,
          })),
        )
      : [],
    classTeacherOf: value.classTeacher ? value.classTeacherOf : null,
  };
}

/** "Mathematics — CBSE Grade 10 A, CBSE Grade 10 B · Science — …" */
export function subjectSummary(rows: TenantStaffMemberDTO['assignments']): string {
  // subject → class → whether it is the whole subject there.
  const bySubject = new Map<string, Map<string, boolean>>();
  for (const row of rows) {
    const classes = bySubject.get(row.subjectName) ?? new Map<string, boolean>();
    classes.set(
      row.classroomName,
      (classes.get(row.classroomName) ?? false) || row.unitId === null,
    );
    bySubject.set(row.subjectName, classes);
  }
  return [...bySubject]
    .map(
      ([subject, classes]) =>
        `${subject} — ${[...classes]
          .map(([name, whole]) => (whole ? name : `${name} (some units)`))
          .join(', ')}`,
    )
    .join(' · ');
}
