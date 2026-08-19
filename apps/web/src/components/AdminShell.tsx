// Admin shell — the same SidebarShell every other role uses, configured for
// administration. Deliberately not a new kind of chrome: an admin who also
// teaches should not have to learn a second navigation.
//
// The nav differs by WHERE the admin is, because the two admin surfaces are
// genuinely different jobs:
//
//   /admin/* at the root domain   platform operator — manages schools and CWY's
//                                 own teaching staff
//   /admin/* at a school URL      school admin — manages that school
//
// `/admin` itself holds no screen: it is the admin login when signed out and a
// forward to the first nav entry when signed in.
//
// A platform operator has no roster or settings to show for any SCHOOL, because
// managing tenants gives them no view inside one. Curriculum and Classrooms are
// not exceptions to that: the tree is CWY's own, and the classes are the
// first-party workspace's own — CWY's teachers, teaching CWY's direct students.
import { useClaims } from '@/hooks/useSession';
import { SidebarShell, type ShellNavItem } from '@/components/SidebarShell';
import { isFirstParty } from '@/lib/tenant';

// Classrooms is here for the same reason it is in a school's nav: CWY's own
// workspace has teachers and students, and a teacher reaches a class by holding
// a subject in it. It sits after Staff because it reads that list.
const PLATFORM_NAV: ShellNavItem[] = [
  // Schools takes 'home' so that Classrooms can keep the 'layers' glyph it has
  // in the school console — the same destination should not change icon
  // depending on which console you are in.
  { to: '/admin/schools', label: 'Schools', icon: 'home' },
  { to: '/admin/curriculum', label: 'Curriculum', icon: 'book' },
  { to: '/admin/staff', label: 'Staff', icon: 'users' },
  { to: '/admin/classrooms', label: 'Classrooms', icon: 'layers' },
];

// Ordered the way a new school is actually set up: choose what you teach, add
// the people who teach it, put them in classrooms, then bring the students in.
// Each step reads the one above it, so the order is not a preference.
const SCHOOL_NAV: ShellNavItem[] = [
  { to: '/admin/curriculum', label: 'Curriculum', icon: 'book' },
  { to: '/admin/staff', label: 'Staff', icon: 'user' },
  { to: '/admin/classrooms', label: 'Classrooms', icon: 'layers' },
  { to: '/admin/students', label: 'Students', icon: 'users' },
  { to: '/admin/settings', label: 'Settings', icon: 'settings' },
  { to: '/admin/audit', label: 'Activity', icon: 'file-text' },
];

export function AdminShell() {
  const claims = useClaims();
  const platform = claims && claims.platformRole !== 'USER';

  // Keeping non-admins out is RequireSurface's job in the route table; by the
  // time this renders the surface already matched. Held until the account lands
  // so the navigation below is never chosen on an empty cache.
  if (!claims) return null;

  // A platform operator at the root domain gets the platform console. The same
  // operator visiting a school URL gets that school's console instead — which is
  // the support path, and is audited server-side.
  const usePlatformNav = Boolean(platform) && isFirstParty;

  return (
    <SidebarShell
      nav={usePlatformNav ? PLATFORM_NAV : SCHOOL_NAV}
      homeTo="/admin"
      collapseKey="cwy-admin-sidebar-collapsed"
    />
  );
}
