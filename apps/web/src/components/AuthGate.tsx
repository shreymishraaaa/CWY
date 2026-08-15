/**
 * Route guards — the single place that decides where a request to a page may
 * land. Before this existed, each shell and page did its own token check, which
 * is why some disagreed about where to send a signed-out visitor and why nothing
 * enforced the sign-up questionnaire.
 *
 * The ladder a signed-in user climbs, in order:
 *
 *   no session          → /login
 *   email not verified  → /verify-email
 *   questionnaire open  → /onboarding
 *   otherwise           → the page they asked for
 *
 * Each stage stops the ladder at a different rung, which is what lets
 * /verify-email and /onboarding be reachable by exactly the people the later
 * rungs would otherwise redirect.
 *
 * This is also where the account is published into the synchronous cache in
 * `lib/auth`, so the ~20 components that read board/grade during render keep
 * working without each fetching it.
 */
import { useEffect, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { landingPathFor, setAccount } from '@/lib/auth';
import { useAccount, useMyProfile, useSession } from '@/hooks/useSession';

export type AuthStage =
  /** Signed in. Nothing more. Used by /verify-email. */
  | 'session'
  /** Signed in with a verified email. Used by /onboarding. */
  | 'verified'
  /** Signed in, verified, and finished onboarding. Everything else. */
  | 'app';

/**
 * A brand-consistent hold while the session resolves.
 *
 * There is always a beat here, and rendering the page underneath meanwhile would
 * flash content the visitor may not be allowed to see.
 */
export function AuthSplash() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-paper px-5">
      <div className="flex items-center gap-3 text-ink-soft">
        <img src="/cwy-mark.svg" alt="" width={28} height={28} style={{ borderRadius: '7px' }} />
        <span className="text-sm">One moment…</span>
      </div>
    </div>
  );
}

export function RequireAuth({ stage = 'app' }: { stage?: AuthStage }) {
  const location = useLocation();
  const { data: session, isPending } = useSession();
  const signedIn = Boolean(session?.user);

  // Hooks run unconditionally; `enabled` decides whether they actually fetch.
  const account = useAccount(signedIn);
  const profile = useMyProfile(signedIn && stage === 'app');

  // Publish the account for the synchronous readers in lib/auth.
  useEffect(() => {
    if (account.data) setAccount(account.data);
  }, [account.data]);

  if (isPending) return <AuthSplash />;

  if (!signedIn) {
    // Remember where they were headed so sign-in can finish the journey.
    return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  }

  if (stage !== 'session' && !session!.user.emailVerified) {
    return <Navigate to="/verify-email" replace />;
  }

  // Every page below the `session` rung reads role/board/grade during render, so
  // hold until the account has landed rather than rendering with an empty cache.
  if (stage !== 'session' && account.isPending) return <AuthSplash />;

  if (stage === 'app') {
    if (profile.isPending) return <AuthSplash />;
    // If the profile read failed, fall back to the account rather than trapping a
    // fully-onboarded student in the questionnaire over a blip.
    const complete = profile.data
      ? profile.data.onboardingComplete
      : account.data
        ? account.data.role !== 'STUDENT' || Boolean(account.data.board && account.data.grade)
        : true;
    if (!complete) return <Navigate to="/onboarding" replace />;
  }

  return <Outlet />;
}

/**
 * The inverse: pages only a signed-OUT visitor should see.
 *
 * An active session never sits on the landing, sign-in or sign-up screens; it
 * goes straight to where that user belongs.
 */
export function GuestOnly({ children }: { children: ReactNode }) {
  const { data: session, isPending } = useSession();
  const account = useAccount(Boolean(session?.user));

  if (isPending) return <AuthSplash />;
  if (session?.user) {
    // Wait for the role before choosing a landing path, or a teacher would be
    // sent to the student home for a frame.
    if (account.isPending) return <AuthSplash />;
    return <Navigate to={landingPathFor(account.data?.role)} replace />;
  }
  return <>{children}</>;
}
