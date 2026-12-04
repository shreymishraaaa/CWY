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
      <TeacherPapersCard />
      <HomeworkList />
    </StudentPage>
  );
}
