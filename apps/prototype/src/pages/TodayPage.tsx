/**
 * Today, with the homework a teacher has sent on top.
 *
 * Shadows `@/pages/DashboardPage` by WRAPPING it, not by copying it: the
 * product's page is imported by its file path, which the `@/pages/…` alias does
 * not match, and rendered unchanged beneath the banner. A 224-line fork to add
 * one line would be exactly the second copy that drifts.
 */
import { DashboardPage as ProductToday } from '../../../web/src/pages/DashboardPage';
import { HomeworkBanner } from '~/components/HomeworkFromTeacher';

export function DashboardPage() {
  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <HomeworkBanner />
      <ProductToday />
    </div>
  );
}
