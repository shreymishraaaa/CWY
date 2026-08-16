// Bucket drill-down — clicking a mastery-sack slice/legend row in
// MasteryDistribution lands here: just the questions in that sack, from the
// same question-wise report (no new endpoint, filtered client-side).
import type { BinColor, QuestionWiseRow } from '@/types';
import { BIN_FILL, BIN_LABEL, BIN_NOTE, BIN_VAR_KEY } from '@/lib/bins';

function fmt(s: number): string {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m ? `${m}m ${r}s` : `${r}s`;
}

export function BucketDrillDown({
  bin,
  rows,
  onBack,
}: {
  bin: BinColor;
  rows: QuestionWiseRow[];
  onBack: () => void;
}) {
  const filtered = rows.filter((r) => r.finalBin === bin);
  const key = BIN_VAR_KEY[bin];

  return (
    <div>
      <button
        type="button"
        onClick={onBack}
        className="mb-4 text-sm font-semibold text-ink-soft hover:text-forest"
      >
        View summary
      </button>

      <div
        className="mb-4 flex items-center gap-4 rounded-2xl p-5"
        style={{ background: `var(--${key}-bg)` }}
      >
        <div
          className="flex h-14 w-14 flex-none items-center justify-center rounded-2xl text-xl font-extrabold text-white"
          style={{ background: BIN_FILL[bin] }}
        >
          {filtered.length}
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span
              className="text-lg font-extrabold tracking-tight"
              style={{ color: 'var(--text-strong)' }}
            >
              {BIN_LABEL[bin]} sack
            </span>
            <span
              className="rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white"
              style={{ background: `var(--${key}-text)` }}
            >
              {BIN_NOTE[bin]}
            </span>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="py-6 text-center text-sm" style={{ color: 'var(--ink-3)' }}>
          No questions landed in this sack.
        </p>
      ) : (
        <div
          className="rounded-2xl"
          style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}
        >
          {filtered.map((r, i) => (
            <div
              key={r.questionId}
              className="flex items-center gap-3 px-4 py-3"
              style={i > 0 ? { borderTop: '1px solid var(--border-default)' } : undefined}
            >
              <div className="flex-1">
                <div className="text-sm font-bold" style={{ color: 'var(--text-strong)' }}>
                  Q{r.qNumber} · {r.topicName}
                </div>
                <div className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
                  {r.subtopicName}
                </div>
              </div>
              <span
                className="text-xs font-semibold"
                style={{ color: r.overTime ? 'var(--orange-text)' : 'var(--ink-2)' }}
              >
                {fmt(r.secondsTaken)}
              </span>
              <span
                className="w-14 text-right text-sm font-extrabold"
                style={{ color: 'var(--brand-forest)' }}
              >
                {r.marksEarned}/{r.maxMarks}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
