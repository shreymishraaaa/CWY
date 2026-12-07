import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import type { Board, Grade, MembershipRole, PlatformRole } from '@cwy/config/contracts';
import { ClassroomsManager } from '@/components/admin/ClassroomsManager';

interface PlatformStaffRow {
  kind: 'PLATFORM' | 'TENANT';
  membershipId: string | null;
  name: string;
  role: PlatformRole | MembershipRole;
  enabled: boolean;
}

interface CohortsResponse {
  academicYear: { id: string; label: string };
  grades: { board: Board; grade: Grade }[];
}

export function PlatformClassroomsPage() {
  const staff = useQuery({
    queryKey: ['platform', 'staff'],
    queryFn: () => apiGet<PlatformStaffRow[]>('/platform/staff'),
  });
  const cohorts = useQuery({
    queryKey: ['platform', 'cohorts'],
    queryFn: () => apiGet<CohortsResponse>('/platform/cohorts'),
  });

  return (
    <ClassroomsManager
      title="Classrooms"
      subtitle="CWY’s own classes. Assign teachers their subjects here — that is what gives them their students’ work."
      endpoint="/platform/classrooms"
      queryKey={['platform', 'classrooms']}
      cohorts={cohorts.data?.grades ?? []}
      cohortsLoaded={!cohorts.isPending}
      allowSection={false}
      teachers={(staff.data ?? [])
        .filter((row) => row.kind === 'TENANT' && row.enabled && row.membershipId)
        .map((row) => ({ membershipId: row.membershipId!, name: row.name }))}
    />
  );
}
