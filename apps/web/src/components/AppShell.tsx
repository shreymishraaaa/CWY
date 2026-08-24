// Staff app shell — teacher and counsellor navigation for the staff surface.
// The paper workspace is the teacher's front door; the question-bank Author
// entry is added only when the resolved workspace is CWY's first-party tenant.
import { SidebarShell, type ShellNavItem } from '@/components/SidebarShell';
import { useClaims } from '@/hooks/useSession';
import { isFirstParty } from '@/lib/tenant';

const TEACHER_NAV: ShellNavItem[] = [
  { to: '/teacher/papers', label: 'My papers', icon: 'file-text' },
  { to: '/teacher/analytics', label: 'Analytics', icon: 'bar-chart' },
  { to: '/teacher/reports', label: 'Review queue', icon: 'layers' },
];

export function AppShell() {
  const claims = useClaims();
  const nav =
    claims?.role === 'TEACHER'
      ? isFirstParty
        ? [...TEACHER_NAV, { to: '/teacher/author', label: 'Author', icon: 'book' as const }]
        : TEACHER_NAV
      : [{ to: '/teacher/analytics', label: 'Analytics', icon: 'bar-chart' as const }];

  // No subtitle: the header's RoleBadge already says "Teacher", and passing the
  // same label alongside it printed the role twice.
  return <SidebarShell nav={nav} homeTo="/teacher" collapseKey="cwy-staff-sidebar-collapsed" />;
}
