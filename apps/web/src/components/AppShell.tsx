// Staff app shell — teachers and admins.
//
// Was a forest top bar with pill links while students had a sidebar, which meant
// the two roles navigated differently for no reason anyone could name. Both now
// render components/SidebarShell; this file is the staff configuration of it.
import { SidebarShell, type ShellNavItem } from '@/components/SidebarShell';

const NAV: ShellNavItem[] = [
  { to: '/teacher/dashboard', label: 'Dashboard', icon: 'home' },
  { to: '/teacher/analytics', label: 'Analytics', icon: 'bar-chart' },
  { to: '/teacher/author', label: 'Author', icon: 'file-text' },
  { to: '/teacher/reports', label: 'Review queue', icon: 'layers' },
];

export function AppShell() {
  // No subtitle: the header's RoleBadge already says "Teacher", and passing the
  // same label alongside it printed the role twice.
  return <SidebarShell nav={NAV} homeTo="/teacher" collapseKey="cwy-staff-sidebar-collapsed" />;
}
