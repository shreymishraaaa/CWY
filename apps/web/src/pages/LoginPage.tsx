/**
 * Sign in (/login) — email and password, in the product's own design.
 *
 * Better Auth verifies the credentials and establishes an HTTP-only session
 * cookie. The password is never stored here, and this page holds it in component
 * state only for as long as the request takes.
 *
 * Where the user goes next is decided by AuthGate, not by this page: an
 * unverified email routes to /verify-email, an unfinished questionnaire to
 * /onboarding, and everyone else to their home — see landingPathFor and the
 * guards in components/AuthGate.
 */
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ds';
import {
  AUTH_BUTTON_STYLE,
  AuthError,
  AuthHeading,
  AuthLayout,
  TextField,
} from '@/components/auth/AuthLayout';
import { signIn } from '@/lib/session';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Set by the guards when they bounce someone away from a page they asked for.
  const from = (location.state as { from?: string } | null)?.from;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await signIn({ email: email.trim(), password });

      // Only honour the remembered destination for a student landing page;
      // otherwise the verification and questionnaire rungs would be skipped. The
      // role is not known synchronously any more, so navigate to the remembered
      // path if there is one and let AuthGate redirect a teacher onward.
      navigate(from ?? '/today', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign you in.');
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
        <AuthHeading title="Welcome back">Sign in to pick up where you left off.</AuthHeading>

        <AuthError>{error}</AuthError>

        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          autoFocus
          required
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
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
          <div className="mt-2 text-right text-sm">
            <Link
              to="/forgot-password"
              className="font-semibold text-forest underline-offset-2 hover:underline"
            >
              Forgot password?
            </Link>
          </div>
        </div>

        <Button type="submit" style={AUTH_BUTTON_STYLE} disabled={busy || !email || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>

        <p className="text-center text-sm text-ink-soft">
          New to CWY?{' '}
          <Link
            to="/signup"
            className="font-semibold text-forest underline-offset-2 hover:underline"
          >
            Create an account
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}

export default LoginPage;
