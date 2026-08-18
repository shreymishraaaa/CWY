/**
 * The platform console (/admin/operators) — CWY's own staff.
 *
 * Super-admin only, and it can only ever create a PLATFORM_ADMIN. There is
 * exactly one super admin and it comes from the environment, reconciled into
 * Better Auth on every API startup — a screen that could mint another would
 * defeat the point of keeping that credential out of the database.
 *
 * The bootstrap identity therefore appears here as read-only. Disabling it from
 * a UI would be undone by the next restart, and could lock out the only account
 * able to undo it in the meantime.
 */
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { PLATFORM_ROLE_LABEL } from '@cwy/config/contracts';
import type { PlatformRole } from '@cwy/config/contracts';
import { Button, Card, Field, Input, StudentPage, StudentPageHeader } from '@/components/ds';
import { SecretReveal } from '@/components/admin/SecretReveal';
import { QueryState } from '@/components/admin/QueryState';

interface OperatorRow {
  id: string;
  name: string;
  email: string;
  platformRole: PlatformRole;
  isBootstrapAdmin: boolean;
  banned: boolean | null;
  createdAt: string;
}

interface CreatedOperator {
  id: string;
  name: string;
  email: string;
  temporaryPassword: string;
}

export function PlatformOperatorsPage() {
  const operators = useQuery({
    queryKey: ['platform', 'admins'],
    queryFn: () => apiGet<OperatorRow[]>('/platform/admins'),
  });

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedOperator | null>(null);

  const createOperator = useMutation({
    mutationFn: () =>
      apiPost<CreatedOperator>('/platform/admins', { name: name.trim(), email: email.trim() }),
    onSuccess: (result) => {
      setCreated(result);
      setShowForm(false);
      setName('');
      setEmail('');
      void queryClient.invalidateQueries({ queryKey: ['platform', 'admins'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const setBanned = useMutation({
    mutationFn: ({ id, banned }: { id: string; banned: boolean }) =>
      apiPatch(`/platform/admins/${id}/status`, { banned }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['platform', 'admins'] }),
    onError: (err: Error) => setError(err.message),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (name.trim() && email.trim()) createOperator.mutate();
  };

  return (
    <StudentPage>
      <StudentPageHeader
        title="Operators"
        subtitle="CWY staff who can create and suspend schools. They cannot see inside one."
        action={
          <Button onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Cancel' : 'Add an operator'}
          </Button>
        }
      />

      {created && (
        <SecretReveal
          title="Operator added — give them these details"
          identifier={created.email}
          secret={created.temporaryPassword}
          onDismiss={() => setCreated(null)}
        />
      )}

      {error && <p className="text-sm text-danger">{error}</p>}

      {showForm && (
        <Card title="Add an operator">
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
            <p className="text-xs text-ink-soft">
              They will be able to create and suspend schools, and provision a school&rsquo;s first
              admin. They will not be able to read any school&rsquo;s students, papers or reports.
            </p>
            <div>
              <Button type="submit" disabled={createOperator.isPending}>
                {createOperator.isPending ? 'Adding…' : 'Add operator'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <QueryState
        isPending={operators.isPending}
        error={operators.error}
        isEmpty={operators.data?.length === 0}
        empty={<p className="text-sm text-ink-soft">No operators yet.</p>}
      >
        <div className="flex flex-col gap-2.5">
          {operators.data?.map((operator) => (
            <Card key={operator.id} padding="13px 16px">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-bold text-ink">{operator.name}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-ink-soft">
                      {PLATFORM_ROLE_LABEL[operator.platformRole]}
                    </span>
                    {operator.isBootstrapAdmin && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{ background: 'var(--brand-lime)', color: 'var(--brand-forest)' }}
                        title="Reconciled from the deployment environment on every API startup."
                      >
                        From environment
                      </span>
                    )}
                    {operator.banned && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{ background: 'var(--bin-pink-bg)', color: 'var(--bin-pink-deep)' }}
                      >
                        Disabled
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-ink-soft">{operator.email}</p>
                </div>

                {operator.isBootstrapAdmin ? (
                  <span className="text-xs text-ink-faint">
                    Rotate this password in the environment
                  </span>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={setBanned.isPending}
                    onClick={() => {
                      const next = !operator.banned;
                      const message = next
                        ? `Disable ${operator.name}? They are signed out immediately and lose access to the platform console.`
                        : `Re-enable ${operator.name}?`;
                      if (window.confirm(message)) {
                        setError('');
                        setBanned.mutate({ id: operator.id, banned: next });
                      }
                    }}
                  >
                    {operator.banned ? 'Re-enable' : 'Disable'}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      </QueryState>
    </StudentPage>
  );
}
