/**
 * School admin → Classrooms.
 *
 * A classroom is a board, a grade and — optionally — a section, and it is what
 * every other relationship hangs off: enrolment is what makes a student a
 * teacher's student, and the subject a teacher holds HERE is what decides whose
 * paper they may set and whose results they may read.
 *
 * The board and grade lists come from the school's curriculum selection, not
 * from the enums. A school that has not said it runs Class 12 cannot create a
 * Class 12 classroom, and the absence propagates from one screen rather than
 * being re-checked on each.
 *
 * The classroom CODE is shown prominently because it is not decoration: it is
 * what a roster import types in its second column.
 */
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPost, apiPut } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { GRADE_LABEL, classroomCode, classroomName } from '@cwy/config/contracts';
import type { Board, Grade, MembershipRole } from '@cwy/config/contracts';
import {
  Button,
  Card,
  Field,
  Input,
  Select,
  StudentPage,
  StudentPageHeader,
} from '@/components/ds';
import { QueryState } from '@/components/admin/QueryState';

interface ScopeRow {
  membershipId: string;
  teacherName: string;
  subjectId: string;
  subjectName: string;
  unitId: string | null;
  unitName: string | null;
}

interface ClassroomRow {
  id: string;
  code: string;
  name: string;
  board: Board;
  grade: Grade;
  section: string | null;
  academicYear: { id: string; label: string } | null;
  studentCount: number;
  teacherCount: number;
  scope: ScopeRow[];
}

interface StaffRow {
  membershipId: string;
  name: string;
  role: MembershipRole;
  status: string;
}

interface TenantSelection {
  grades: { board: Board; grade: Grade }[];
}

interface UnitNode {
  id: string;
  name: string;
}
interface SubjectNode {
  id: string;
  name: string;
  units: UnitNode[];
}
interface CurriculumTree {
  subjects: SubjectNode[];
}

export function SchoolClassroomsPage() {
  const classrooms = useQuery({
    queryKey: ['tenant-admin', 'classrooms'],
    queryFn: () => apiGet<ClassroomRow[]>('/tenant-admin/classrooms'),
  });
  const staff = useQuery({
    queryKey: ['tenant-admin', 'staff'],
    queryFn: () => apiGet<StaffRow[]>('/tenant-admin/staff'),
  });
  const selection = useQuery({
    queryKey: ['tenant-admin', 'curriculum'],
    queryFn: () => apiGet<TenantSelection>('/tenant-admin/curriculum'),
  });

  const offered = selection.data?.grades ?? [];
  const [showForm, setShowForm] = useState(false);
  const [cohort, setCohort] = useState('');
  const [section, setSection] = useState('');
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  const chosen =
    offered.find((row) => `${row.board}:${row.grade}` === cohort) ?? offered[0] ?? null;

  const createClassroom = useMutation({
    mutationFn: () =>
      apiPost<ClassroomRow>('/tenant-admin/classrooms', {
        board: chosen!.board,
        grade: chosen!.grade,
        ...(section.trim() ? { section: section.trim() } : {}),
      }),
    onSuccess: () => {
      setShowForm(false);
      setSection('');
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'classrooms'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (chosen) createClassroom.mutate();
  };

  return (
    <StudentPage>
      <StudentPageHeader
        title="Classrooms"
        subtitle="A class is a board, a grade and a section. Assign teachers their subjects here — that is what gives them their students’ work."
        action={
          <Button disabled={offered.length === 0} onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Cancel' : 'Add a classroom'}
          </Button>
        }
      />

      {error && <p className="text-sm text-danger">{error}</p>}

      {offered.length === 0 && !selection.isPending && (
        <Card title="Choose your curriculum first">
          <p className="text-sm text-ink-soft">
            A classroom needs a board and a grade this school actually runs. Tick them under
            Curriculum, then come back.
          </p>
        </Card>
      )}

      {showForm && chosen && (
        <Card title="Add a classroom">
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
            <div className="flex flex-wrap gap-3">
              <Field label="Board and grade" className="min-w-[200px] flex-1" required>
                {({ id }) => (
                  <Select
                    id={id}
                    value={`${chosen.board}:${chosen.grade}`}
                    onChange={(e) => setCohort(e.target.value)}
                  >
                    {offered.map((row) => (
                      <option key={`${row.board}:${row.grade}`} value={`${row.board}:${row.grade}`}>
                        {row.board} · Grade {GRADE_LABEL[row.grade]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Section (optional)" className="min-w-[140px] flex-1">
                {({ id }) => (
                  <Input
                    id={id}
                    value={section}
                    maxLength={20}
                    placeholder="A"
                    onChange={(e) => setSection(e.target.value)}
                  />
                )}
              </Field>
            </div>
            <p className="text-xs text-ink-soft">
              This will be{' '}
              <strong className="text-forest">
                {classroomName(chosen.board, chosen.grade, section.trim() || null)}
              </strong>
              , code{' '}
              <code className="rounded bg-paper-dim px-1 py-0.5 text-[11.5px] font-semibold text-forest">
                {classroomCode(chosen.board, chosen.grade, section.trim() || null)}
              </code>
              . The code is what a roster import names.
            </p>
            <div>
              <Button type="submit" disabled={createClassroom.isPending}>
                {createClassroom.isPending ? 'Creating…' : 'Create classroom'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <QueryState
        isPending={classrooms.isPending}
        error={classrooms.error}
        isEmpty={classrooms.data?.length === 0}
        empty={
          <p className="text-sm text-ink-soft">
            No classrooms yet. Create one, then assign a teacher their subjects — that is what gives
            a teacher access to their students’ work.
          </p>
        }
      >
        <div className="flex flex-col gap-2.5">
          {classrooms.data?.map((classroom) => (
            <Card key={classroom.id} padding="14px 16px">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-base font-bold text-forest">
                    {classroom.name}{' '}
                    <code className="ml-1 rounded bg-paper-dim px-1.5 py-0.5 text-[11.5px] font-semibold text-ink-soft">
                      {classroom.code}
                    </code>
                  </h3>
                  <p className="mt-0.5 text-xs text-ink-soft">
                    {classroom.studentCount} students · {classroom.teacherCount} teachers
                    {classroom.academicYear && ` · ${classroom.academicYear.label}`}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => setExpanded(expanded === classroom.id ? null : classroom.id)}
                >
                  {expanded === classroom.id ? 'Close' : 'Teachers'}
                </Button>
              </div>

              {expanded === classroom.id && (
                <TeacherScopeEditor
                  classroom={classroom}
                  staff={(staff.data ?? []).filter(
                    (member) =>
                      member.status === 'ACTIVE' &&
                      (member.role === 'TEACHER' || member.role === 'COUNSELLOR'),
                  )}
                  onError={setError}
                />
              )}
            </Card>
          ))}
        </div>
      </QueryState>
    </StudentPage>
  );
}

/**
 * Who teaches this class, and what.
 *
 * One row per (teacher, subject, unit). "All units" is a distinct choice rather
 * than every unit ticked — it has to keep meaning all of them when next year's
 * syllabus adds one, and an enumerated set silently would not.
 */
function TeacherScopeEditor({
  classroom,
  staff,
  onError,
}: {
  classroom: ClassroomRow;
  staff: StaffRow[];
  onError: (message: string) => void;
}) {
  const tree = useQuery({
    queryKey: ['curriculum', 'tree', classroom.board, classroom.grade, null],
    queryFn: () =>
      apiGet<CurriculumTree>(`/curriculum/tree?board=${classroom.board}&grade=${classroom.grade}`),
  });

  const [membershipId, setMembershipId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [unitId, setUnitId] = useState('');

  const subjects = tree.data?.subjects ?? [];
  const subject = subjects.find((row) => row.id === subjectId) ?? null;

  const save = useMutation({
    mutationFn: (scopes: { membershipId: string; subjectId: string; unitId: string | null }[]) =>
      apiPut(`/tenant-admin/classrooms/${classroom.id}/teachers`, { scopes }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'classrooms'] }),
    onError: (err: Error) => onError(err.message),
  });

  // Replace-in-full on every change: the list on screen IS the intended set, so
  // add and remove both send the whole thing rather than a diff the server would
  // have to reconcile against a page someone left open.
  const current = classroom.scope.map((row) => ({
    membershipId: row.membershipId,
    subjectId: row.subjectId,
    unitId: row.unitId,
  }));

  const add = () => {
    if (!membershipId || !subjectId) return;
    onError('');
    save.mutate([...current, { membershipId, subjectId, unitId: unitId || null }]);
    setUnitId('');
  };

  return (
    <div className="mt-4 flex flex-col gap-4 border-t border-line pt-4">
      {classroom.scope.length === 0 ? (
        <p className="text-sm text-ink-soft">
          Nobody teaches this class yet. A teacher sees a class only once they hold a subject in it.
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {classroom.scope.map((row) => (
            <li
              key={`${row.membershipId}:${row.subjectId}:${row.unitId ?? 'all'}`}
              className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2"
            >
              <span className="min-w-0 truncate text-[13px]">
                <strong className="font-semibold text-forest">{row.teacherName}</strong>
                <span className="text-ink-soft">
                  {' '}
                  · {row.subjectName} · {row.unitName ?? 'All units'}
                </span>
              </span>
              <button
                type="button"
                className="shrink-0 text-xs font-semibold text-danger"
                disabled={save.isPending}
                onClick={() => {
                  onError('');
                  save.mutate(
                    current.filter(
                      (each) =>
                        !(
                          each.membershipId === row.membershipId &&
                          each.subjectId === row.subjectId &&
                          each.unitId === row.unitId
                        ),
                    ),
                  );
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {staff.length === 0 ? (
        <p className="text-sm text-ink-soft">No teachers yet — add them under Staff first.</p>
      ) : (
        <div className="flex flex-wrap items-end gap-2.5">
          <Field label="Teacher" className="min-w-[160px] flex-1">
            {({ id }) => (
              <Select
                id={id}
                value={membershipId}
                onChange={(e) => setMembershipId(e.target.value)}
              >
                <option value="">Choose…</option>
                {staff.map((member) => (
                  <option key={member.membershipId} value={member.membershipId}>
                    {member.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Subject" className="min-w-[160px] flex-1">
            {({ id }) => (
              <Select
                id={id}
                value={subjectId}
                onChange={(e) => {
                  setSubjectId(e.target.value);
                  setUnitId('');
                }}
              >
                <option value="">Choose…</option>
                {subjects.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Units" className="min-w-[160px] flex-1">
            {({ id }) => (
              <Select
                id={id}
                value={unitId}
                disabled={!subject}
                onChange={(e) => setUnitId(e.target.value)}
              >
                <option value="">All units</option>
                {(subject?.units ?? []).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Button
            variant="secondary"
            disabled={!membershipId || !subjectId || save.isPending}
            onClick={add}
          >
            Assign
          </Button>
        </div>
      )}
    </div>
  );
}
