/**
 * The staff sidebar, with Author for every teacher.
 *
 * Shadows `@/components/AppShell`, which adds "Author" only in CWY's own
 * workspace — so the school's class teacher, the person the client asked
 * about, had no Author entry and got "not found" at `/teacher/author`. The
 * client's answer to "can a teacher author?" was yes, into their own school's
 * bank; see `pages/AuthorQuestionPage.tsx`.
 *
 * The three product entries are restated rather than imported because the
 * product builds its nav inside the component, where nothing can reach it.
 */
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
