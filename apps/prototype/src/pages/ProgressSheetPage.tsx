/**
 * Progress — a sheet browser.
 *
 * Shadows `@/pages/ProgressDashboardPage`. The page is only a frame: everything
 * on it is `~/components/StudentProgress`, which the teacher's per-student view
 * also renders. That sharing is the point — a teacher at a PTM has to be
 * looking at the page the child is looking at, and two copies of a report drift
 * the moment one of them gains a column.
 */
import { useMemo } from 'react';
import { decodeClaims, boardGradeLabel } from '@/lib/auth';
import { StudentPage, StudentPageHeader } from '@/components/ds';
import { StudentProgress } from '~/components/StudentProgress';

export function ProgressDashboardPage() {
  const claims = useMemo(() => decodeClaims(), []);
  const sid = claims?.sub ?? '';

  return (
    <StudentPage className="gap-4">
      <StudentPageHeader
        title="My progress"
        subtitle={boardGradeLabel(claims)}
        action={
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-full px-3.5 py-2 text-xs font-bold transition"
            style={{ background: 'var(--paper-sunk)', color: 'var(--ink-2)' }}
          >
            Print sheet
          </button>
        }
      />

      <StudentProgress studentId={sid} />
    </StudentPage>
  );
}
