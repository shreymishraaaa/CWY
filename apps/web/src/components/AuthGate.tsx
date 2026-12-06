import { useEffect, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import type { LoginSurface } from '@cwy/config/contracts';
import { landingPathForAccount, setAccount, surfaceForRole } from '@/lib/auth';
import { useAccount, useClaims, useMyProfile, useSession } from '@/hooks/useSession';
import { LOGIN_PATH, surfaceForPath } from '@/lib/tenant';
import { NotFoundPage } from '@/pages/NotFoundPage';

export type AuthStage = 'session' | 'verified' | 'app';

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

  const account = useAccount(signedIn);
  const profile = useMyProfile(
    signedIn && stage === 'app' && account.data?.platformRole === 'USER',
  );

  useEffect(() => {
    if (account.data) setAccount(account.data);
  }, [account.data]);

  if (isPending) return <AuthSplash />;

  if (!signedIn) {
    const loginPath = LOGIN_PATH[surfaceForPath(location.pathname)];
    return (
      <Navigate to={loginPath} state={{ from: location.pathname + location.search }} replace />
    );
  }

  if (stage !== 'session' && !session!.user.emailVerified) {
    if (account.data?.email !== null) {
      return <Navigate to="/verify-email" replace />;
    }
  }

  if (stage !== 'session' && account.isPending) return <AuthSplash />;

  if (stage === 'app') {
    if (account.data?.mustChangePassword) {
      return <Navigate to="/change-password" replace />;
    }

    const isPlatformOperator = Boolean(account.data && account.data.platformRole !== 'USER');
    if (isPlatformOperator) {
      return <Outlet />;
    }

    if (account.data && !account.data.membership) {
      return <Navigate to="/choose-workspace" replace />;
    }

    if (profile.isPending) return <AuthSplash />;
    const complete = profile.data
      ? profile.data.onboardingComplete
      : account.data
        ? account.data.membership?.role !== 'STUDENT' ||
          Boolean(account.data.membership?.board && account.data.membership?.grade)
        : true;
    if (!complete) return <Navigate to="/onboarding" replace />;
  }

  return <Outlet />;
}

export function RequireSurface({ surface }: { surface: LoginSurface }) {
  const claims = useClaims();

  if (!claims) return <AuthSplash />;

  if (surfaceForRole(claims.platformRole, claims.role) !== surface) return <NotFoundPage />;
  return <Outlet />;
}

export function GuestOnly({ children }: { children: ReactNode }) {
  const { data: session, isPending } = useSession();
  const account = useAccount(Boolean(session?.user));

  if (isPending) return <AuthSplash />;
  if (session?.user) {
    if (account.isPending) return <AuthSplash />;
    return <Navigate to={landingPathForAccount(account.data)} replace />;
  }
  return <>{children}</>;
}
