import { useClaims } from '@/hooks/useSession';
import { AppShell } from '@/components/AppShell';
import { GardenShell } from '@/components/GardenShell';

export function RoleShell() {
  const role = useClaims()?.role;
  return role === 'TEACHER' || role === 'COUNSELLOR' || role === 'SCHOOL_ADMIN' ? (
    <AppShell />
  ) : (
    <GardenShell />
  );
}
