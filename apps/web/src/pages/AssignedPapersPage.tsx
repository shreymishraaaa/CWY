// Existing teacher-published papers, given a permanent home under Tests & papers.
// The card keeps its current start/resume/report behaviour unchanged.
import { TeacherPapersCard } from '@/components/dashboard/TeacherPapersCard';
import { StudentPage, StudentPageHeader } from '@/components/ds';

export function AssignedPapersPage() {
  return (
    <StudentPage className="gap-4">
      <StudentPageHeader title="Assigned papers" subtitle="Papers published by your teachers." />
      <TeacherPapersCard />
    </StudentPage>
  );
}
