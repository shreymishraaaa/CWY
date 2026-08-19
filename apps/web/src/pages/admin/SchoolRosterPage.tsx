/**
 * School admin → Students.
 *
 * The roster: create one student, paste many, reset a password. A teacher sees
 * this page too when their school has opted in, but only their own classes —
 * the server decides which, so this component does not branch on role for
 * anything that matters.
 *
 * The password is always the school's own — typed on the single form, pasted in
 * the fourth column of an import. Nothing here generates one: the staff member
 * issuing the account is the one writing it on the slip they hand over. A reset
 * is the exception, and that one IS generated, shown once through SecretReveal
 * with no path back to it: the server hashed it and kept no plaintext.
 */
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { GRADE_LABEL, PASSWORD_MIN_LENGTH } from '@cwy/config/contracts';
import type { Board, ClassroomDTO, Grade } from '@cwy/config/contracts';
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

interface ImportResult {
  created: { row: number; name: string; loginId: string; classroomCode: string }[];
  failed: { row: number; loginId: string; error: string }[];
}

interface ImportRow {
  name: string;
  classroomCode: string;
  loginId: string;
  password: string;
}

/**
 * Parse pasted roster rows: `Name, class code, roll number, password`.
 *
 * Comma or tab separated, so a paste straight out of a spreadsheet works without
 * anyone exporting a CSV. Blank lines and an obvious header row are skipped,
 * because both are what actually arrives when someone selects a range in Excel.
 *
 * The password is the school's own, not generated. An admin pasting 400 rows has
 * already written them on the slips they are about to hand out; asking them to
 * transcribe 400 generated ones back is the step that does not happen.
 */
function parseRoster(text: string): ImportRow[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/[\t,]/).map((cell) => cell.trim()))
    .filter((cells) => cells.length >= 4 && cells.slice(0, 4).every(Boolean))
    .filter(([first]) => !/^(name|student|full name)$/i.test(first!))
    .map(([name, classroomCode, loginId, password]) => ({
      name: name!,
      classroomCode: classroomCode!,
      loginId: loginId!,
      password: password!,
    }));
}

export function SchoolRosterPage() {
  const students = useQuery({
    queryKey: ['tenant-admin', 'students'],
    queryFn: () => apiGet<StudentRow[]>('/tenant-admin/students'),
  });
  const classrooms = useQuery({
    queryKey: ['tenant-admin', 'classrooms'],
    queryFn: () => apiGet<ClassroomDTO[]>('/tenant-admin/classrooms'),
  });

  const [mode, setMode] = useState<'none' | 'one' | 'many'>('none');
  const [error, setError] = useState('');
  const [reveal, setReveal] = useState<{ identifier: string; secret: string } | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  // Single create. Board, grade and section come from the classroom — a student
  // stating a cohort that disagreed with their own class would need a rule for
  // which one wins, and nobody writes that rule down.
  const [name, setName] = useState('');
  const [loginId, setLoginId] = useState('');
  const [classroomId, setClassroomId] = useState('');
  const [password, setPassword] = useState('');

  // Bulk
  const [paste, setPaste] = useState('');

  const createStudent = useMutation({
    mutationFn: () =>
      apiPost<{ userId: string; temporaryPassword: string }>('/tenant-admin/students', {
        name: name.trim(),
        loginId: loginId.trim(),
        classroomId,
        password,
        ...(loginId.trim() ? { admissionNumber: loginId.trim() } : {}),
      }),
    onSuccess: (result) => {
      setReveal({ identifier: loginId.trim(), secret: result.temporaryPassword });
      setMode('none');
      setName('');
      setLoginId('');
      setPassword('');
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'students'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const importStudents = useMutation({
    mutationFn: () =>
      apiPost<ImportResult>('/tenant-admin/students/import', {
        students: parseRoster(paste),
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

  const passwordValid = password.length >= PASSWORD_MIN_LENGTH;

  const submitOne = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (name.trim() && loginId.trim() && classroomId && passwordValid) createStudent.mutate();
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
                These students can sign in now, with the passwords you set. Each is asked to choose
                their own the first time they use it.
              </p>
              <div style={{ overflowX: 'auto' }}>
                <table className="w-full text-sm" style={{ borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-default)' }}>
                      <th className="py-1.5 text-left font-semibold">Name</th>
                      <th className="py-1.5 text-left font-semibold">ID</th>
                      <th className="py-1.5 text-left font-semibold">Class</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importResult.created.map((row) => (
                      <tr key={row.row} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td className="py-1.5">{row.name}</td>
                        <td className="py-1.5" data-numeric="">
                          {row.loginId}
                        </td>
                        <td className="py-1.5" data-numeric="">
                          {row.classroomCode}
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
                  {classrooms.data?.map((classroom) => (
                    <option key={classroom.id} value={classroom.id}>
                      {classroom.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            {/* The same field the import's fourth column is. Set by the school,
                not generated — see the note at the top of this file. */}
            <Field
              label="Password"
              required
              hint={`At least ${PASSWORD_MIN_LENGTH} characters. Hand this to the student; they are asked to choose their own at first sign-in.`}
            >
              {({ id }) => (
                <Input
                  id={id}
                  value={password}
                  maxLength={200}
                  autoComplete="new-password"
                  invalid={password.length > 0 && !passwordValid}
                  placeholder="first-term-2026"
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </Field>

            <div>
              <Button type="submit" disabled={!passwordValid || createStudent.isPending}>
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
              hint="Name, class code, roll number, password — one student per line, separated by commas or tabs. The password is the one you hand out; the student is asked to change it at first sign-in."
            >
              {({ id }) => (
                <textarea
                  id={id}
                  data-control=""
                  rows={8}
                  value={paste}
                  placeholder={
                    'Aarav Sharma, cbse-grade-10_a, 1201, first-term-2026\n' +
                    'Diya Nair, cbse-grade-10_a, 1202, first-term-2026\n' +
                    'Kabir Singh, cbse-grade-10_b, 1203, first-term-2026'
                  }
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

            {/* The class codes an admin can type. Shown rather than described,
                because the code is the one field of the paste that cannot be
                guessed from the spreadsheet they already have. */}
            {(classrooms.data?.length ?? 0) > 0 && (
              <div className="rounded-lg border border-line px-3 py-2.5">
                <p className="mb-1.5 text-xs font-semibold text-ink">Class codes</p>
                <div className="flex flex-wrap gap-1.5">
                  {classrooms.data?.map((classroom) => (
                    <code
                      key={classroom.id}
                      className="rounded bg-paper-dim px-1.5 py-0.5 text-[11.5px] font-semibold text-forest"
                      title={classroom.name}
                    >
                      {classroom.code}
                    </code>
                  ))}
                </div>
              </div>
            )}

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
                        style={{
                          background: 'var(--bin-orange-bg)',
                          color: 'var(--bin-orange-deep)',
                        }}
                      >
                        Temporary password
                      </span>
                    )}
                    {student.credentialMode === 'SELF_MANAGED' && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{ background: 'var(--blue-bg)', color: 'var(--blue-deep)' }}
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
