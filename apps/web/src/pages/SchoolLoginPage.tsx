/**
 * School sign-in (/school/:slug/login and its /teacher, /admin variants).
 *
 * Two things distinguish this from the B2C sign-in page:
 *
 *  - students sign in with a school-local ID (a roll or admission number), not
 *    an email. The tenant comes from the URL, which is what makes "1234" mean a
 *    different student at two schools;
 *  - staff sign in with their email through the ordinary Better Auth path,
 *    because their credential is self-managed and works across workspaces.
 *
 * The surface in the URL is a hint about which form to render. It grants
 * nothing: the server checks that the resolved membership's role is allowed on
 * the surface, so signing in through /teacher does not make anyone a teacher.
 */
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ds';
import {
  AUTH_BUTTON_STYLE,
  AuthError,
  AuthHeading,
  AuthLayout,
  TextField,
} from '@/components/auth/AuthLayout';
import { apiPost } from '@/lib/api';
import { signIn } from '@/lib/session';
import { tenant, tenantPath } from '@/lib/tenant';
import { useTenantInfo } from '@/hooks/useTenant';

interface SchoolLoginResponse {
  userId: string;
  role: string;
  tenantSlug: string;
  mustChangePassword: boolean;
  viaDevelopmentBypass: boolean;
}

export function SchoolLoginPage() {
  const info = useTenantInfo();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Staff sign in by email even at a school URL; only the student surface uses
  // a local ID. `acceptsLocalIdentifier` is false for the first-party tenant.
  const staffSurface = tenant.surface !== 'STUDENT';
  const useLocalId = Boolean(info.data?.acceptsLocalIdentifier) && !staffSurface;

  const schoolName = info.data?.name ?? 'your school';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');

    try {
      if (useLocalId) {
        const result = await apiPost<SchoolLoginResponse>(
          `/auth/school/${encodeURIComponent(tenant.slug!)}/login`,
          { loginId: identifier.trim(), password },
        );
        /*
         * A HARD navigation, not a router push.
         *
         * This endpoint is ours, not Better Auth's, so it sets the session
         * cookie without Better Auth's client store ever hearing about it.
         * `useSession()` would still read "signed out", and RequireAuth would
         * bounce straight back to this page — a login that appears to do
         * nothing.
         *
         * Reloading rebuilds every client-side cache from the cookie that now
         * exists, and it also re-resolves the tenant, which this app does once
         * per page load by design.
         */
        window.location.assign(tenantPath(result.mustChangePassword ? '/change-password' : '/today'));
      } else {
        // Staff go through Better Auth's own client, which updates its store, so
        // a router navigation would be enough — but the same hard navigation
        // keeps both paths behaving identically.
        await signIn({ email: identifier.trim(), password });
        window.location.assign(tenantPath(tenant.surface === 'ADMIN' ? '/admin' : '/teacher'));
      }
    } catch (err) {
      // The server returns one generic message for every failure — unknown ID,
      // wrong password, suspended membership — and this page must not add detail
      // it does not have.
      setError(err instanceof Error ? err.message : 'Could not sign you in.');
      setBusy(false);
    }
  };

  if (info.isPending) {
    return (
      <AuthLayout>
        <p className="text-ink-soft">Loading…</p>
      </AuthLayout>
    );
  }

  // A slug that does not resolve — suspended, archived or never existed. All
  // three look identical here on purpose.
  if (info.isError || !info.data) {
    return (
      <AuthLayout>
        <AuthHeading title="This school link doesn’t work">
          Check the address with your school, or sign in at the main CWY site.
        </AuthHeading>
        <a href="/login" style={{ fontSize: 14 }}>
          Go to CWY sign in
        </a>
      </AuthLayout>
    );
  }

  const heading =
    tenant.surface === 'ADMIN'
      ? `${schoolName} — admin sign in`
      : tenant.surface === 'TEACHER'
        ? `${schoolName} — staff sign in`
        : `Sign in to ${schoolName}`;

  return (
    <AuthLayout>
      <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
        <AuthHeading title={heading}>
          {useLocalId
            ? 'Use the ID and password your school gave you.'
            : 'Use your work email address.'}
        </AuthHeading>

        <AuthError>{error}</AuthError>

        <TextField
          label={useLocalId ? 'Roll or admission number' : 'Email address'}
          autoFocus
          required
          autoComplete={useLocalId ? 'username' : 'email'}
          inputMode={useLocalId ? 'text' : 'email'}
          placeholder={useLocalId ? 'e.g. 1234' : 'you@school.edu'}
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
        />

        <TextField
          label="Password"
          required
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />

        <Button type="submit" disabled={busy} style={AUTH_BUTTON_STYLE}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>

        {/* Only self-managed accounts have a reset flow. A school-managed
            student's password is reset by their school, so offering them a
            "forgot password" link would send them to a page that cannot help. */}
        {!useLocalId && (
          <Link to="/forgot-password" style={{ fontSize: 14 }}>
            Forgot your password?
          </Link>
        )}

        {useLocalId && (
          <p className="text-sm text-ink-soft">
            Forgotten your password? Ask your class teacher to reset it.
          </p>
        )}

        {info.data.signupPolicy === 'ROSTER_ACTIVATION' && (
          <Link to="/activate" style={{ fontSize: 14 }}>
            First time here? Activate your account
          </Link>
        )}
      </form>
    </AuthLayout>
  );
}
