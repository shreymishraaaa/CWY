/**
 * School admin → Staff.
 *
 * Adds admins and teachers, and — for a teacher — what they are: a subject
 * teacher, a class teacher, or both, ticked rather than inferred. A subject
 * teacher takes subjects class by class and section by section; a class
 * teacher looks after one class. That is still stored where it always was,
 * per classroom (ClassroomTeacherScope, and the class teacher on the
 * classroom): this page and the classroom card are two views of the same rows,
 * and each teacher's "Classes" editor writes them through the same server-side
 * rules. The ticks are only the form's — what a teacher may do follows from
 * the rows, so there is no third record of it to drift.
 *
 * Accounts CWY added — the school's first admin, or one CWY put in later — are
 * marked "Added by CWY" and offer no suspend or reset: only CWY can change
 * them. The server decides that per row (`manageable`), so this page never
 * offers a button the API would refuse.
 *
 * Staff credentials are self-managed. A school admin may issue a teacher a new
 * temporary password (and is audited doing it), never a fellow admin.
 */
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost, apiPut } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { MEMBERSHIP_ROLE_LABEL } from '@cwy/config/contracts';
import type {
  ClassroomDTO,
  CurriculumSelectionDTO,
  StaffImportResultDTO,
  TenantStaffMemberDTO,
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
import { StaffImportCard, StaffImportResult } from '@/components/admin/StaffImport';
import {
  SubjectUnitsPicker,
  isCompleteSubjectUnits,
  useOfferedSubjects,
} from '@/components/admin/ClassroomsManager';
import {
  cohortKey,
  cohortsOf,
  dutiesOf,
  dutiesPayload,
  NEW_LINE,
  NO_DUTIES,
  sectionLabel,
  subjectSummary,
  type DutiesValue,
  type SubjectLine,
} from '@/lib/teacherDuties';

interface CreatedStaff {
  userId: string;
  membershipId: string;
  temporaryPassword: string | null;
}

// What this form can CREATE — not every role the list below can display. An
// existing COUNSELLOR still renders and can still have their password reset; the
// role just has no console of its own yet, so nobody makes a new one.
const STAFF_ROLES = ['TEACHER', 'SCHOOL_ADMIN'] as const;

const lineComplete = (line: SubjectLine) =>
  line.classroomIds.length > 0 && isCompleteSubjectUnits(line);

/** A ticked duty must say what it is; an unticked one says nothing. */
const dutiesComplete = (value: DutiesValue) =>
  (!value.subjectTeacher || (value.lines.length > 0 && value.lines.every(lineComplete))) &&
  (!value.classTeacher || Boolean(value.classTeacherOf));

export function SchoolStaffPage() {
  const staff = useQuery({
    queryKey: ['tenant-admin', 'staff'],
    queryFn: () => apiGet<TenantStaffMemberDTO[]>('/tenant-admin/staff'),
  });
  const classrooms = useQuery({
    queryKey: ['tenant-admin', 'classrooms'],
    queryFn: () => apiGet<ClassroomDTO[]>('/tenant-admin/classrooms'),
  });
  const selection = useQuery({
    queryKey: ['tenant-admin', 'curriculum'],
    queryFn: () => apiGet<CurriculumSelectionDTO>('/tenant-admin/curriculum'),
  });
  const offered = useMemo(() => new Set(selection.data?.chapterIds ?? []), [selection.data]);
  const rooms = classrooms.data ?? [];

  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [imported, setImported] = useState<StaffImportResultDTO | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<(typeof STAFF_ROLES)[number]>('TEACHER');
  const [duties, setDuties] = useState<DutiesValue>(NO_DUTIES);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ result: CreatedStaff; email: string } | null>(null);
  const [reset, setReset] = useState<{ email: string; secret: string } | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'staff'] });
    void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'classrooms'] });
  };

  const createStaff = useMutation({
    mutationFn: () =>
      apiPost<CreatedStaff>('/tenant-admin/staff', {
        name: name.trim(),
        email: email.trim(),
        role,
        ...(role === 'TEACHER' ? dutiesPayload(duties) : {}),
      }),
    onSuccess: (result) => {
      setCreated({ result, email: email.trim() });
      setShowForm(false);
      setName('');
      setEmail('');
      setDuties(NO_DUTIES);
      invalidate();
    },
    onError: (err: Error) => setError(err.message),
  });

  const setStatus = useMutation({
    mutationFn: ({ membershipId, status }: { membershipId: string; status: string }) =>
      apiPatch(`/tenant-admin/staff/${membershipId}`, { status }),
    onSuccess: invalidate,
    onError: (err: Error) => setError(err.message),
  });

  const resetPassword = useMutation({
    mutationFn: (member: TenantStaffMemberDTO) =>
      apiPost<{ temporaryPassword: string }>(
        `/tenant-admin/staff/${member.membershipId}/reset-password`,
        { reason: 'Reset by a school admin' },
      ),
    onSuccess: (result, member) => {
      setReset({ email: member.email, secret: result.temporaryPassword });
      invalidate();
    },
    onError: (err: Error) => setError(err.message),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (name.trim() && email.trim() && (role !== 'TEACHER' || dutiesComplete(duties))) {
      createStaff.mutate();
    }
  };

  return (
    <StudentPage>
      <StudentPageHeader
        title="Staff"
        subtitle="Teachers and admins at your school, and the classes each teacher takes."
        action={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setShowForm(false);
                setShowImport((v) => !v);
              }}
            >
              {showImport ? 'Cancel import' : 'Import a CSV'}
            </Button>
            <Button
              onClick={() => {
                setShowImport(false);
                setShowForm((v) => !v);
              }}
            >
              {showForm ? 'Cancel' : 'Add a staff member'}
            </Button>
          </div>
        }
      />

      {imported && <StaffImportResult result={imported} onDone={() => setImported(null)} />}

      {showImport && (
        <StaffImportCard
          rooms={rooms}
          offered={offered}
          onImported={(result) => {
            setImported(result);
            setShowImport(false);
            invalidate();
          }}
        />
      )}

      {reset && (
        <SecretReveal
          title="New temporary password"
          identifier={reset.email}
          secret={reset.secret}
          onDismiss={() => setReset(null)}
        />
      )}

      {created &&
        (created.result.temporaryPassword ? (
          <SecretReveal
            title="Staff member added — give them these details"
            identifier={created.email}
            secret={created.result.temporaryPassword}
            onDismiss={() => setCreated(null)}
          />
        ) : (
          // No password when an existing CWY account was attached: that person
          // already has one, and this school has no authority to change it.
          <Card padding="14px 16px">
            <p className="text-sm text-ink">
              <strong>{created.email}</strong> already has a CWY account and has been added to your
              school. They sign in with their existing password.
            </p>
            <div className="mt-3">
              <Button variant="secondary" onClick={() => setCreated(null)}>
                Got it
              </Button>
            </div>
          </Card>
        ))}

      {error && <p className="text-sm text-danger">{error}</p>}

      {showForm && (
        <Card title="Add a staff member">
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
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
              <Field label="Work email" className="min-w-[240px] flex-1" required>
                {({ id }) => (
                  <Input
                    id={id}
                    type="email"
                    value={email}
                    maxLength={255}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                )}
              </Field>
            </div>

            <Field
              label="Role"
              hint="Admins manage staff, classes and the whole roster. Teachers see the classes they take."
            >
              {({ id }) => (
                <Select
                  id={id}
                  value={role}
                  onChange={(e) => setRole(e.target.value as (typeof STAFF_ROLES)[number])}
                >
                  {STAFF_ROLES.map((value) => (
                    <option key={value} value={value}>
                      {MEMBERSHIP_ROLE_LABEL[value]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            {role === 'TEACHER' && (
              <div className="rounded-lg border border-line px-3 py-3">
                <p className="text-sm font-semibold text-ink">What they teach</p>
                <p className="mb-3 text-xs text-ink-soft">
                  Tick subject teacher, class teacher, or both. You can also leave this for later —
                  and change it here or on each classroom.
                </p>
                <TeacherDutiesFields
                  rooms={rooms}
                  offered={offered}
                  value={duties}
                  onChange={setDuties}
                />
              </div>
            )}

            <div>
              <Button
                type="submit"
                disabled={createStaff.isPending || (role === 'TEACHER' && !dutiesComplete(duties))}
              >
                {createStaff.isPending ? 'Adding…' : 'Add staff member'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <QueryState
        isPending={staff.isPending}
        error={staff.error}
        isEmpty={staff.data?.length === 0}
        empty={<p className="text-sm text-ink-soft">No staff yet.</p>}
      >
        <div className="flex flex-col gap-2.5">
          {staff.data?.map((member) => {
            const teaches = member.role === 'TEACHER' || member.role === 'COUNSELLOR';
            return (
              <Card key={member.membershipId} padding="13px 16px">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-[1_1_280px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-bold text-ink">{member.name}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-fs-11 font-semibold text-ink-soft">
                        {MEMBERSHIP_ROLE_LABEL[member.role]}
                      </span>
                      {member.assignments.length > 0 && (
                        <span
                          className="rounded-full px-2 py-0.5 text-fs-11 font-semibold"
                          style={{
                            background: 'var(--bin-blue-bg)',
                            color: 'var(--bin-blue-deep)',
                          }}
                        >
                          Subject teacher
                        </span>
                      )}
                      {member.classTeacherOf.map((room) => (
                        <span
                          key={room.id}
                          className="rounded-full px-2 py-0.5 text-fs-11 font-semibold"
                          style={{
                            background: 'var(--bin-green-bg)',
                            color: 'var(--bin-green-deep)',
                          }}
                        >
                          Class teacher · {room.name}
                        </span>
                      ))}
                      {member.provisionedByPlatform && (
                        <span
                          className="rounded-full bg-slate-100 px-2 py-0.5 text-fs-11 font-semibold text-ink-soft"
                          title="CWY created this account. Only CWY can suspend, remove or reset it."
                        >
                          Added by CWY
                        </span>
                      )}
                      {member.status !== 'ACTIVE' && (
                        <span
                          className="rounded-full px-2 py-0.5 text-fs-11 font-semibold"
                          style={{
                            background: 'var(--bin-pink-bg)',
                            color: 'var(--bin-pink-deep)',
                          }}
                        >
                          {member.status === 'SUSPENDED' ? 'Suspended' : 'Left'}
                        </span>
                      )}
                      {member.pendingPasswordChange && (
                        <span
                          className="rounded-full px-2 py-0.5 text-fs-11 font-semibold"
                          style={{
                            background: 'var(--bin-orange-bg)',
                            color: 'var(--bin-orange-deep)',
                          }}
                        >
                          Not signed in yet
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-ink-soft">
                      {member.email}
                      {member.role === 'TEACHER' &&
                        member.assignments.length === 0 &&
                        member.classTeacherOf.length === 0 &&
                        ' · no classes yet'}
                    </p>
                    {member.assignments.length > 0 && (
                      <p className="mt-0.5 text-xs text-ink-soft">
                        {subjectSummary(member.assignments)}
                      </p>
                    )}
                    {member.provisionedByPlatform && !member.manageable && (
                      <p className="mt-0.5 text-xs text-ink-faint">
                        Added by CWY — only CWY can suspend, remove or reset this account.
                      </p>
                    )}
                  </div>

                  <div className="flex flex-none items-center gap-2">
                    {teaches && member.status === 'ACTIVE' && (
                      <Button
                        variant="secondary"
                        onClick={() =>
                          setEditing(editing === member.membershipId ? null : member.membershipId)
                        }
                      >
                        {editing === member.membershipId ? 'Close' : 'Classes'}
                      </Button>
                    )}
                    {/* Teachers and counsellors only. A fellow admin is a peer, and
                    the endpoint refuses one — offering the button would be a dead
                    end. Nor on an account CWY added: that is CWY's to reset. */}
                    {teaches && member.manageable && (
                      <Button
                        variant="secondary"
                        disabled={resetPassword.isPending}
                        onClick={() => {
                          setError('');
                          if (
                            window.confirm(
                              `Reset ${member.name}'s password? They are signed out immediately and must set a new one before doing anything else.`,
                            )
                          ) {
                            resetPassword.mutate(member);
                          }
                        }}
                      >
                        Reset password
                      </Button>
                    )}
                    {member.manageable && (
                      <Button
                        variant="secondary"
                        disabled={setStatus.isPending}
                        onClick={() => {
                          const next = member.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
                          const message =
                            next === 'SUSPENDED'
                              ? `Suspend ${member.name}? They are signed out immediately and lose access to their classes. Their account and history are kept.`
                              : `Restore access for ${member.name}?`;
                          if (window.confirm(message)) {
                            setError('');
                            setStatus.mutate({ membershipId: member.membershipId, status: next });
                          }
                        }}
                      >
                        {member.status === 'ACTIVE' ? 'Suspend' : 'Restore'}
                      </Button>
                    )}
                  </div>
                </div>

                {editing === member.membershipId &&
                  // The editor folds rows into lines by class, which needs the
                  // classrooms — so it waits for them rather than guessing.
                  (classrooms.data ? (
                    <TeacherClassesEditor
                      key={member.membershipId}
                      member={member}
                      rooms={rooms}
                      offered={offered}
                      onSaved={() => {
                        setEditing(null);
                        invalidate();
                      }}
                      onError={setError}
                    />
                  ) : (
                    <p className="mt-4 text-sm text-ink-soft">Loading classes…</p>
                  ))}
              </Card>
            );
          })}
        </div>
      </QueryState>
    </StudentPage>
  );
}

/**
 * One teacher's duties, from their side — replace-in-full, like the classroom
 * card: what is on screen when they press Save is the whole answer.
 */
function TeacherClassesEditor({
  member,
  rooms,
  offered,
  onSaved,
  onError,
}: {
  member: TenantStaffMemberDTO;
  rooms: ClassroomDTO[];
  offered: ReadonlySet<string>;
  onSaved: () => void;
  onError: (message: string) => void;
}) {
  const [value, setValue] = useState<DutiesValue>(() => dutiesOf(member, rooms));
  // A counsellor cannot be a class teacher; the server refuses it, so the form
  // neither offers nor sends one.
  const mayLeadClass = member.role === 'TEACHER';
  const save = useMutation({
    mutationFn: () =>
      apiPut(
        `/tenant-admin/staff/${member.membershipId}/classes`,
        dutiesPayload(mayLeadClass ? value : { ...value, classTeacher: false }),
      ),
    onSuccess: onSaved,
    onError: (err: Error) => onError(err.message),
  });

  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
      <TeacherDutiesFields
        rooms={rooms}
        offered={offered}
        value={value}
        onChange={setValue}
        allowClassTeacher={mayLeadClass}
        self={member.membershipId}
        held={{
          subjects: member.assignments.length > 0,
          classTeacher: member.classTeacherOf.length > 0,
        }}
      />
      <div>
        <Button
          disabled={save.isPending || !dutiesComplete(value)}
          onClick={() => {
            onError('');
            save.mutate();
          }}
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}

/**
 * Subject teacher, class teacher, or both — ticked. Each tick opens what that
 * duty needs: a subject teacher's subjects, class by class and section by
 * section; a class teacher's one class. Controlled — the create form and the
 * per-teacher editor both own the value.
 *
 * What each tick grants is the server's, not this form's: a subject teacher
 * reads and sets papers in the subjects they hold, where they hold them; a
 * class teacher reads every subject in their class and looks after its roster.
 * The descriptions below say so because the admin choosing should know.
 */
function TeacherDutiesFields({
  rooms,
  offered,
  value,
  onChange,
  allowClassTeacher = true,
  self = null,
  held,
}: {
  rooms: ClassroomDTO[];
  offered: ReadonlySet<string>;
  value: DutiesValue;
  onChange: (next: DutiesValue) => void;
  allowClassTeacher?: boolean;
  /** The teacher being edited, so their own class is not "taken from" them. */
  self?: string | null;
  /** What they hold now — unticking it is a removal, and the form says so. */
  held?: { subjects: boolean; classTeacher: boolean };
}) {
  if (rooms.length === 0) {
    return (
      <p className="text-sm text-ink-soft">
        No classrooms yet — create them under Classrooms first.
      </p>
    );
  }

  const setLine = (index: number, line: SubjectLine) =>
    onChange({ ...value, lines: value.lines.map((each, i) => (i === index ? line : each)) });
  const classRoom = rooms.find((room) => room.id === value.classTeacherOf) ?? null;
  const takingFrom =
    classRoom?.classTeacher && classRoom.classTeacher.membershipId !== self
      ? classRoom.classTeacher.name
      : null;

  return (
    <div className="flex flex-col gap-3">
      <DutyToggle
        label="Subject teacher"
        detail="Sets and reads papers in the subjects they take — only in those classes and sections."
        checked={value.subjectTeacher}
        onChange={(on) =>
          onChange({
            ...value,
            subjectTeacher: on,
            lines: on && value.lines.length === 0 ? [NEW_LINE] : value.lines,
          })
        }
      >
        {value.lines.map((line, index) => (
          <SubjectLineRow
            // Index keys are right here: lines hold no state of their own.
            key={index}
            rooms={rooms}
            offered={offered}
            value={line}
            onChange={(next) => setLine(index, next)}
            onRemove={
              value.lines.length > 1
                ? () => onChange({ ...value, lines: value.lines.filter((_, i) => i !== index) })
                : undefined
            }
          />
        ))}
        <div>
          <Button
            variant="secondary"
            onClick={() => onChange({ ...value, lines: [...value.lines, NEW_LINE] })}
          >
            Add another class or subject
          </Button>
        </div>
      </DutyToggle>
      {held?.subjects && !value.subjectTeacher && (
        <p className="text-xs text-danger">Saving takes away every subject they teach now.</p>
      )}

      {allowClassTeacher && (
        <DutyToggle
          label="Class teacher"
          detail="Looks after one class: reads every subject’s work in it, adds its students, resets their passwords and moves them to another class."
          checked={value.classTeacher}
          onChange={(on) => onChange({ ...value, classTeacher: on })}
        >
          <div className="flex flex-wrap items-start gap-2.5">
            <ClassSectionSelect
              rooms={rooms}
              cohort={value.classTeacherCohort}
              classroomId={value.classTeacherOf ?? ''}
              self={self}
              onChange={(next) =>
                onChange({
                  ...value,
                  classTeacherCohort: next.cohort,
                  classTeacherOf: next.classroomId || null,
                })
              }
            />
          </div>
          {takingFrom && (
            <p className="text-xs text-ink-soft">
              {takingFrom} is this class’s class teacher now. A class has one, so saving hands it
              over.
            </p>
          )}
        </DutyToggle>
      )}
      {held?.classTeacher && !value.classTeacher && (
        <p className="text-xs text-danger">Saving means they no longer look after their class.</p>
      )}
    </div>
  );
}

function DutyToggle({
  label,
  detail,
  checked,
  onChange,
  children,
}: {
  label: string;
  detail: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-line px-3 py-2.5">
      <label className="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          className="mt-1"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>
          <span className="block text-sm font-semibold text-ink">{label}</span>
          <span className="block text-xs text-ink-soft">{detail}</span>
        </span>
      </label>
      {checked && <div className="mt-3 flex flex-col gap-3">{children}</div>}
    </div>
  );
}

/** One subject, in one or more sections of one class. */
function SubjectLineRow({
  rooms,
  offered,
  value,
  onChange,
  onRemove,
}: {
  rooms: ClassroomDTO[];
  offered: ReadonlySet<string>;
  value: SubjectLine;
  onChange: (next: SubjectLine) => void;
  onRemove?: () => void;
}) {
  const sections = rooms.filter((room) => cohortKey(room) === value.cohort);
  // Any section names the subjects: every section of a class runs its year's
  // syllabus, so the subject list does not wait for a section to be picked.
  const sample = sections[0] ?? null;
  const { subjects } = useOfferedSubjects(
    sample?.board ?? null,
    sample?.grade ?? null,
    offered,
    sample?.academicYear?.id ?? null,
  );
  const chosen = new Set(value.classroomIds);

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-line px-3 py-2.5">
      <div className="flex flex-wrap items-start gap-2.5">
        <Field label="Class" className="min-w-[180px] flex-1">
          {({ id }) => (
            <Select
              id={id}
              value={value.cohort}
              onChange={(e) => {
                const cohort = e.target.value;
                const inClass = rooms.filter((room) => cohortKey(room) === cohort);
                onChange({
                  cohort,
                  // A class with one section leaves nothing to choose.
                  classroomIds: inClass.length === 1 ? [inClass[0]!.id] : [],
                  subjectId: '',
                  unitIds: null,
                });
              }}
            >
              <option value="">Choose…</option>
              {cohortsOf(rooms).map((cohort) => (
                <option key={cohort.key} value={cohort.key}>
                  {cohort.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <fieldset className="min-w-[180px] flex-1" disabled={!sample}>
          <legend className="mb-1.5 text-fs-13 font-semibold text-ink">Sections</legend>
          {sample ? (
            <div className="flex flex-wrap gap-1.5">
              {sections.map((room) => {
                const on = chosen.has(room.id);
                return (
                  <button
                    key={room.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      onChange({
                        ...value,
                        // Kept in the classroom list's order, not click order.
                        classroomIds: sections
                          .filter((each) => (each.id === room.id ? !on : chosen.has(each.id)))
                          .map((each) => each.id),
                      })
                    }
                    className="rounded-full px-3 py-1 text-fs-13 font-semibold transition-colors"
                    style={{
                      background: on ? 'var(--brand-ink)' : 'var(--surface-card)',
                      color: on ? 'var(--paper)' : 'var(--ink)',
                      border: `1px solid ${on ? 'var(--brand-ink)' : 'var(--border-default)'}`,
                    }}
                  >
                    {sectionLabel(room)}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-ink-soft">Choose the class first.</p>
          )}
          {sample && chosen.size === 0 && (
            <p className="mt-1 text-xs text-ink-soft">Tick at least one section.</p>
          )}
        </fieldset>
        {onRemove && (
          <button
            type="button"
            className="mt-7 shrink-0 text-xs font-semibold text-danger"
            onClick={onRemove}
          >
            Remove
          </button>
        )}
      </div>
      <SubjectUnitsPicker
        subjects={subjects}
        disabled={!sample}
        value={{ subjectId: value.subjectId, unitIds: value.unitIds }}
        onChange={(next) => onChange({ ...value, ...next })}
      />
    </div>
  );
}

/** A class, then one of its sections — the class teacher's single class. */
function ClassSectionSelect({
  rooms,
  cohort,
  classroomId,
  self,
  onChange,
}: {
  rooms: ClassroomDTO[];
  cohort: string;
  classroomId: string;
  self: string | null;
  onChange: (next: { cohort: string; classroomId: string }) => void;
}) {
  const sections = rooms.filter((room) => cohortKey(room) === cohort);
  return (
    <>
      <Field label="Class" className="min-w-[180px] flex-1">
        {({ id }) => (
          <Select
            id={id}
            value={cohort}
            onChange={(e) => {
              const next = e.target.value;
              const inClass = rooms.filter((room) => cohortKey(room) === next);
              onChange({ cohort: next, classroomId: inClass.length === 1 ? inClass[0]!.id : '' });
            }}
          >
            <option value="">Choose…</option>
            {cohortsOf(rooms).map((each) => (
              <option key={each.key} value={each.key}>
                {each.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Section" className="min-w-[160px] flex-1">
        {({ id }) => (
          <Select
            id={id}
            value={classroomId}
            disabled={!cohort}
            onChange={(e) => onChange({ cohort, classroomId: e.target.value })}
          >
            <option value="">Choose…</option>
            {sections.map((room) => (
              <option key={room.id} value={room.id}>
                {sectionLabel(room)}
                {room.classTeacher && room.classTeacher.membershipId !== self
                  ? ` — taken by ${room.classTeacher.name}`
                  : ''}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </>
  );
}
