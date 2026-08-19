/**
 * School admin → Classrooms.
 *
 * A classroom is a board, a grade and — optionally — a section, and it is what
 * every other relationship hangs off: enrolment is what makes a student a
 * teacher's student, and the subject a teacher holds HERE is what decides whose
 * paper they may set and whose results they may read.
 *
 * The board and grade lists come from the school's curriculum selection, not
 * from the enums. A school that has not said it runs Class 12 cannot create a
 * Class 12 classroom, and the absence propagates from one screen rather than
 * being re-checked on each.
 *
 * The screen itself is components/admin/ClassroomsManager, shared with the
 * platform console — this file is the school's configuration of it: the school's
 * own staff, the school's own curriculum selection, and sections, which a school
 * has and CWY's own workspace does not.
 */
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import type { CurriculumSelectionDTO, MembershipRole } from '@cwy/config/contracts';
import { ClassroomsManager } from '@/components/admin/ClassroomsManager';

interface StaffRow {
  membershipId: string;
  name: string;
  role: MembershipRole;
  status: string;
}

export function SchoolClassroomsPage() {
  const staff = useQuery({
    queryKey: ['tenant-admin', 'staff'],
    queryFn: () => apiGet<StaffRow[]>('/tenant-admin/staff'),
  });
  const selection = useQuery({
    queryKey: ['tenant-admin', 'curriculum'],
    queryFn: () => apiGet<CurriculumSelectionDTO>('/tenant-admin/curriculum'),
  });

  return (
    <ClassroomsManager
      title="Classrooms"
      subtitle="A class is a board, a grade and a section. Assign teachers their subjects here — that is what gives them their students’ work."
      endpoint="/tenant-admin/classrooms"
      queryKey={['tenant-admin', 'classrooms']}
      cohorts={selection.data?.grades ?? []}
      cohortsLoaded={!selection.isPending}
      teachers={(staff.data ?? []).filter(
        (member) =>
          member.status === 'ACTIVE' && (member.role === 'TEACHER' || member.role === 'COUNSELLOR'),
      )}
    />
  );
}
