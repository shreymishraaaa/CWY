// Daily Garden app shell — a hamburger-driven top bar (CWY mark + menu on the
// left, streak/notifications/profile on the right) opening a slide-in drawer
// nav, in the forest brand, full-width. Wraps the student routes; teacher
// routes keep the simpler top-bar AppShell. "Home" (subject/topic browser,
// weightage-first) is the post-login landing; "Dashboard" is the bucket/
// mastery view that used to be the landing page.
import { useEffect, useState, type CSSProperties } from 'react';
import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { decodeClaims, boardGradeLabel } from '@/lib/auth';
import { Icon, type IconName } from '@/components/garden';
import { ProfileMenu } from '@/components/ProfileMenu';
import { NotificationBadge } from '@/components/dashboard/NotificationBadge';
import { useGarden } from '@/hooks/useGarden';

const NAV: { to: string; label: string; icon: IconName }[] = [
  { to: '/home', label: 'Home', icon: 'home' },
  { to: '/dashboard', label: 'Dashboard', icon: 'bar-chart' },
  { to: '/papers', label: 'Past papers', icon: 'file-text' },
  { to: '/practice', label: 'Practice', icon: 'dumbbell' },
  { to: '/study', label: 'Study', icon: 'book' },
  { to: '/cards', label: 'Cards', icon: 'layers' },
  { to: '/scaffold', label: 'Scaffold', icon: 'sprout' },
  { to: '/sheets', label: 'Weekly sheet', icon: 'file-text' },
  { to: '/drills', label: 'Weak-area drills', icon: 'dumbbell' },
  { to: '/doubt', label: 'Ask a doubt', icon: 'file-text' },
  { to: '/challenge', label: 'Challenge', icon: 'arrow-up' },
  { to: '/progress', label: 'Progress', icon: 'bar-chart' },
];

const drawerLinkStyle = (isActive: boolean): CSSProperties => ({
  display: 'flex', alignItems: 'center', gap: '11px', padding: '10px 13px',
  borderRadius: '999px', fontSize: '14px', fontWeight: isActive ? 700 : 600, textDecoration: 'none',
  color: isActive ? 'var(--brand-forest)' : 'rgba(255,255,255,.72)',
  background: isActive ? 'var(--brand-lime)' : 'transparent',
  transition: 'background var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard)',
});

export function GardenShell() {
  // Hooks must run unconditionally before the early-return redirects below.
  const { state: garden } = useGarden();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();

  useEffect(() => setDrawerOpen(false), [location.pathname]);

  // Authentication, email verification and onboarding are enforced by the
  // RequireAuth route this shell sits inside (components/AuthGate) — anyone who
  // renders here is already past all three.
  const claims = decodeClaims();
  // Teacher sessions have no board/grade, so student pages just error — send
  // them to their own dashboard instead.
  if (claims?.role === 'TEACHER' || claims?.role === 'ADMIN') {
    return <Navigate to="/teacher" replace />;
  }
  const subtitle = boardGradeLabel(claims) || 'Grade 10 · CBSE';

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink" style={{ fontFamily: 'var(--font-child)' }}>
      {/* ── Top bar (all breakpoints) ── */}
      <header
        className="sticky top-0 z-40 flex items-center justify-between gap-3 px-4 py-3"
        style={{ background: 'var(--surface-inverse)', color: '#fff' }}
      >
        <div className="flex items-center gap-3">
          <button
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
            className="flex items-center justify-center rounded-lg p-1.5 transition hover:bg-white/10"
            style={{ color: '#fff', border: 'none', background: 'transparent', cursor: 'pointer' }}
          >
            <Icon name="menu" size={22} />
          </button>
          <NavLink to="/home" style={{ display: 'flex', alignItems: 'center', gap: '9px', textDecoration: 'none', color: 'inherit' }}>
            <img src="/cwy-mark.svg" alt="CWY" width={30} height={30} style={{ borderRadius: '7px' }} />
            <span className="text-[16px] font-extrabold">CWY</span>
          </NavLink>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className="hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold sm:inline-flex"
            style={{ background: 'var(--orange-bg)', color: '#BA5A17', border: '1px solid var(--orange-fill)' }}
          >
            <Icon name="flame" size={14} /> <span data-numeric="">{garden.streak}</span>
          </span>
          <NotificationBadge />
          <ProfileMenu variant="topbar" />
        </div>
      </header>

      {/* ── Hamburger drawer ── */}
      <AnimatePresence>
        {drawerOpen && (
          <>
            <motion.div
              key="drawer-backdrop"
              className="fixed inset-0 z-40"
              style={{ background: 'rgba(0,0,0,.45)' }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setDrawerOpen(false)}
            />
            <motion.aside
              key="drawer-panel"
              className="fixed left-0 top-0 z-50 flex h-full w-[270px] flex-none flex-col gap-1 p-4"
              style={{ background: 'var(--surface-inverse)', color: '#fff' }}
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ type: 'tween', duration: 0.22, ease: 'easeOut' }}
            >
              <div className="mb-3 flex items-center justify-between px-1">
                <div className="flex items-center gap-2.5">
                  <img src="/cwy-mark.svg" alt="CWY" width={28} height={28} style={{ borderRadius: '7px' }} />
                  <span className="text-[15px] font-extrabold">CWY</span>
                </div>
                <button
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close menu"
                  className="rounded-lg p-1 transition hover:bg-white/10"
                  style={{ color: '#fff', border: 'none', background: 'transparent', cursor: 'pointer' }}
                >
                  <Icon name="x" size={18} />
                </button>
              </div>
              <nav className="flex flex-1 flex-col gap-1 overflow-y-auto">
                {NAV.map((n) => (
                  <NavLink key={n.to} to={n.to} style={({ isActive }) => drawerLinkStyle(isActive)}>
                    <Icon name={n.icon} size={17} />
                    <span>{n.label}</span>
                  </NavLink>
                ))}
              </nav>
              <div className="mt-auto border-t pt-3" style={{ borderColor: 'rgba(255,255,255,.18)' }}>
                <ProfileMenu variant="sidebar" subtitle={subtitle} />
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* ── Content (full-width, capped for readability) ── */}
      <main className="mx-auto w-full flex-1 px-5 py-6" style={{ maxWidth: '1600px' }}>
        <Outlet />
      </main>
    </div>
  );
}
