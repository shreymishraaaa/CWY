import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { AccountDTO } from '@cwy/config/contracts';
import { Button } from '@/components/ds';
import {
  AUTH_BUTTON_STYLE,
  AuthError,
  AuthHeading,
  AuthLayout,
  TextField,
} from '@/components/auth/AuthLayout';
import { apiGet, apiPost } from '@/lib/api';
import { landingPathForAccount, surfaceForRole } from '@/lib/auth';
import { queryClient } from '@/lib/queryClient';
import { ACCOUNT_KEY } from '@/hooks/useSession';
import { signIn } from '@/lib/session';
import { surfaceForPath, tenant, tenantPath, type LoginBox } from '@/lib/tenant';
import { useTenantInfo } from '@/hooks/useTenant';
import { fontPx } from '@/lib/fontSize';

interface SchoolLoginResponse {
  userId: string;
  role: string;
  tenantSlug: string;
  mustChangePassword: boolean;
  viaDevelopmentBypass: boolean;
}

interface Copy {
  title: string;
  blurb: string;
}

function copyFor(box: LoginBox, useLocalId: boolean, schoolName: string | null): Copy {
  if (box === 'STAFF') {
    return schoolName
      ? { title: `${schoolName} — staff sign in`, blurb: 'Use your work email address.' }
      : { title: 'Staff sign in', blurb: 'Use the email address your account was created with.' };
  }
  if (schoolName) {
    return {
      title: `Sign in to ${schoolName}`,
      blurb: useLocalId
        ? 'Use your admission number. The first time, your password is your admission number too.'
        : 'Use your email address.',
    };
  }
  return { title: 'Welcome back', blurb: 'Sign in to pick up where you left off.' };
}

export function LoginPage({ box }: { box: LoginBox }) {
  const navigate = useNavigate();
  const location = useLocation();
  const info = useTenantInfo();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const from = (location.state as { from?: string } | null)?.from;

  const needsSchool = Boolean(tenant.slug);
  const schoolName = needsSchool ? (info.data?.name ?? null) : null;

  const useLocalId = box === 'STUDENT' && Boolean(info.data?.acceptsLocalIdentifier);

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
        window.location.assign(
          tenantPath(result.mustChangePassword ? '/change-password' : '/today'),
        );
        return;
      }

      await signIn({ email: identifier.trim(), password });

      const account = await apiGet<AccountDTO>('/me');
      queryClient.setQueryData(ACCOUNT_KEY, account);
      const ownSurface = surfaceForRole(account.platformRole, account.membership?.role);

      const target =
        from && surfaceForPath(from) === ownSurface ? from : landingPathForAccount(account);
      navigate(target, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign you in.');
      setBusy(false);
    }
  };

  if (needsSchool && info.isPending) {
    return (
      <AuthLayout>
        <p className="text-ink-soft">Loading…</p>
      </AuthLayout>
    );
  }

  if (needsSchool && (info.isError || !info.data)) {
    return (
      <AuthLayout>
        <AuthHeading title="This school link doesn’t work">
          Check the address with your school, or sign in at the main CWY site.
        </AuthHeading>
        <a href="/login" style={{ fontSize: fontPx(14) }}>
          Go to CWY sign in
        </a>
      </AuthLayout>
    );
  }

  const copy = copyFor(box, useLocalId, schoolName);

  return (
    <AuthLayout>
      <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
        <AuthHeading title={copy.title}>{copy.blurb}</AuthHeading>

        <AuthError>{error}</AuthError>

        <TextField
          label={useLocalId ? 'Admission number' : 'Email address'}
          type={useLocalId ? 'text' : 'email'}
          name={useLocalId ? 'username' : 'email'}
          autoComplete={useLocalId ? 'username' : 'email'}
          inputMode={useLocalId ? 'text' : 'email'}
          autoFocus
          required
          placeholder={useLocalId ? 'e.g. 2026001' : 'you@example.com'}
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          disabled={busy}
        />

        <div>
          <TextField
            label="Password"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            placeholder="Your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
          {useLocalId ? (
            <p className="mt-2 text-sm text-ink-soft">
              First time here? Type your admission number as the password; you will choose your own
              next. Forgotten it since? Ask your class teacher to reset it.
            </p>
          ) : (
            <div className="mt-2 text-right text-sm">
              <Link
                to="/forgot-password"
                className="font-semibold text-forest underline-offset-2 hover:underline"
              >
                Forgot password?
              </Link>
            </div>
          )}
        </div>

        <Button type="submit" style={AUTH_BUTTON_STYLE} disabled={busy || !identifier || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>

        {box === 'STUDENT' && !needsSchool && (
          <p className="text-center text-sm text-ink-soft">
            New to CWY?{' '}
            <Link
              to="/signup"
              className="font-semibold text-forest underline-offset-2 hover:underline"
            >
              Create an account
            </Link>
          </p>
        )}
      </form>
    </AuthLayout>
  );
}

export default LoginPage;
