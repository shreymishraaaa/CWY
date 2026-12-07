import { useClaims } from '@/hooks/useSession';
import { SidebarShell, type ShellNavItem } from '@/components/SidebarShell';
import { isFirstParty } from '@/lib/tenant';

const PLATFORM_NAV: ShellNavItem[] = [
  { to: '/admin/schools', label: 'Schools', icon: 'home' },
  { to: '/admin/curriculum', label: 'Curriculum', icon: 'book' },
  { to: '/admin/syllabus', label: 'Syllabus', icon: 'list-tree' },
  { to: '/admin/papers', label: 'Past papers', icon: 'file-text' },
  { to: '/admin/question-bank', label: 'Question bank', icon: 'layers' },
  { to: '/admin/staff', label: 'Staff', icon: 'users' },
];

const SUPER_ADMIN_NAV: ShellNavItem[] = [
  { to: '/admin/handwriting', label: 'Handwriting reader', icon: 'scan' },
];

const SCHOOL_NAV: ShellNavItem[] = [
  { to: '/admin/curriculum', label: 'Curriculum', icon: 'book' },
  { to: '/admin/staff', label: 'Staff', icon: 'user' },
  { to: '/admin/classrooms', label: 'Classrooms', icon: 'layers' },
  { to: '/admin/students', label: 'Students', icon: 'users' },
  { to: '/admin/books', label: 'Books', icon: 'book' },
  { to: '/admin/settings', label: 'Settings', icon: 'settings' },
  { to: '/admin/audit', label: 'Activity', icon: 'file-text' },
];

export function AdminShell() {
  const claims = useClaims();
  const platform = claims && claims.platformRole !== 'USER';

  if (!claims) return null;

  const usePlatformNav = Boolean(platform) && isFirstParty;
  const superAdmin = claims.platformRole === 'PLATFORM_SUPER_ADMIN';
  const platformNav = superAdmin ? [...PLATFORM_NAV, ...SUPER_ADMIN_NAV] : PLATFORM_NAV;

  return (
    <SidebarShell
      nav={usePlatformNav ? platformNav : SCHOOL_NAV}
      homeTo="/admin"
      collapseKey="cwy-admin-sidebar-collapsed"
      headerExtras={
        platform && !isFirstParty ? (
          <a
            href="/admin/schools"
            className="text-sm font-semibold no-underline"
            style={{ color: 'var(--text-accent)' }}
          >
            ← CWY admin
          </a>
        ) : undefined
      }
    />
  );
}
