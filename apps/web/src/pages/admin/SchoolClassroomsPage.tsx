import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import type { CurriculumSelectionDTO, TenantStaffMemberDTO } from '@cwy/config/contracts';
import { ClassroomsManager } from '@/components/admin/ClassroomsManager';

export function SchoolClassroomsPage() {
  const staff = useQuery({
    queryKey: ['tenant-admin', 'staff'],
    queryFn: () => apiGet<TenantStaffMemberDTO[]>('/tenant-admin/staff'),
  });
  const selection = useQuery({
    queryKey: ['tenant-admin', 'curriculum'],
    queryFn: () => apiGet<CurriculumSelectionDTO>('/tenant-admin/curriculum'),
  });
  const offered = useMemo(() => new Set(selection.data?.chapterIds ?? []), [selection.data]);

  return (
    <ClassroomsManager
      title={selection.data ? `Classrooms · ${selection.data.academicYear.label}` : 'Classrooms'}
      subtitle="A class is a board, a grade and a section. Assign teachers their subjects here — that is what gives them their students’ work."
      endpoint="/tenant-admin/classrooms"
      queryKey={['tenant-admin', 'classrooms']}
      cohorts={selection.data?.grades ?? []}
      cohortsLoaded={!selection.isPending}
      offeredChapterIds={offered}
      classTeachers
      classPanels
      teachers={(staff.data ?? [])
        .filter(
          (member) =>
            member.status === 'ACTIVE' &&
            (member.role === 'TEACHER' || member.role === 'COUNSELLOR'),
        )
        .map((member) => ({
          membershipId: member.membershipId,
          name: member.name,
          canBeClassTeacher: member.role === 'TEACHER',
        }))}
    />
  );
}
