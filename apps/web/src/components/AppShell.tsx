// Staff app shell — teachers and admins.
//
// Was a forest top bar with pill links while students had a sidebar, which meant
// the two roles navigated differently for no reason anyone could name. Both now
// render components/SidebarShell; this file is the staff configuration of it.
import { roleLabel } from '@/lib/auth';
import { useClaims } from '@/hooks/useSession';
import { SidebarShell, type ShellNavItem } from '@/components/SidebarShell';

const NAV: ShellNavItem[] = [
  { to: '/teacher/dashboard', label: 'Dashboard', icon: 'home' },
  { to: '/teacher/analytics', label: 'Analytics', icon: 'bar-chart' },
  { to: '/teacher/author', label: 'Author', icon: 'file-text' },
  { to: '/teacher/reports', label: 'Review queue', icon: 'layers' },
];

export function AppShell() {
  const claims = useClaims();

  return (
    <SidebarShell
      nav={NAV}
      homeTo="/teacher"
      subtitle={roleLabel(claims)}
      collapseKey="cwy-staff-sidebar-collapsed"
    />
  );
}
