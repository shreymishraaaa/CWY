/**
 * School admin → Students.
 *
 * The roster: create one student, paste many, reset a password. A teacher sees
 * this page too when their school has opted in, but only their own classes —
 * the server decides which, so this component does not branch on role for
 * anything that matters.
 *
 * Every temporary password is shown exactly once, through SecretReveal. There is
 * no path back to it: the server hashed it and kept no plaintext.
 */
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { BOARDS, GRADES, GRADE_LABEL } from '@cwy/config/contracts';
import type { Board, Grade } from '@cwy/config/contracts';
import { Button, Card, Field, Input, Select, StudentPage, StudentPageHeader } from '@/components/ds';
import { SecretReveal } from '@/components/admin/SecretReveal';
import { QueryState } from '@/components/admin/QueryState';

interface StudentRow {
  membershipId: string;
  userId: string;
  name: string;
  status: string;
  loginId: string | null;
  credentialMode: 'SELF_MANAGED' | 'TENANT_MANAGED';
  pendingPasswordChange: boolean;
  board: Board | null;
  grade: Grade | null;
  section: string | null;
  admissionNumber: string | null;
  rollNumber: string | null;
  activatedAt: string | null;
  classrooms: { id: string; name: string }[];
}

interface ClassroomRow {
  id: string;
  name: string;
  board: Board;
  grade: Grade;
  studentCount: number;
}

interface ImportResult {
  created: { row: number; name: string; loginId: string; temporaryPassword: string }[];
  failed: { row: number; loginId: string; error: string }[];
}

/**
 * Parse pasted roster rows.
 *
 * `Name, loginId, section?` per line — comma or tab separated, so a paste
 * straight out of a spreadsheet works without anyone exporting a CSV. Blank
 * lines and an obvious header row are skipped, because both are what actually
 * arrives when someone selects a column range in Excel.
 */
function parseRoster(text: string): { name: string; loginId: string; section?: string }[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/[\t,]/).map((cell) => cell.trim()))
    .filter((cells) => cells.length >= 2 && cells[0] && cells[1])
    .filter(([first]) => !/^(name|student|full name)$/i.test(first!))
    .map(([name, loginId, section]) => ({
      name: name!,
      loginId: loginId!,
      ...(section ? { section } : {}),
    }));
}

export function SchoolRosterPage() {
  const students = useQuery({
    queryKey: ['tenant-admin', 'students'],
    queryFn: () => apiGet<StudentRow[]>('/tenant-admin/students'),
  });
  const classrooms = useQuery({
    queryKey: ['tenant-admin', 'classrooms'],
    queryFn: () => apiGet<ClassroomRow[]>('/tenant-admin/classrooms'),
  });

  const [mode, setMode] = useState<'none' | 'one' | 'many'>('none');
  const [error, setError] = useState('');
  const [reveal, setReveal] = useState<{ identifier: string; secret: string } | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  // Single create
  const [name, setName] = useState('');
  const [loginId, setLoginId] = useState('');
  const [board, setBoard] = useState<Board>('CBSE');
  const [grade, setGrade] = useState<Grade>('TEN');
  const [section, setSection] = useState('');
  const [classroomId, setClassroomId] = useState('');

  // Bulk
  const [paste, setPaste] = useState('');
  const [bulkBoard, setBulkBoard] = useState<Board>('CBSE');
  const [bulkGrade, setBulkGrade] = useState<Grade>('TEN');
  const [bulkClassroomId, setBulkClassroomId] = useState('');

  const createStudent = useMutation({
    mutationFn: () =>
      apiPost<{ userId: string; temporaryPassword: string }>('/tenant-admin/students', {
        name: name.trim(),
        loginId: loginId.trim(),
        board,
        grade,
        ...(section.trim() ? { section: section.trim() } : {}),
        ...(loginId.trim() ? { admissionNumber: loginId.trim() } : {}),
        ...(classroomId ? { classroomId } : {}),
      }),
    onSuccess: (result) => {
      setReveal({ identifier: loginId.trim(), secret: result.temporaryPassword });
      setMode('none');
      setName('');
      setLoginId('');
      setSection('');
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'students'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const importStudents = useMutation({
    mutationFn: () =>
      apiPost<ImportResult>('/tenant-admin/students/import', {
        students: parseRoster(paste).map((row) => ({
          ...row,
          board: bulkBoard,
          grade: bulkGrade,
          admissionNumber: row.loginId,
        })),
        ...(bulkClassroomId ? { classroomId: bulkClassroomId } : {}),
      }),
    onSuccess: (result) => {
      setImportResult(result);
      setMode('none');
      setPaste('');
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'students'] });
    },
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

  const parsedRows = parseRoster(paste);

  const submitOne = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (name.trim() && loginId.trim()) createStudent.mutate();
  };

  return (
    <StudentPage>
      <StudentPageHeader
        title="Students"
        subtitle="Your school roster. Students sign in with the ID you give them here."
        action={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setMode(mode === 'many' ? 'none' : 'many')}>
              Import a list
            </Button>
            <Button onClick={() => setMode(mode === 'one' ? 'none' : 'one')}>Add a student</Button>
          </div>
        }
      />

      {reveal && (
        <SecretReveal
          title="Give these sign-in details to the student"
          identifier={reveal.identifier}
          secret={reveal.secret}
          onDismiss={() => setReveal(null)}
        />
      )}

      {importResult && (
        <Card title={`Imported ${importResult.created.length} students`}>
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

          {/* Printed once, as a table. There is no way back to these passwords,
              which is why the whole set is shown together rather than one at a
              time — an admin needs to print the lot in one go. */}
          {importResult.created.length > 0 && (
            <>
              <p className="mb-2 text-sm text-ink-soft">
                Print or copy these now — the passwords are not shown again.
              </p>
              <div style={{ overflowX: 'auto' }}>
                <table className="w-full text-sm" style={{ borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-default)' }}>
                      <th className="py-1.5 text-left font-semibold">Name</th>
                      <th className="py-1.5 text-left font-semibold">ID</th>
                      <th className="py-1.5 text-left font-semibold">Password</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importResult.created.map((row) => (
                      <tr key={row.row} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td className="py-1.5">{row.name}</td>
                        <td className="py-1.5" data-numeric="">
                          {row.loginId}
                        </td>
                        <td className="py-1.5 font-bold" data-numeric="">
                          {row.temporaryPassword}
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
                label="Roll or admission number"
                className="min-w-[180px] flex-1"
                required
                hint="What the student types to sign in. Unique within your school only."
              >
                {({ id }) => (
                  <Input
                    id={id}
                    value={loginId}
                    maxLength={64}
                    placeholder="e.g. 1234"
                    onChange={(e) => setLoginId(e.target.value)}
                  />
                )}
              </Field>
            </div>

            <div className="flex flex-wrap gap-3">
              <Field label="Board" className="min-w-[130px] flex-1">
                {({ id }) => (
                  <Select id={id} value={board} onChange={(e) => setBoard(e.target.value as Board)}>
                    {BOARDS.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Grade" className="min-w-[130px] flex-1">
                {({ id }) => (
                  <Select id={id} value={grade} onChange={(e) => setGrade(e.target.value as Grade)}>
                    {GRADES.map((value) => (
                      <option key={value} value={value}>
                        Grade {GRADE_LABEL[value]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Section" className="min-w-[110px] flex-1">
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

            <Field label="Class" hint="Teachers see the students in their own classes.">
              {({ id }) => (
                <Select id={id} value={classroomId} onChange={(e) => setClassroomId(e.target.value)}>
                  <option value="">No class yet</option>
                  {classrooms.data?.map((classroom) => (
                    <option key={classroom.id} value={classroom.id}>
                      {classroom.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            <div>
              <Button type="submit" disabled={createStudent.isPending}>
                {createStudent.isPending ? 'Adding…' : 'Add student'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {mode === 'many' && (
        <Card title="Import a list of students">
          <div className="flex flex-col gap-4">
            <Field
              label="Paste one student per line"
              hint="Name, then their roll or admission number, separated by a comma or a tab. You can paste two columns straight from a spreadsheet."
            >
              {({ id }) => (
                <textarea
                  id={id}
                  data-control=""
                  rows={8}
                  value={paste}
                  placeholder={'Aarav Sharma, 1201\nDiya Nair, 1202\nKabir Singh, 1203'}
                  onChange={(e) => setPaste(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    fontFamily: 'var(--font-mono, monospace)',
                    fontSize: 13,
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

            <div className="flex flex-wrap gap-3">
              <Field label="Board" className="min-w-[130px] flex-1">
                {({ id }) => (
                  <Select
                    id={id}
                    value={bulkBoard}
                    onChange={(e) => setBulkBoard(e.target.value as Board)}
                  >
                    {BOARDS.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Grade" className="min-w-[130px] flex-1">
                {({ id }) => (
                  <Select
                    id={id}
                    value={bulkGrade}
                    onChange={(e) => setBulkGrade(e.target.value as Grade)}
                  >
                    {GRADES.map((value) => (
                      <option key={value} value={value}>
                        Grade {GRADE_LABEL[value]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Class" className="min-w-[180px] flex-1">
                {({ id }) => (
                  <Select
                    id={id}
                    value={bulkClassroomId}
                    onChange={(e) => setBulkClassroomId(e.target.value)}
                  >
                    <option value="">No class yet</option>
                    {classrooms.data?.map((classroom) => (
                      <option key={classroom.id} value={classroom.id}>
                        {classroom.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>

            <div className="flex items-center gap-3">
              <Button
                disabled={parsedRows.length === 0 || importStudents.isPending}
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
                  Could not read any rows. Each line needs a name and an ID.
                </span>
              )}
            </div>
          </div>
        </Card>
      )}

      <QueryState
        isPending={students.isPending}
        error={students.error}
        isEmpty={students.data?.length === 0}
        empty={
          <p className="text-sm text-ink-soft">
            No students yet. Add one, or import your whole class list.
          </p>
        }
      >
      <div className="flex flex-col gap-2">
        {students.data?.map((student) => (
          <Card key={student.membershipId} padding="12px 16px">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-bold text-ink">{student.name}</span>
                  {student.loginId && (
                    <code
                      data-numeric=""
                      className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-ink-soft"
                    >
                      {student.loginId}
                    </code>
                  )}
                  {student.pendingPasswordChange && (
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={{ background: 'var(--bin-orange-bg)', color: 'var(--bin-orange-deep)' }}
                    >
                      Temporary password
                    </span>
                  )}
                  {student.credentialMode === 'SELF_MANAGED' && (
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={{ background: 'var(--bin-blue-bg)', color: 'var(--bin-blue-deep)' }}
                      title="This student manages their own password. Your school can no longer reset it."
                    >
                      Own account
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate text-xs text-ink-soft">
                  {student.board} · Grade {student.grade ? GRADE_LABEL[student.grade] : '—'}
                  {student.section && ` · Section ${student.section}`}
                  {student.classrooms.length > 0 &&
                    ` · ${student.classrooms.map((c) => c.name).join(', ')}`}
                </p>
              </div>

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
                        `Give ${student.name} a new temporary password? They will be signed out everywhere and must choose a new password to continue.`,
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
            </div>
          </Card>
        ))}
      </div>
      </QueryState>
    </StudentPage>
  );
}
