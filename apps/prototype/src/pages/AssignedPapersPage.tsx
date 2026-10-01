/**
 * Assigned papers, and the homework from the same teachers.
 *
 * Shadows `@/pages/AssignedPapersPage`, whose whole body is a header and the
 * teacher-papers card; this is that, with the homework list above it. Homework
 * goes first because it is the thing with a deadline tonight.
 */
import { TeacherPapersCard } from '@/components/dashboard/TeacherPapersCard';
import { StudentPage, StudentPageHeader } from '@/components/ds';
import { HomeworkList } from '~/components/HomeworkFromTeacher';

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
