/**
 * School admin → Staff.
 *
 * Adds admins, teachers and counsellors. What a teacher teaches is decided on
 * the classroom, not here — 'teaches Mathematics' does not answer whose work
 * they may see. Staff credentials
 * are self-managed, which is why there is no "reset password" here: a school
 * admin who could reset a colleague's password could take over the account, and
 * staff accounts are the ones with authority over student data.
 */
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { MEMBERSHIP_ROLE_LABEL } from '@cwy/config/contracts';
import type { MembershipRole } from '@cwy/config/contracts';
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

interface StaffRow {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: MembershipRole;
  status: string;
  joinedAt: string;
  pendingPasswordChange: boolean;
  subjects: string[];
  classroomCount: number;
}

interface CreatedStaff {
  userId: string;
  membershipId: string;
  temporaryPassword: string | null;
}

// What this form can CREATE — not every role the list below can display. An
// existing COUNSELLOR still renders and can still have their password reset; the
// role just has no console of its own yet, so nobody makes a new one.
const STAFF_ROLES = ['TEACHER', 'SCHOOL_ADMIN'] as const;

export function SchoolStaffPage() {
  const staff = useQuery({
    queryKey: ['tenant-admin', 'staff'],
    queryFn: () => apiGet<StaffRow[]>('/tenant-admin/staff'),
  });

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<(typeof STAFF_ROLES)[number]>('TEACHER');
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ result: CreatedStaff; email: string } | null>(null);
  const [reset, setReset] = useState<{ email: string; secret: string } | null>(null);

  const createStaff = useMutation({
    mutationFn: () =>
      apiPost<CreatedStaff>('/tenant-admin/staff', {
        name: name.trim(),
        email: email.trim(),
        role,
      }),
    onSuccess: (result) => {
      setCreated({ result, email: email.trim() });
      setShowForm(false);
      setName('');
      setEmail('');
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'staff'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const setStatus = useMutation({
    mutationFn: ({ membershipId, status }: { membershipId: string; status: string }) =>
      apiPatch(`/tenant-admin/staff/${membershipId}`, { status }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'staff'] }),
    onError: (err: Error) => setError(err.message),
  });

  const resetPassword = useMutation({
    mutationFn: (member: StaffRow) =>
      apiPost<{ temporaryPassword: string }>(
        `/tenant-admin/staff/${member.membershipId}/reset-password`,
        { reason: 'Reset by a school admin' },
      ),
    onSuccess: (result, member) => {
      setReset({ email: member.email, secret: result.temporaryPassword });
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'staff'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (name.trim() && email.trim()) createStaff.mutate();
  };

  return (
    <StudentPage>
      <StudentPageHeader
        title="Staff"
        subtitle="Teachers, counsellors and admins at your school."
        action={
          <Button onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Cancel' : 'Add a staff member'}
          </Button>
        }
      />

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
              hint="Admins can manage staff, classes and the whole roster. Counsellors can see their classes but cannot author content."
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

            <div>
              <Button type="submit" disabled={createStaff.isPending}>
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
          {staff.data?.map((member) => (
            <Card key={member.membershipId} padding="13px 16px">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-bold text-ink">{member.name}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-ink-soft">
                      {MEMBERSHIP_ROLE_LABEL[member.role]}
                    </span>
                    {member.status !== 'ACTIVE' && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{ background: 'var(--bin-pink-bg)', color: 'var(--bin-pink-deep)' }}
                      >
                        {member.status === 'SUSPENDED' ? 'Suspended' : 'Left'}
                      </span>
                    )}
                    {member.pendingPasswordChange && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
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
                    {member.subjects.length > 0
                      ? ` · ${member.subjects.join(', ')}`
                      : member.role === 'TEACHER'
                        ? ' · no classes yet'
                        : ''}
                    {member.classroomCount > 0 && ` · ${member.classroomCount} classes`}
                  </p>
                </div>

                <div className="flex flex-none items-center gap-2">
                  {/* Teachers and counsellors only. A fellow admin is a peer, and the
                  endpoint refuses one — offering the button would be a dead end. */}
                  {(member.role === 'TEACHER' || member.role === 'COUNSELLOR') && (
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
                        setStatus.mutate({ membershipId: member.membershipId, status: next });
                      }
                    }}
                  >
                    {member.status === 'ACTIVE' ? 'Suspend' : 'Restore'}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </QueryState>
    </StudentPage>
  );
}
