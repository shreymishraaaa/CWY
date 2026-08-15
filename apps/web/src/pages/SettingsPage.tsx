// Profile & settings — a standalone authenticated page reachable from either
// shell (student sidebar / teacher top bar) via the ProfileMenu. Lets the user
// edit their display name, see their verification status + curriculum, change
// their password, and log out. The profile is read/written through the app's
// own API (GET/PUT /me/profile); board/grade are shown read-only because
// they're fixed at onboarding. Password changes belong to Keycloak, so that
// button hands off to its account console rather than reimplementing it.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { decodeClaims } from '@/lib/auth';
import { apiGet, apiPut } from '@/lib/api';
import { requestPasswordReset, signOut } from '@/lib/session';
import { useSession } from '@/hooks/useSession';
import type { Board, Grade } from '@/types';
import { Button, Card } from '@/components/ds';
import { AnalyticsCard } from '@/components/dashboard/AnalyticsCard';

/** Shape returned by GET /me/profile. */
interface Account {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  board: Board | null;
  grade: Grade | null;
  school: string | null;
}

const GRADE_LABEL: Record<Grade, string> = { TEN: 'Grade 10', TWELVE: 'Grade 12' };

function roleLabel(role: string | undefined): string {
  if (role === 'ADMIN') return 'Admin';
  if (role === 'TEACHER') return 'Teacher';
  return 'Student';
}

/** Human-friendly message from an API error. */
function messageFor(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const e = err as { message?: string };
    if (e.message) return e.message;
  }
  return fallback;
}

export function SettingsPage() {
  const navigate = useNavigate();
  const [user, setUser] = useState<Account | null>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let alive = true;
    apiGet<Account>('/me/profile')
      .then((u) => {
        if (alive) setUser(u);
      })
      .catch((err) => {
        if (alive) setLoadError(messageFor(err, 'Could not load your account.'));
      });
    return () => {
      alive = false;
    };
  }, []);

  // The session guard lives on the route (RequireAuth in components/AuthGate),
  // so anyone rendering here is signed in, verified and onboarded.
  const claimsForRole = decodeClaims();
  const role = roleLabel(claimsForRole?.role);
  const isStaff = role === 'Teacher' || role === 'Admin';
  const backTo = isStaff ? '/teacher' : '/dashboard';
  const claims = decodeClaims();

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="mx-auto flex max-w-[640px] items-center gap-3 px-5 py-4">
        <img src="/cwy-mark.svg" alt="CWY" width={30} height={30} style={{ borderRadius: '7px' }} />
        <span className="text-sm font-semibold text-forest">Compete With Yourself</span>
        <button
          onClick={() => navigate(backTo)}
          className="ml-auto text-sm font-medium text-ink-soft transition hover:text-forest"
          style={{ background: 'none', border: 'none', cursor: 'pointer' }}
        >
          ← Back
        </button>
      </header>

      <main className="mx-auto flex max-w-[640px] flex-col gap-5 px-5 py-6">
        <h1 className="text-2xl font-bold text-forest">Profile &amp; settings</h1>

        {loadError && <p className="text-sm text-danger">{loadError}</p>}
        {!user && !loadError && <p className="text-ink-soft">Loading your account…</p>}

        {user && (
          <>
            <ProfileCard user={user} role={role} onUpdated={setUser} />
            <PasswordCard />
            {!isStaff && claims?.sub && claims.board && claims.grade && (
              <AnalyticsCard studentId={claims.sub} board={claims.board} grade={claims.grade} />
            )}
            <Card>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-ink">Sign out</div>
                  <div className="text-xs text-ink-soft">End your session on this device.</div>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => {
                    // Ends the Keycloak SSO session too, then redirects — so
                    // the next visitor on a shared machine is not signed
                    // straight back in without a password.
                    void signOut();
                  }}
                >
                  Log out
                </Button>
              </div>
            </Card>
          </>
        )}
      </main>
    </div>
  );
}

// ─────────────────────────── Profile card ───────────────────────────
function ProfileCard({
  user,
  role,
  onUpdated,
}: {
  user: Account;
  role: string;
  onUpdated: (u: Account) => void;
}) {
  // Verification state lives on the token claim (Keycloak's email_verified),
  // which our OTP flow sets server-side — not on the profile row.
  const emailVerified = decodeClaims()?.emailVerified === true;
  const [firstName, setFirstName] = useState(user.firstName ?? '');
  const [lastName, setLastName] = useState(user.lastName ?? '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const curriculum =
    user.board && user.grade ? `${GRADE_LABEL[user.grade]} · ${user.board}` : 'Not set';
  const dirty =
    firstName.trim() !== (user.firstName ?? '') || lastName.trim() !== (user.lastName ?? '');

  const save = async () => {
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const updated = await apiPut<Account>('/me/profile', {
        firstName: firstName.trim() || undefined,
        lastName: lastName.trim() || undefined,
      });
      onUpdated({ ...user, ...updated });
      setMsg('Profile updated.');
    } catch (e) {
      setErr(messageFor(e, 'Could not update your profile.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title="Profile">
      <div className="flex items-center gap-4">
        <div
          data-numeric=""
          className="grid h-14 w-14 flex-none place-items-center rounded-full text-xl font-bold"
          style={{ background: 'var(--brand-lime)', color: 'var(--brand-forest)' }}
        >
          {(user.email?.[0] ?? 'U').toUpperCase()}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-base font-bold text-ink">{user.email}</span>
            {emailVerified ? (
              <Badge tone="green">Verified</Badge>
            ) : (
              <Badge tone="amber">Unverified</Badge>
            )}
          </div>
          <div className="text-xs text-ink-soft">
            {role} · {curriculum}
          </div>
        </div>
      </div>

      <div className="mt-5">
        <label className="mb-1.5 block text-sm font-semibold text-ink">Name</label>
        <div className="flex flex-wrap gap-2">
          <input
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            placeholder="First name"
            maxLength={60}
            className="min-w-[160px] flex-1 rounded-card border border-line bg-paper px-4 py-2.5 text-base outline-none focus:border-forest"
          />
          <input
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            placeholder="Last name"
            maxLength={60}
            className="min-w-[160px] flex-1 rounded-card border border-line bg-paper px-4 py-2.5 text-base outline-none focus:border-forest"
          />
          <Button disabled={!dirty || saving} onClick={save}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
        {msg && <p className="mt-2 text-sm text-forest">{msg}</p>}
        {err && <p className="mt-2 text-sm text-danger">{err}</p>}
      </div>
    </Card>
  );
}

// ─────────────────────────── Password card ───────────────────────────
//
// An emailed reset link rather than an in-page form. The reasoning that pointed
// the old version at a hosted account console still applies: proving possession
// of the mailbox is a stronger check than a form field, and it keeps the new
// credential out of the app's own UI. What changed is that the flow is now ours
// — there is no external console to open in a new tab.
function PasswordCard() {
  const { data: session } = useSession();
  const [resetSent, setResetSent] = useState(false);
  const [resetError, setResetError] = useState('');

  const handlePasswordReset = async () => {
    const email = session?.user.email;
    if (!email) return;
    setResetError('');
    try {
      await requestPasswordReset(email);
      setResetSent(true);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Could not send the link.');
    }
  };

  return (
    <Card title="Password & security" hint="Managed by your CWY account">
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-semibold text-ink">Change your password</div>
          <div className="text-xs text-ink-soft">
            {resetError || (resetSent ? 'Check your inbox.' : "We'll email you a link to set a new one.")}
          </div>
        </div>
        <Button variant="secondary" onClick={() => void handlePasswordReset()}>
          {resetSent ? 'Link sent' : 'Send link'}
        </Button>
      </div>
    </Card>
  );
}

function Badge({ children, tone }: { children: React.ReactNode; tone: 'green' | 'amber' }) {
  const styles =
    tone === 'green'
      ? { background: 'var(--green-bg, #dcfce7)', color: 'var(--green-text, #166534)' }
      : { background: '#fef3c7', color: '#92400e' };
  return (
    <span className="flex-none rounded-full px-2 py-0.5 text-[11px] font-semibold" style={styles}>
      {children}
    </span>
  );
}
