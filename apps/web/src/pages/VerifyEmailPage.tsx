import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Button } from '@/components/ds';
import {
  AUTH_BUTTON_STYLE,
  AuthError,
  AuthHeading,
  AuthLayout,
} from '@/components/auth/AuthLayout';
import { landingPathForAccount } from '@/lib/auth';
import { resendVerification } from '@/lib/session';
import { useAccount, useSession } from '@/hooks/useSession';

export default function VerifyEmailPage() {
  const { data: session } = useSession();
  const account = useAccount(Boolean(session?.user));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const email = session?.user.email ?? '';
  const verified = session?.user.emailVerified ?? false;

  useEffect(() => {
    if (verified) return;
    const id = setInterval(() => void account.refetch(), 5_000);
    return () => clearInterval(id);
  }, [verified, account]);

  const resend = async () => {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await resendVerification(email);
      setInfo('A new link is on its way.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the link.');
    } finally {
      setBusy(false);
    }
  };

  if (verified) return <Navigate to={landingPathForAccount(account.data)} replace />;

  return (
    <AuthLayout>
      <div className="flex flex-col gap-5">
        <AuthHeading title="Confirm your email">
          We&rsquo;ve sent a confirmation link to {email || 'your email'}. Open it to finish setting
          up your account.
        </AuthHeading>

        <AuthError>{error}</AuthError>
        {info && !error && <p className="text-sm text-forest">{info}</p>}

        <p className="text-sm text-ink-soft">
          You can leave this page open — it will move on by itself once you&rsquo;ve confirmed.
        </p>

        <Button
          type="button"
          style={AUTH_BUTTON_STYLE}
          disabled={busy}
          onClick={() => void resend()}
        >
          {busy ? 'Sending…' : 'Resend the link'}
        </Button>
      </div>
    </AuthLayout>
  );
}
