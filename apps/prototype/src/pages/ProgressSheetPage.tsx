/**
 * Progress — a sheet browser.
 *
 * Shadows `@/pages/ProgressDashboardPage`. The product's version is a second
 * report in its own right: a score line chart, a topic-confidence grid and an
 * effort band, none of which a student can act on. The prototype shows one thing
 * instead — pick a paper, read its mastery sheet — because the rule for this
 * build is that a result is only ever shown one way.
 *
 * The trend is not lost, it moved into the picker: each paper carries its
 * percentage and its five-band ramp, so the run of cards left-to-right IS the
 * shape the line chart used to draw, and every point on it opens.
 *
 * The sheet itself is `~/components/MasterySheet`, the same component
 * `/reports/:spId` renders, so the two surfaces cannot drift.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { decodeClaims, boardGradeLabel } from '@/lib/auth';
import { BIN_LABEL, BIN_ORDER, binRamp } from '@/lib/bins';
import { StudentPage, StudentPageHeader } from '@/components/ds';
import { MasterySheet } from '~/components/MasterySheet';
import type { BinColor } from '@cwy/config/contracts';
import type { MasterySheetOption } from '~/mock/masterySheet';

const MODE_LABEL: Record<string, string> = {
  EXAM: 'Exam',
  MINI_TEST: 'Mini test',
  PRACTICE: 'Practice',
};

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** The five bands of one paper, as a single proportional bar. */
function RampBar({ counts }: { counts: Record<BinColor, number> }) {
  const total = BIN_ORDER.reduce((s, b) => s + counts[b], 0) || 1;
  return (
    <div
      className="flex h-1.5 w-full overflow-hidden rounded-full"
      style={{ background: 'var(--track)' }}
      role="img"
      aria-label={BIN_ORDER.map((b) => `${BIN_LABEL[b]} ${counts[b]}`).join(', ')}
    >
      {BIN_ORDER.filter((b) => counts[b] > 0).map((b) => (
        <div
          key={b}
          style={{ width: `${(counts[b] / total) * 100}%`, background: binRamp(b).border }}
        />
      ))}
    </div>
  );
}

export function ProgressDashboardPage() {
  const claims = useMemo(() => decodeClaims(), []);
  const sid = claims?.sub ?? '';
  const [picked, setPicked] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['mastery-sheets', sid],
    enabled: Boolean(sid),
    queryFn: () => apiGet<MasterySheetOption[]>(`/students/${sid}/mastery-sheets`),
  });

  const papers = data ?? [];
  // Newest paper until the student picks another; `picked` can outlive a refetch,
  // so fall back rather than trusting it to still be in the list.
  const selected =
    papers.find((p) => p.studentPaperId === picked)?.studentPaperId ?? papers[0]?.studentPaperId;

  return (
    <StudentPage className="gap-4">
      <StudentPageHeader
        title="My progress"
        subtitle={boardGradeLabel(claims)}
        action={
          selected && (
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded-full px-3.5 py-2 text-xs font-bold transition"
              style={{ background: 'var(--paper-sunk)', color: 'var(--ink-2)' }}
            >
              Print sheet
            </button>
          )
        }
      />

      {isLoading ? (
        <div
          className="h-24 animate-pulse rounded-2xl"
          style={{ background: 'var(--surface-sunk)' }}
        />
      ) : isError ? (
        <p className="p-6 text-center" style={{ color: 'var(--ink-3)' }}>
          Couldn't load your papers.
        </p>
      ) : papers.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed p-10 text-center"
          style={{ borderColor: 'var(--border-strong)', background: 'var(--surface-card)' }}
        >
          <p className="font-bold" style={{ color: 'var(--text-body)' }}>
            No papers yet
          </p>
          <p className="mt-1 text-sm" style={{ color: 'var(--ink-3)' }}>
            Sit a paper and your sheet appears here.
          </p>
        </div>
      ) : (
        <>
          {/* The picker. Left to right is oldest-last, so the run of percentages
              reads as the trend the line chart used to draw. */}
          <section aria-label="Choose a paper">
            <h2 className="mb-2 text-sm font-bold" style={{ color: 'var(--text-body)' }}>
              Your papers
            </h2>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {papers.map((p) => {
                const active = p.studentPaperId === selected;
                return (
                  <button
                    key={p.studentPaperId}
                    type="button"
                    onClick={() => setPicked(p.studentPaperId)}
                    aria-pressed={active}
                    className="flex w-44 flex-none flex-col gap-1.5 rounded-xl px-3 py-2.5 text-left transition"
                    style={{
                      background: active ? 'var(--brand-lime-soft)' : 'var(--surface-card)',
                      border: `1px solid ${active ? 'var(--brand-ink)' : 'var(--border-default)'}`,
                      boxShadow: active ? 'var(--shadow-sm)' : undefined,
                    }}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span
                        className="truncate text-[11px] font-bold uppercase tracking-wide"
                        style={{ color: 'var(--ink-3)' }}
                      >
                        {p.subject}
                      </span>
                      <span
                        data-numeric=""
                        className="flex-none text-sm font-extrabold"
                        style={{ color: 'var(--text-strong)' }}
                      >
                        {p.percentage}%
                      </span>
                    </span>

                    <span
                      className="line-clamp-2 text-[12px] font-semibold leading-snug"
                      style={{ color: 'var(--text-body)' }}
                    >
                      {p.title}
                    </span>

                    <RampBar counts={p.binCounts} />

                    <span className="text-[10px] font-semibold" style={{ color: 'var(--ink-3)' }}>
                      {MODE_LABEL[p.mode] ?? p.mode} · {fmtDate(p.date)}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {selected && <MasterySheet spId={selected} />}
        </>
      )}
    </StudentPage>
  );
}
