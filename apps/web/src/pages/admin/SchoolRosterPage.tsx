/**
 * School admin → Students.
 *
 * The roster: create one student, import many from a CSV, reset a password,
 * suspend or restore access. A teacher sees
 * this page too when their school has opted in, but only their own classes —
 * the server decides which, so this component does not branch on role for
 * anything that matters.
 *
 * A student signs in with their admission number, and their first password is
 * that same number: nothing is typed, generated or handed over on a slip. They
 * choose their own at first sign-in. A reset sets it back to the admission
 * number, with the same forced change.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { gradeLabel } from '@cwy/config/contracts';
import type {
  ClassroomDTO,
  ClassroomOptionDTO,
  CreatedStudentDTO,
  MoveStudentsResultDTO,
  RosterImportResultDTO,
  TeacherYearsDTO,
  TenantStudentDTO,
  TenantStudentPageDTO,
} from '@cwy/config/contracts';
import {
  Button,
  Card,
  Field,
  Input,
  Select,
  StudentPage,
  StudentPageHeader,
} from '@/components/ds';
import { SecretReveal } from '@/components/admin/SecretReveal';
import { QueryState } from '@/components/admin/QueryState';
import { fontPx } from '@/lib/fontSize';
import { parseRoster, ROSTER_COLUMN_GUIDE, studentSample } from '@/lib/rosterImport';
import { ImportFormatGuide } from '@/components/admin/ImportFormatGuide';

type StudentRow = TenantStudentDTO;

/** One page of the roster. The server pages it; the screen asks for more. */
const ROSTER_PAGE_SIZE = 50;

/**
 * Search and class filter, both answered by the server so a school past one
 * page is searchable as a whole. The class lives in the URL (`?class=`), which
 * is how a classroom card's "Manage in Students" lands here already filtered.
 */
function useRosterFilters() {
  const [params, setParams] = useSearchParams();
  const classroomId = params.get('class') ?? '';
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  // Debounced, so a name typed letter by letter is one request, not eight.
  // Local state only — no write happens in this effect.
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const setClassroomId = (id: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (id) next.set('class', id);
        else next.delete('class');
        return next;
      },
      { replace: true },
    );
  return { search, setSearch, q, classroomId, setClassroomId };
}

function rosterUrl(q: string, classroomId: string, cursor: string | null): string {
  const params = new URLSearchParams({ limit: String(ROSTER_PAGE_SIZE) });
  if (q) params.set('q', q);
  if (classroomId) params.set('classroomId', classroomId);
  if (cursor) params.set('cursor', cursor);
  return `/tenant-admin/students?${params.toString()}`;
}

/**
 * @param console `classTeacher` when a class teacher opens it as My class in
 *                the teacher console: the server limits it to their own class,
 *                and suspending a student — an admin's call — is not offered.
 */
export function SchoolRosterPage({
  console: shownIn = 'admin',
}: {
  console?: 'admin' | 'classTeacher';
}) {
  const classTeacher = shownIn === 'classTeacher';
  const filters = useRosterFilters();
  const classrooms = useQuery({
    queryKey: ['tenant-admin', 'classrooms'],
    queryFn: () => apiGet<ClassroomDTO[]>('/tenant-admin/classrooms'),
  });
  // My class is the class they LOOK AFTER, not every class they teach a
  // subject in: only its students are theirs to edit and move. The same query
  // the console's year switcher runs, so it is one request.
  const teacherYears = useQuery({
    queryKey: ['teacher-years'],
    queryFn: () => apiGet<TeacherYearsDTO>('/teacher/years'),
    enabled: classTeacher,
  });
  const ownRooms = classTeacher
    ? (classrooms.data ?? []).filter((room) =>
        teacherYears.data?.classTeacherOf.some((mine) => mine.id === room.id),
      )
    : (classrooms.data ?? []);
  const shownClassroomId = classTeacher
    ? ownRooms.some((room) => room.id === filters.classroomId)
      ? filters.classroomId
      : (ownRooms[0]?.id ?? '')
    : filters.classroomId;
  const roster = useInfiniteQuery({
    // Under ['tenant-admin', 'students'], so every write's invalidation still
    // reaches whichever search is on screen.
    queryKey: ['tenant-admin', 'students', filters.q, shownClassroomId],
    initialPageParam: null as string | null,
    enabled: !classTeacher || Boolean(shownClassroomId),
    queryFn: ({ pageParam }) =>
      apiGet<TenantStudentPageDTO>(rosterUrl(filters.q, shownClassroomId, pageParam)),
    getNextPageParam: (last) => last.nextCursor,
  });
  const studentRows = roster.data?.pages.flatMap((page) => page.students);
  const filtering = Boolean(filters.q || (!classTeacher && shownClassroomId));

  const [mode, setMode] = useState<'none' | 'one' | 'many'>('none');
  const [error, setError] = useState('');
  const [reveal, setReveal] = useState<{ identifier: string; secret: string } | null>(null);
  const [importResult, setImportResult] = useState<RosterImportResultDTO | null>(null);

  // Single create. Board, grade and section come from the classroom — a student
  // stating a cohort that disagreed with their own class would need a rule for
  // which one wins, and nobody writes that rule down.
  const [name, setName] = useState('');
  const [admissionNumber, setAdmissionNumber] = useState('');
  const [rollNumber, setRollNumber] = useState('');
  const [classroomId, setClassroomId] = useState('');

  // Bulk
  const [paste, setPaste] = useState('');
  const parsedImport = parseRoster(paste);
  const parsedRows = parsedImport.students;

  const createStudent = useMutation({
    mutationFn: () =>
      apiPost<CreatedStudentDTO>('/tenant-admin/students', {
        name: name.trim(),
        admissionNumber: admissionNumber.trim(),
        classroomId,
        ...(rollNumber.trim() ? { rollNumber: rollNumber.trim() } : {}),
      }),
    onSuccess: (result) => {
      setReveal({ identifier: result.loginId, secret: result.temporaryPassword });
      setMode('none');
      setName('');
      setAdmissionNumber('');
      setRollNumber('');
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'students'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const importStudents = useMutation({
    mutationFn: () => {
      if (parsedImport.errors.length) throw new Error('Fix the invalid rows before importing.');
      return apiPost<RosterImportResultDTO>('/tenant-admin/students/import', {
        students: parsedRows,
      });
    },
    onSuccess: (result) => {
      setImportResult(result);
      setMode('none');
      setPaste('');
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'students'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const setStatus = useMutation({
    mutationFn: ({ membershipId, status }: { membershipId: string; status: string }) =>
      apiPatch(`/tenant-admin/students/${membershipId}/status`, { status }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'students'] }),
    onError: (err: Error) => setError(err.message),
  });

  const resetPassword = useMutation({
    mutationFn: (student: StudentRow) =>
      apiPost<{ temporaryPassword: string }>(
        `/tenant-admin/students/${student.membershipId}/reset-password`,
        {},
      ),
    onSuccess: (result, student) => {
      setReveal({ identifier: student.loginId ?? student.name, secret: result.temporaryPassword });
    },
    onError: (err: Error) => setError(err.message),
  });

  const submitOne = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (name.trim() && admissionNumber.trim() && classroomId) createStudent.mutate();
  };

  // ── Moving students and editing a roll number ──
  //
  // A class is board · grade · section, so changing a student's section and
  // moving them up a class are the same act: a move to another class. Their
  // name and admission number never change here.
  const moveTargets = useQuery({
    queryKey: ['tenant-admin', 'classrooms', 'move-targets'],
    queryFn: () => apiGet<ClassroomOptionDTO[]>('/tenant-admin/classrooms/move-targets'),
  });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkTarget, setBulkTarget] = useState('');
  const [editing, setEditing] = useState<{
    membershipId: string;
    rollNumber: string;
    classroomId: string;
  } | null>(null);
  const [notice, setNotice] = useState('');
  const targetName = (id: string) => moveTargets.data?.find((room) => room.id === id)?.name ?? '';

  const toggle = (membershipId: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(membershipId)) next.delete(membershipId);
      else next.add(membershipId);
      return next;
    });

  const afterChange = () => {
    void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'students'] });
    void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'classrooms'] });
  };

  const describeMove = (result: MoveStudentsResultDTO, classroomId: string) => {
    const parts = [
      result.moved > 0
        ? `Moved ${result.moved} student${result.moved === 1 ? '' : 's'} to ${targetName(classroomId)}.`
        : '',
      result.unchanged > 0 ? `${result.unchanged} already there.` : '',
      // Moved mid-test: they finish it first, then move two minutes after
      // submitting while their report counts it down.
      result.waiting.length > 0
        ? `${result.waiting.map((w) => `${w.name} (in “${w.paperTitle}”)`).join(', ')} will move two minutes after finishing their test.`
        : '',
    ].filter(Boolean);
    return parts.join(' ');
  };

  const moveStudents = useMutation({
    mutationFn: ({
      membershipIds,
      classroomId,
    }: {
      membershipIds: string[];
      classroomId: string;
    }) =>
      apiPost<MoveStudentsResultDTO>('/tenant-admin/students/move', { membershipIds, classroomId }),
    onSuccess: (result, { classroomId }) => {
      setNotice(describeMove(result, classroomId));
      setError(
        result.failed.length
          ? `Not moved: ${result.failed.map((f) => `${f.name ?? 'a student'} (${f.error})`).join('; ')}`
          : '',
      );
      setSelected(new Set());
      setBulkTarget('');
      afterChange();
    },
    onError: (err: Error) => setError(err.message),
  });

  const saveStudent = useMutation({
    mutationFn: async ({
      student,
      rollNumber,
      classroomId,
    }: {
      student: StudentRow;
      rollNumber: string;
      classroomId: string;
    }) => {
      const messages: string[] = [];
      if (rollNumber.trim() !== (student.rollNumber ?? '')) {
        await apiPatch(`/tenant-admin/students/${student.membershipId}`, {
          rollNumber: rollNumber.trim() || null,
        });
        messages.push(`Roll number saved for ${student.name}.`);
      }
      const current = student.classrooms[0]?.id ?? '';
      if (classroomId && classroomId !== current) {
        const result = await apiPost<MoveStudentsResultDTO>('/tenant-admin/students/move', {
          membershipIds: [student.membershipId],
          classroomId,
        });
        if (result.failed[0]) throw new Error(`${student.name}: ${result.failed[0].error}`);
        messages.push(describeMove(result, classroomId));
      }
      return messages.join(' ') || 'Nothing to change.';
    },
    onSuccess: (message) => {
      setNotice(message);
      setError('');
      setEditing(null);
      afterChange();
    },
    onError: (err: Error) => setError(err.message),
  });

  const allShown = studentRows ?? [];
  const allSelected = allShown.length > 0 && allShown.every((s) => selected.has(s.membershipId));

  return (
    <StudentPage>
      <StudentPageHeader
        title={classTeacher ? 'My class' : 'Students'}
        subtitle={
          classTeacher
            ? 'The students you look after. Edit a roll number, or move students to another class or section.'
            : 'Your school roster. Students sign in with their admission number, which is also their first password.'
        }
        action={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setMode(mode === 'many' ? 'none' : 'many')}>
              Import a CSV
            </Button>
            <Button onClick={() => setMode(mode === 'one' ? 'none' : 'one')}>Add a student</Button>
          </div>
        }
      />

      {reveal && (
        <SecretReveal
          title="Sign-in details for the student"
          identifier={reveal.identifier}
          secret={reveal.secret}
          note="Their first password is their admission number. They will be asked to choose their own, at least 12 characters with a special character, as soon as they sign in."
          onDismiss={() => setReveal(null)}
        />
      )}

      {importResult && (
        <Card
          title={`Imported ${importResult.created.length} student${importResult.created.length === 1 ? '' : 's'}`}
        >
          {importResult.failed.length > 0 && (
            <div className="mb-3">
              <p className="text-sm font-semibold text-danger">
                {importResult.failed.length} rows could not be added
              </p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {importResult.failed.map((row) => (
                  <li key={row.row} className="text-xs text-ink-soft">
                    Row {row.row} ({row.loginId}) — {row.error}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* The result distinguishes new credentials from accounts whose password was retained. */}
          {importResult.created.length > 0 && (
            <>
              <p className="mb-2 text-sm text-ink-soft">
                New students sign in with their admission number as both ID and password, and choose
                their own password at first sign-in. Returning students keep their existing password
                and history.
              </p>
              <div style={{ overflowX: 'auto' }}>
                <table className="w-full text-sm" style={{ borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-default)' }}>
                      <th className="py-1.5 text-left font-semibold">Name</th>
                      <th className="py-1.5 text-left font-semibold">Admission number</th>
                      <th className="py-1.5 text-left font-semibold">Class</th>
                      <th className="py-1.5 text-left font-semibold">Account</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importResult.created.map((row) => (
                      <tr key={row.row} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td className="py-1.5">{row.name}</td>
                        <td className="py-1.5 font-semibold" data-numeric="">
                          {row.loginId}
                        </td>
                        <td className="py-1.5" data-numeric="">
                          {row.classroomCode}
                        </td>
                        <td className="py-1.5">
                          {row.existing ? 'Existing · password unchanged' : 'New'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <div className="mt-4 flex gap-2">
            <Button variant="secondary" onClick={() => window.print()}>
              Print
            </Button>
            <Button onClick={() => setImportResult(null)}>Done</Button>
          </div>
        </Card>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}

      {mode === 'one' && (
        <Card title="Add a student">
          <form className="flex flex-col gap-4" onSubmit={submitOne} noValidate>
            <div className="flex flex-wrap gap-3">
              <Field label="Full name" className="min-w-[200px] flex-1" required>
                {({ id }) => (
                  <Input
                    id={id}
                    autoFocus
                    value={name}
                    maxLength={120}
                    onChange={(e) => setName(e.target.value)}
                  />
                )}
              </Field>
              <Field
                label="Admission number"
                className="min-w-[160px] flex-1"
                required
                hint="What they sign in with, and their first password. The same every year, and never reused for another student."
              >
                {({ id }) => (
                  <Input
                    id={id}
                    value={admissionNumber}
                    maxLength={128}
                    placeholder="e.g. 2026001"
                    onChange={(e) => setAdmissionNumber(e.target.value)}
                  />
                )}
              </Field>
              <Field
                label="Roll number"
                className="min-w-[120px] max-w-[160px]"
                hint="Optional. For class lists — not used to sign in."
              >
                {({ id }) => (
                  <Input
                    id={id}
                    value={rollNumber}
                    maxLength={64}
                    placeholder="e.g. 12"
                    onChange={(e) => setRollNumber(e.target.value)}
                  />
                )}
              </Field>
            </div>

            <Field
              label="Class"
              required
              hint="The class sets the student’s board, grade and section, and is what gives their teachers access."
            >
              {({ id }) => (
                <Select
                  id={id}
                  value={classroomId}
                  onChange={(e) => setClassroomId(e.target.value)}
                >
                  <option value="">Choose a class…</option>
                  {ownRooms.map((classroom) => (
                    <option key={classroom.id} value={classroom.id}>
                      {classroom.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            <div>
              <Button
                type="submit"
                disabled={
                  !name.trim() || !admissionNumber.trim() || !classroomId || createStudent.isPending
                }
              >
                {createStudent.isPending ? 'Adding…' : 'Add student'}
              </Button>
              <p className="mt-2 text-xs text-ink-soft">
                They sign in with their admission number, use it as their first password, and choose
                their own straight after.
              </p>
            </div>
          </form>
        </Card>
      )}

      {mode === 'many' && (
        <Card title="Import a list of students">
          <p className="mb-4 text-sm text-ink-soft">
            One row per student: their admission number is their sign-in ID and their first
            password. After starting a new year, a school admin can import returning students with
            the same admission number and name into their new class; their password and history stay
            the same. Never reuse an admission number for another student.
          </p>
          <div className="flex flex-col gap-4">
            <ImportFormatGuide
              columns={ROSTER_COLUMN_GUIDE}
              sampleFileName="student-import-sample.csv"
              sample={() => studentSample(ownRooms.map((classroom) => classroom.code) ?? [])}
              rowNoun="student"
            />
            {/* The file is read here, in the browser, into the same box a paste
                fills — so a CSV and a paste go through one parser, and the admin
                sees exactly the rows that will be sent before sending them. */}
            <div className="flex flex-wrap items-center gap-2">
              <label className="cursor-pointer">
                <span className="inline-flex rounded-[var(--control-radius)] border border-line px-3 py-1.5 text-sm font-semibold text-ink">
                  Choose a CSV file
                </span>
                <input
                  type="file"
                  accept=".csv,text/csv,.txt,text/plain"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (!file) return;
                    setError('');
                    file
                      .text()
                      .then(setPaste)
                      .catch(() => setError('Could not read that file.'));
                  }}
                />
              </label>
              <span className="text-xs text-ink-soft">
                The header row is optional. Nothing is sent until you press Import.
              </span>
            </div>

            <Field
              label="Or paste one student per line"
              hint="Name, class code, admission number, and optionally roll number — one student per line, separated by commas or tabs. A new student’s first password is their admission number; existing passwords are unchanged."
            >
              {({ id }) => (
                <textarea
                  id={id}
                  data-control=""
                  rows={8}
                  value={paste}
                  placeholder={
                    'Aarav Sharma, cbse-grade-10_a, 2026001, 1\n' +
                    'Diya Nair, cbse-grade-10_a, 2026002, 2\n' +
                    'Kabir Singh, cbse-grade-10_b, 2026003'
                  }
                  onChange={(e) => setPaste(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    fontFamily: 'var(--font-mono, monospace)',
                    fontSize: fontPx(13),
                    color: 'var(--text-body)',
                    background: 'var(--surface-card)',
                    border: '1px solid var(--border-default)',
                    borderRadius: 'var(--control-radius)',
                    outline: 'none',
                    resize: 'vertical',
                  }}
                />
              )}
            </Field>

            {/* The class codes an admin can type. Shown rather than described,
                because the code is the one field of the paste that cannot be
                guessed from the spreadsheet they already have. */}
            {ownRooms.length > 0 && (
              <div className="rounded-lg border border-line px-3 py-2.5">
                <p className="mb-1.5 text-xs font-semibold text-ink">Class codes</p>
                <div className="flex flex-wrap gap-1.5">
                  {ownRooms.map((classroom) => (
                    <code
                      key={classroom.id}
                      className="rounded bg-paper-dim px-1.5 py-0.5 text-fs-11.5 font-semibold text-forest"
                      title={classroom.name}
                    >
                      {classroom.code}
                    </code>
                  ))}
                </div>
              </div>
            )}

            {parsedImport.errors.length > 0 && (
              <div role="alert" className="text-sm text-danger">
                <p>Fix these rows before importing. No rows have been submitted.</p>
                <ul className="mt-1 list-disc pl-5">
                  {parsedImport.errors.map((message, index) => (
                    <li key={index}>{message}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex items-center gap-3">
              <Button
                disabled={
                  parsedRows.length === 0 ||
                  parsedImport.errors.length > 0 ||
                  importStudents.isPending
                }
                onClick={() => {
                  setError('');
                  importStudents.mutate();
                }}
              >
                {importStudents.isPending
                  ? 'Importing…'
                  : `Import ${parsedRows.length} student${parsedRows.length === 1 ? '' : 's'}`}
              </Button>
              {paste.trim() && parsedRows.length === 0 && (
                <span className="text-sm text-danger">
                  Could not read any rows. Each line needs a name, a class code and an admission
                  number.
                </span>
              )}
            </div>
          </div>
        </Card>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Search" className="min-w-[220px] flex-[2]">
          {({ id }) => (
            <Input
              id={id}
              type="search"
              value={filters.search}
              maxLength={120}
              placeholder="Name or admission number"
              onChange={(e) => filters.setSearch(e.target.value)}
            />
          )}
        </Field>
        <Field label="Class" className="min-w-[180px] flex-1">
          {({ id }) => (
            <Select
              id={id}
              value={shownClassroomId}
              onChange={(e) => filters.setClassroomId(e.target.value)}
            >
              {!classTeacher && <option value="">All classes</option>}
              {ownRooms.map((classroom) => (
                <option key={classroom.id} value={classroom.id}>
                  {classroom.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <QueryState
        isPending={roster.isPending}
        error={roster.error}
        isEmpty={studentRows?.length === 0}
        empty={
          <p className="text-sm text-ink-soft">
            {filtering
              ? 'No students match. Check the spelling, or clear the class filter.'
              : 'No students yet. Add one, or import your whole class list.'}
          </p>
        }
      >
        {notice && (
          <p role="status" className="text-sm font-semibold text-forest">
            {notice}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-ink-soft">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={() =>
                setSelected(allSelected ? new Set() : new Set(allShown.map((s) => s.membershipId)))
              }
            />
            {studentRows?.length ?? 0} student{studentRows?.length === 1 ? '' : 's'}
            {roster.hasNextPage ? ' shown — more below' : filtering ? ' match' : ''}
          </label>
          {/* Moving many at once is how a whole class goes up a grade, or a
              section is split: filter by class, select all, move. */}
          {selected.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-paper-sunk px-3 py-2">
              <span className="text-sm font-semibold text-ink">{selected.size} selected</span>
              <Select
                aria-label="Move the selected students to"
                value={bulkTarget}
                onChange={(e) => setBulkTarget(e.target.value)}
              >
                <option value="">Move to class…</option>
                {moveTargets.data?.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </Select>
              <Button
                disabled={!bulkTarget || moveStudents.isPending}
                onClick={() => {
                  if (
                    window.confirm(
                      `Move ${selected.size} student${selected.size === 1 ? '' : 's'} to ${targetName(bulkTarget)}? Their results stay with their old class’s teachers; they start afresh in the new class.`,
                    )
                  ) {
                    setNotice('');
                    moveStudents.mutate({ membershipIds: [...selected], classroomId: bulkTarget });
                  }
                }}
              >
                {moveStudents.isPending ? 'Moving…' : 'Move'}
              </Button>
              <Button variant="secondary" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
            </div>
          )}
        </div>
        <div className="flex flex-col gap-2">
          {studentRows?.map((student) => (
            <Card key={student.membershipId} padding="12px 16px">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <input
                    type="checkbox"
                    className="mt-1"
                    aria-label={`Select ${student.name}`}
                    checked={selected.has(student.membershipId)}
                    onChange={() => toggle(student.membershipId)}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-bold text-ink">{student.name}</span>
                      {student.loginId && (
                        <code
                          data-numeric=""
                          className="rounded bg-slate-100 px-1.5 py-0.5 text-fs-11 font-semibold text-ink-soft"
                        >
                          {student.loginId}
                        </code>
                      )}
                      {student.status !== 'ACTIVE' && (
                        <span
                          className="rounded-full px-2 py-0.5 text-fs-11 font-semibold"
                          style={{
                            background: 'var(--bin-pink-bg)',
                            color: 'var(--bin-pink-deep)',
                          }}
                        >
                          {student.status === 'SUSPENDED' ? 'Suspended' : 'Left'}
                        </span>
                      )}
                      {student.pendingPasswordChange && (
                        <span
                          className="rounded-full px-2 py-0.5 text-fs-11 font-semibold"
                          style={{
                            background: 'var(--bin-orange-bg)',
                            color: 'var(--bin-orange-deep)',
                          }}
                        >
                          Temporary password
                        </span>
                      )}
                      {student.pendingMove && (
                        <span
                          className="rounded-full px-2 py-0.5 text-fs-11 font-semibold"
                          style={{ background: 'var(--blue-bg)', color: 'var(--blue-deep)' }}
                          title="Moved while taking a test: they finish it, then move two minutes after submitting."
                        >
                          {student.pendingMove.effectiveAt
                            ? `Moving to ${student.pendingMove.classroomName} shortly`
                            : `Moving to ${student.pendingMove.classroomName} after their test`}
                        </span>
                      )}
                      {student.credentialMode === 'SELF_MANAGED' && (
                        <span
                          className="rounded-full px-2 py-0.5 text-fs-11 font-semibold"
                          style={{ background: 'var(--blue-bg)', color: 'var(--blue-deep)' }}
                          title="This student manages their own password. Your school can no longer reset it."
                        >
                          Own account
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-ink-soft">
                      {student.board} · Grade {student.grade ? gradeLabel(student.grade) : '—'}
                      {student.section && ` · Section ${student.section}`}
                      {student.classrooms.length > 0 &&
                        ` · ${student.classrooms.map((c) => c.name).join(', ')}`}
                      {student.rollNumber && ` · Roll ${student.rollNumber}`}
                    </p>
                  </div>
                </div>

                <div className="flex flex-none items-center gap-2">
                  <Button
                    variant="secondary"
                    onClick={() =>
                      setEditing(
                        editing?.membershipId === student.membershipId
                          ? null
                          : {
                              membershipId: student.membershipId,
                              rollNumber: student.rollNumber ?? '',
                              classroomId: student.classrooms[0]?.id ?? '',
                            },
                      )
                    }
                  >
                    Edit
                  </Button>
                  {/* Only school-managed credentials can be reset from here. A
                  student who converted to their own account is beyond the
                  school's reach by design, and the button says so. */}
                  {student.credentialMode === 'TENANT_MANAGED' ? (
                    <Button
                      variant="secondary"
                      disabled={resetPassword.isPending}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Reset ${student.name}'s password to their admission number? They will be signed out everywhere and must choose a new password to continue.`,
                          )
                        ) {
                          setError('');
                          resetPassword.mutate(student);
                        }
                      }}
                    >
                      Reset password
                    </Button>
                  ) : (
                    <span className="text-xs text-ink-faint">Self-managed</span>
                  )}
                  {!classTeacher && (
                    <Button
                      variant="secondary"
                      disabled={setStatus.isPending}
                      onClick={() => {
                        const next = student.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
                        const message =
                          next === 'SUSPENDED'
                            ? `Suspend ${student.name}? They are signed out immediately and cannot sign in until restored. Their results are kept.`
                            : `Restore access for ${student.name}?`;
                        if (window.confirm(message)) {
                          setError('');
                          setStatus.mutate({ membershipId: student.membershipId, status: next });
                        }
                      }}
                    >
                      {student.status === 'ACTIVE' ? 'Suspend' : 'Restore'}
                    </Button>
                  )}
                </div>
              </div>

              {editing?.membershipId === student.membershipId && (
                <form
                  className="mt-3 flex flex-col gap-3 border-t border-line pt-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setNotice('');
                    saveStudent.mutate({
                      student,
                      rollNumber: editing.rollNumber,
                      classroomId: editing.classroomId,
                    });
                  }}
                >
                  {/* Fixed once entered: the admission number is how they sign
                      in, and every report keeps naming the same child. */}
                  <p className="text-xs text-ink-soft">
                    <span className="font-semibold text-ink">{student.name}</span>
                    {student.loginId && <> · admission number {student.loginId}</>} — these stay as
                    entered and cannot be changed.
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <Field label="Roll number" className="min-w-[120px] max-w-[160px]">
                      {({ id }) => (
                        <Input
                          id={id}
                          value={editing.rollNumber}
                          maxLength={64}
                          onChange={(e) => setEditing({ ...editing, rollNumber: e.target.value })}
                        />
                      )}
                    </Field>
                    <Field
                      label="Class and section"
                      className="min-w-[200px] flex-1"
                      hint="Moving them ends their place in their current class. Its results stay with its teachers."
                    >
                      {({ id }) => (
                        <Select
                          id={id}
                          value={editing.classroomId}
                          onChange={(e) => setEditing({ ...editing, classroomId: e.target.value })}
                        >
                          {!editing.classroomId && <option value="">No class</option>}
                          {moveTargets.data?.map((room) => (
                            <option key={room.id} value={room.id}>
                              {room.name}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" disabled={saveStudent.isPending}>
                      {saveStudent.isPending ? 'Saving…' : 'Save'}
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </Card>
          ))}
        </div>
        {roster.hasNextPage && (
          <div>
            <Button
              variant="secondary"
              disabled={roster.isFetchingNextPage}
              onClick={() => void roster.fetchNextPage()}
            >
              {roster.isFetchingNextPage ? 'Loading…' : 'Show more students'}
            </Button>
          </div>
        )}
      </QueryState>
    </StudentPage>
  );
}
