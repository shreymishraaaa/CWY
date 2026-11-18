// Staff app shell — teacher and counsellor navigation for the staff surface.
// The paper workspace is the teacher's front door. Every teacher authors —
// into CWY's shared bank in CWY's own workspace, into their own school's bank
// in a school (the server decides which) — so Author is in every teacher's nav.
import { SidebarShell, type ShellNavItem } from '@/components/SidebarShell';
import { useClaims } from '@/hooks/useSession';
import { TeacherYearSwitcher } from '@/components/teacher/TeacherYearSwitcher';
import { useTeacherYear } from '@/hooks/useTeacherYear';

const TEACHER_NAV: ShellNavItem[] = [
  { to: '/teacher/papers', label: 'My papers', icon: 'file-text' },
  { to: '/teacher/analytics', label: 'Analytics', icon: 'bar-chart' },
  { to: '/teacher/reports', label: 'Review queue', icon: 'layers' },
  { to: '/teacher/author', label: 'Author', icon: 'book' },
  // Students who have moved on from this teacher's classes, and what they sat.
  { to: '/teacher/past-records', label: 'Past records', icon: 'scan' },
];

/** Only for a class teacher: the class they look after this year. */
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

  // No subtitle: the header's RoleBadge already says "Teacher", and passing the
  // same label alongside it printed the role twice. The year switcher (and
  // "Class teacher · 10-A") sits beside it: every list below reads one year.
  return (
    <SidebarShell
      nav={nav}
      homeTo="/teacher"
      collapseKey="cwy-staff-sidebar-collapsed"
      headerExtras={<TeacherYearSwitcher />}
    />
  );
}
