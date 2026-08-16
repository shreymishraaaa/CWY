// Student app shell. Desktop keeps the five primary destinations visible in a
// fixed sidebar; mobile retains the compact drawer. Feature-level destinations
// sit in a contextual tab row instead of competing in the primary navigation.
import { useEffect, useState, type CSSProperties } from 'react';
import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { decodeClaims, boardGradeLabel } from '@/lib/auth';
import { Icon, type IconName } from '@/components/garden';
import { ProfileMenu } from '@/components/ProfileMenu';
import { NotificationBadge } from '@/components/dashboard/NotificationBadge';
import { useGarden } from '@/hooks/useGarden';

const NAV: { to: string; label: string; icon: IconName }[] = [
  { to: '/today', label: 'Today', icon: 'home' },
  { to: '/learn', label: 'Learn', icon: 'book' },
  { to: '/practice', label: 'Practice', icon: 'dumbbell' },
  { to: '/tests', label: 'Tests & papers', icon: 'file-text' },
  { to: '/progress', label: 'Progress', icon: 'bar-chart' },
];

const SECTION_TABS: Record<string, { to: string; label: string }[]> = {
  learn: [
    { to: '/learn', label: 'Subjects' },
    { to: '/learn/basics', label: 'Learn from the basics' },
    { to: '/learn/doubt', label: 'Ask a doubt' },
  ],
  practice: [
    { to: '/practice', label: 'Practice by topic' },
    { to: '/practice/weak-areas', label: 'Weak areas' },
    { to: '/practice/cards', label: 'Cards' },
    { to: '/practice/weekly-sheet', label: 'Weekly sheet' },
  ],
  tests: [
    { to: '/tests/past-papers', label: 'Past papers' },
    { to: '/tests/assigned', label: 'Assigned' },
    { to: '/tests/diagnostic', label: 'Diagnostic' },
    { to: '/tests/challenge', label: 'Beat your best' },
  ],
};

function sectionFor(pathname: string): string | null {
  if (pathname.startsWith('/learn')) return 'learn';
  if (pathname.startsWith('/practice')) return 'practice';
  if (pathname.startsWith('/tests')) return 'tests';
  if (pathname.startsWith('/reports')) return 'tests';
  return null;
}

const sidebarLinkStyle = (isActive: boolean, collapsed = false): CSSProperties => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: collapsed ? 'center' : 'flex-start',
  gap: '11px',
  padding: collapsed ? '10px' : '10px 13px',
  borderRadius: '12px',
  fontSize: '14px',
  fontWeight: isActive ? 700 : 600,
  textDecoration: 'none',
  color: isActive ? 'var(--brand-forest)' : 'rgba(255,255,255,.72)',
  background: isActive ? 'var(--brand-lime)' : 'transparent',
  transition:
    'background var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard)',
});

function PrimaryNav({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <nav className="flex flex-col gap-1">
      {NAV.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          aria-label={collapsed ? item.label : undefined}
          title={collapsed ? item.label : undefined}
          style={({ isActive }) => sidebarLinkStyle(isActive, collapsed)}
        >
          <Icon name={item.icon} size={17} />
          <span className={collapsed ? 'sr-only' : undefined}>{item.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

function SectionTabs({ section }: { section: string | null }) {
  const tabs = section ? SECTION_TABS[section] : undefined;
  if (!tabs) return null;

  return (
    <nav
      aria-label={`${section} sections`}
      className="overflow-x-auto border-b border-line bg-paper"
    >
      <div className="mx-auto flex w-full gap-1 px-5" style={{ maxWidth: '1600px' }}>
        {tabs.map((tab, index) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={index === 0}
            className={({ isActive }) =>
              `shrink-0 border-b-2 px-3 py-3 text-sm font-semibold no-underline transition ${
                isActive
                  ? 'border-forest text-forest'
                  : 'border-transparent text-ink-soft hover:text-forest'
              }`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

export function GardenShell() {
  const { state: garden } = useGarden();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => window.localStorage.getItem('cwy-sidebar-collapsed') === 'true',
  );
  const location = useLocation();

  useEffect(() => setDrawerOpen(false), [location.pathname]);

  const claims = decodeClaims();
  if (claims?.role === 'TEACHER' || claims?.role === 'ADMIN') {
    return <Navigate to="/teacher" replace />;
  }
  const subtitle = boardGradeLabel(claims) || 'Grade 10 · CBSE';
  const section = sectionFor(location.pathname);

  function toggleSidebar() {
    setSidebarCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem('cwy-sidebar-collapsed', String(next));
      return next;
    });
  }

  return (
    <div className="min-h-screen bg-paper text-ink" style={{ fontFamily: 'var(--font-child)' }}>
      <aside
        className={`fixed inset-y-0 left-0 z-50 hidden flex-col gap-5 p-4 transition-[width] duration-150 lg:flex ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        }`}
        style={{ background: 'var(--surface-inverse)', color: '#fff' }}
      >
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!sidebarCollapsed}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="absolute -right-1 top-3 flex h-8 w-8 items-center justify-center rounded-full border border-white/20 text-white shadow-sm transition hover:bg-forest"
          style={{ background: 'var(--surface-inverse)' }}
        >
          <Icon name={sidebarCollapsed ? 'chevron-right' : 'chevron-left'} size={16} />
        </button>
        <NavLink
          to="/today"
          aria-label={sidebarCollapsed ? 'CWY Today' : undefined}
          className={`flex items-center text-white no-underline ${
            sidebarCollapsed ? 'justify-center' : 'gap-2.5 px-1'
          }`}
        >
          <img
            src="/cwy-mark.svg"
            alt="CWY"
            width={30}
            height={30}
            style={{ borderRadius: '7px' }}
          />
          {!sidebarCollapsed && <span className="text-[16px] font-extrabold">CWY</span>}
        </NavLink>
        <PrimaryNav collapsed={sidebarCollapsed} />
        <div className="mt-auto flex flex-col gap-3">
          <NavLink
            to="/learn/doubt"
            aria-label={sidebarCollapsed ? 'Ask a doubt' : undefined}
            title={sidebarCollapsed ? 'Ask a doubt' : undefined}
            style={({ isActive }) => sidebarLinkStyle(isActive, sidebarCollapsed)}
          >
            <Icon name="file-text" size={17} />
            <span className={sidebarCollapsed ? 'sr-only' : undefined}>Ask a doubt</span>
          </NavLink>
          {!sidebarCollapsed && (
            <div className="border-t pt-3" style={{ borderColor: 'rgba(255,255,255,.18)' }}>
              <ProfileMenu variant="sidebar" subtitle={subtitle} />
            </div>
          )}
        </div>
      </aside>

      <div
        className={`flex min-h-screen flex-col transition-[padding] duration-150 ${
          sidebarCollapsed ? 'lg:pl-[72px]' : 'lg:pl-64'
        }`}
      >
        <header
          className="sticky top-0 z-40 flex items-center justify-between gap-3 px-4 py-3"
          style={{ background: 'var(--surface-inverse)', color: '#fff' }}
        >
          <div className="flex items-center gap-3 lg:hidden">
            <button
              onClick={() => setDrawerOpen(true)}
              aria-label="Open menu"
              className="flex items-center justify-center rounded-lg p-1.5 transition hover:bg-white/10"
              style={{
                color: '#fff',
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
              }}
            >
              <Icon name="menu" size={22} />
            </button>
            <NavLink to="/today" className="flex items-center gap-2 text-white no-underline">
              <img
                src="/cwy-mark.svg"
                alt="CWY"
                width={30}
                height={30}
                style={{ borderRadius: '7px' }}
              />
              <span className="text-[16px] font-extrabold">CWY</span>
            </NavLink>
          </div>
          <div className="hidden items-center gap-2 lg:flex">
            <span className="text-sm font-semibold text-white/70">{subtitle}</span>
          </div>

          <div className="ml-auto flex items-center gap-2.5">
            <span
              className="hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold sm:inline-flex"
              style={{
                background: 'var(--orange-bg)',
                color: '#BA5A17',
                border: '1px solid var(--orange-fill)',
              }}
            >
              <Icon name="flame" size={14} /> <span data-numeric="">{garden.streak}</span>
            </span>
            <NotificationBadge />
            <div className={sidebarCollapsed ? undefined : 'lg:hidden'}>
              <ProfileMenu variant="topbar" />
            </div>
          </div>
        </header>

        <AnimatePresence>
          {drawerOpen && (
            <>
              <motion.div
                key="drawer-backdrop"
                className="fixed inset-0 z-40 lg:hidden"
                style={{ background: 'rgba(0,0,0,.45)' }}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={() => setDrawerOpen(false)}
              />
              <motion.aside
                key="drawer-panel"
                className="fixed left-0 top-0 z-50 flex h-full w-[270px] flex-none flex-col gap-4 p-4 lg:hidden"
                style={{ background: 'var(--surface-inverse)', color: '#fff' }}
                initial={{ x: -280 }}
                animate={{ x: 0 }}
                exit={{ x: -280 }}
                transition={{ type: 'tween', duration: 0.22, ease: 'easeOut' }}
              >
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2.5">
                    <img
                      src="/cwy-mark.svg"
                      alt="CWY"
                      width={28}
                      height={28}
                      style={{ borderRadius: '7px' }}
                    />
                    <span className="text-[15px] font-extrabold">CWY</span>
                  </div>
                  <button
                    onClick={() => setDrawerOpen(false)}
                    aria-label="Close menu"
                    className="rounded-lg p-1 transition hover:bg-white/10"
                    style={{ color: '#fff', border: 'none', background: 'transparent' }}
                  >
                    <Icon name="x" size={18} />
                  </button>
                </div>
                <PrimaryNav />
                <div className="mt-auto flex flex-col gap-3">
                  <NavLink to="/learn/doubt" style={({ isActive }) => sidebarLinkStyle(isActive)}>
                    <Icon name="file-text" size={17} />
                    <span>Ask a doubt</span>
                  </NavLink>
                  <div className="border-t pt-3" style={{ borderColor: 'rgba(255,255,255,.18)' }}>
                    <ProfileMenu variant="sidebar" subtitle={subtitle} />
                  </div>
                </div>
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        <SectionTabs section={section} />
        <main className="w-full flex-1 px-5 py-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
