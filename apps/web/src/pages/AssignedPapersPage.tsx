// Homework and papers from the student's teachers. Homework goes first because
// it is the thing with a deadline tonight; the card keeps its existing
// start/resume/report behaviour unchanged.
import { TeacherPapersCard } from '@/components/dashboard/TeacherPapersCard';
import { HomeworkList } from '@/components/dashboard/HomeworkFromTeacher';
import { StudentPage, StudentPageHeader } from '@/components/ds';

export function AssignedPapersPage() {
  return (
    <StudentPage className="gap-4">
      <StudentPageHeader
        title="Assigned papers"
        subtitle="Homework and papers from your teachers."
      />
      <HomeworkList />
      <TeacherPapersCard />
    </StudentPage>
  );
}
