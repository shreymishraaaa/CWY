import { NavLink, Navigate, Outlet } from 'react-router-dom';
import type { CSSProperties } from 'react';
import { decodeClaims, boardGradeLabel } from '@/lib/auth';
import { ProfileMenu } from '@/components/ProfileMenu';

/**
 * CWY app shell — the brand forest top bar + centered content column.
 * Wraps all routes except the focused exam-taking screen. Nav adapts to role.
 */
const navItem = (isActive: boolean): CSSProperties => ({
  background: isActive ? '#fff' : 'rgba(255,255,255,.12)',
  color: isActive ? 'var(--brand-forest)' : '#fff',
  padding: '8px 14px',
  borderRadius: '8px',
  fontSize: '13px',
  fontWeight: isActive ? 600 : 400,
  textDecoration: 'none',
  transition: 'background var(--dur-fast) var(--ease-standard)',
  whiteSpace: 'nowrap',
});

export function AppShell() {
  // Authentication and setup are enforced by the RequireAuth route this shell
  // sits inside (components/AuthGate); only role routing is left to do here.
  const claims = decodeClaims();
  // A student session can't read any teacher endpoint (every call 403s), so
  // redirect instead of rendering a dashboard full of failed queries.
  if (claims?.role === 'STUDENT') return <Navigate to="/dashboard" replace />;
  const subtitle = boardGradeLabel(claims) || 'Compete with your past self';
  const isTeacher = claims?.role === 'TEACHER';

  const links = isTeacher
    ? [
        { to: '/teacher', label: 'Teacher dashboard' },
        { to: '/teacher/analytics', label: 'Analytics' },
        { to: '/teacher/author', label: 'Author' },
        { to: '/teacher/reports', label: 'Review queue' },
      ]
    : [
        { to: '/dashboard', label: 'Dashboard' },
        { to: '/practice', label: 'Practice' },
        { to: '/progress', label: 'Progress' },
      ];

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header style={{ background: 'var(--surface-inverse)', color: 'var(--text-on-forest)' }}>
        <div className="mx-auto flex max-w-[1000px] flex-wrap items-center gap-4 px-4 py-3">
          <img src="/cwy-mark.svg" alt="CWY" width={36} height={36} style={{ borderRadius: '9px' }} />
          <div>
            <div style={{ fontSize: '17px', fontWeight: 600, lineHeight: 1.2 }}>CWY — Compete With Yourself</div>
            <div style={{ fontSize: '12px', color: 'var(--brand-lime)' }}>{subtitle}</div>
          </div>
          <nav className="ml-auto flex flex-wrap items-center gap-1.5">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} style={({ isActive }) => navItem(isActive)}>
                {l.label}
              </NavLink>
            ))}
            <div className="ml-1.5">
              <ProfileMenu variant="topbar" />
            </div>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1000px] px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
