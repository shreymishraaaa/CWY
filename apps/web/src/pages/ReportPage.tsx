// (4) Report / results page — tabbed, inside the brand app shell.
// Each tab fetches on demand (API computes-or-serves-from-cache).
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { StudentPage, StudentPageHeader } from '@/components/ds';
import { MarksBreakdown } from '@/components/reports/MarksBreakdown';
import { QuestionWiseTable } from '@/components/reports/QuestionWiseTable';
import { QuestionLog } from '@/components/reports/QuestionLog';
import { TopicBarChart } from '@/components/reports/TopicBarChart';
import { TimeAnalysisChart } from '@/components/reports/TimeAnalysisChart';

type TabKey = 'marks' | 'questions' | 'log' | 'topics' | 'time';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'marks', label: 'Marks summary' },
  { key: 'questions', label: 'Question view' },
  { key: 'log', label: 'Question log' },
  { key: 'topics', label: 'Topic chart' },
  { key: 'time', label: 'Time analysis' },
];

export function ReportPage() {
  const { spId = '' } = useParams();
  const [tab, setTab] = useState<TabKey>('marks');

  return (
    <StudentPage className="gap-4">
      <StudentPageHeader
        breadcrumbs={[{ label: 'Tests & papers', to: '/tests' }, { label: 'Report' }]}
        title="Your report"
      />

      <div
        className="flex gap-1.5 overflow-x-auto rounded-2xl p-1.5"
        style={{ background: 'var(--paper-sunk)' }}
        role="tablist"
      >
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className="shrink-0 rounded-xl px-3.5 py-2 text-sm font-bold transition"
            style={
              tab === t.key
                ? {
                    background: 'var(--surface-card)',
                    color: 'var(--brand-forest)',
                    boxShadow: 'var(--shadow-sm)',
                  }
                : { color: 'var(--ink-2)' }
            }
          >
            {t.label}
          </button>
        ))}
      </div>

      <div>
        {tab === 'marks' && <MarksBreakdown spId={spId} />}
        {tab === 'questions' && <QuestionWiseTable spId={spId} />}
        {tab === 'log' && <QuestionLog spId={spId} />}
        {tab === 'topics' && <TopicBarChart spId={spId} />}
        {tab === 'time' && <TimeAnalysisChart spId={spId} />}
      </div>
    </StudentPage>
  );
}
