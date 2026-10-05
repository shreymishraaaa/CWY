/**
 * Where a submitted paper lands.
 *
 * Shadows `@/pages/ReportPage`, so every route into a finished paper — an exam
 * submitted through ExamSubmitFlow, a practice paper, a mini test, a diagnostic
 * — arrives here. The five-tab report is not reachable in the prototype; the
 * tabs became columns on the sheet.
 *
 * The page is only a frame: the sheet itself is `~/components/MasterySheet`,
 * shared with the Progress tab so the two cannot drift.
 */
import { useParams } from 'react-router-dom';
import { StudentPage, StudentPageHeader } from '@/components/ds';
import { MasterySheet } from '~/components/MasterySheet';

export function ReportPage() {
  const { spId = '' } = useParams();

  return (
    <StudentPage className="gap-4">
      <StudentPageHeader
        breadcrumbs={[{ label: 'Tests & papers', to: '/tests' }, { label: 'Report' }]}
        title="Your report"
        subtitle="One sheet, five bands. Green at the top is what you own; the rows below it are the marks still waiting for you."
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

      <MasterySheet spId={spId} />
    </StudentPage>
  );
}
