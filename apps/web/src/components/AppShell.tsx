import { SidebarShell, type ShellNavItem } from '@/components/SidebarShell';
import { useClaims } from '@/hooks/useSession';
import { TeacherYearSwitcher } from '@/components/teacher/TeacherYearSwitcher';
import { useTeacherYear } from '@/hooks/useTeacherYear';

const TEACHER_NAV: ShellNavItem[] = [
  { to: '/teacher/papers', label: 'My papers', icon: 'file-text' },
  { to: '/teacher/analytics', label: 'Analytics', icon: 'bar-chart' },
  { to: '/teacher/reports', label: 'Review queue', icon: 'layers' },
  { to: '/teacher/author', label: 'Author', icon: 'book' },
  { to: '/teacher/past-records', label: 'Past records', icon: 'scan' },
];

const MY_CLASS: ShellNavItem = { to: '/teacher/class', label: 'My class', icon: 'users' };

export function AppShell() {
  const claims = useClaims();
  const { years } = useTeacherYear();
  const classTeacher = (years?.classTeacherOf.length ?? 0) > 0;
  const nav =
    claims?.role === 'TEACHER'
      ? classTeacher
        ? [TEACHER_NAV[0]!, MY_CLASS, ...TEACHER_NAV.slice(1)]
        : TEACHER_NAV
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
