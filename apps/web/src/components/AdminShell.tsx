// Admin shell — the same SidebarShell every other role uses, configured for
// administration. Deliberately not a new kind of chrome: an admin who also
// teaches should not have to learn a second navigation.
//
// The nav differs by WHERE the admin is, because the two admin surfaces are
// genuinely different jobs:
//
//   /admin at the root domain   platform operator — manages schools
//   /admin at a school URL      school admin — manages that school
//
// A platform operator has no roster, staff list or settings to show, because
// managing tenants gives them no view inside one.
import { Navigate } from 'react-router-dom';
import { roleLabel } from '@/lib/auth';
import { useClaims } from '@/hooks/useSession';
import { SidebarShell, type ShellNavItem } from '@/components/SidebarShell';
import { isFirstParty } from '@/lib/tenant';

const PLATFORM_NAV: ShellNavItem[] = [
  { to: '/admin', label: 'Schools', icon: 'layers' },
  { to: '/admin/operators', label: 'Operators', icon: 'users' },
];

const SCHOOL_NAV: ShellNavItem[] = [
  { to: '/admin', label: 'Students', icon: 'users' },
  { to: '/admin/staff', label: 'Staff', icon: 'user' },
  { to: '/admin/classes', label: 'Classes', icon: 'layers' },
  { to: '/admin/settings', label: 'Settings', icon: 'settings' },
  { to: '/admin/audit', label: 'Activity', icon: 'file-text' },
];

export function AdminShell() {
  const claims = useClaims();
  const platform = claims && claims.platformRole !== 'USER';

  // Anyone without administrative standing is redirected rather than shown a
  // console whose every request would 403.
  // Held until the account lands, so the redirect below is never decided on
  // an empty cache.
  if (!claims) return null;
  if (!platform && claims.role !== 'SCHOOL_ADMIN') {
    return <Navigate to={claims.role === 'STUDENT' ? '/today' : '/teacher'} replace />;
  }

  // A platform operator at the root domain gets the platform console. The same
  // operator visiting a school URL gets that school's console instead — which is
  // the support path, and is audited server-side.
  const usePlatformNav = Boolean(platform) && isFirstParty;

  return (
    <SidebarShell
      nav={usePlatformNav ? PLATFORM_NAV : SCHOOL_NAV}
      homeTo="/admin"
      subtitle={roleLabel(claims)}
      collapseKey="cwy-admin-sidebar-collapsed"
    />
  );
}
