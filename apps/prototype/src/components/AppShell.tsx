import { SidebarShell, type ShellNavItem } from '@/components/SidebarShell';
import { useClaims } from '@/hooks/useSession';
import { TeacherYearSwitcher } from '@/components/teacher/TeacherYearSwitcher';

const TEACHER_NAV: ShellNavItem[] = [
  { to: '/teacher/papers', label: 'My papers', icon: 'file-text' },
  { to: '/teacher/analytics', label: 'Analytics', icon: 'bar-chart' },
  { to: '/teacher/reports', label: 'Review queue', icon: 'layers' },
  { to: '/teacher/author', label: 'Author', icon: 'book' },
];

export function AppShell() {
  const claims = useClaims();
  const nav =
    claims?.role === 'TEACHER'
      ? TEACHER_NAV
      : [{ to: '/teacher/analytics', label: 'Analytics', icon: 'bar-chart' as const }];
  return (
    <SidebarShell
      nav={nav}
      homeTo="/teacher"
      collapseKey="cwy-staff-sidebar-collapsed"
      headerExtras={<TeacherYearSwitcher />}
    />
  );
}
