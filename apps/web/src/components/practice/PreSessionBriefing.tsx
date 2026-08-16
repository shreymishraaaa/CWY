// (4) Pre-session briefing: formulas to brush up + your common errors → Start.
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import type { CommonErrorGroup, FormulaItem } from '@/types';

export function PreSessionBriefing({ onStart }: { onStart: () => void }) {
  const formulas = useQuery({
    queryKey: ['practice-formulas'],
    queryFn: () => apiGet<FormulaItem[]>('/practice/formulas'),
  });
  const errors = useQuery({
    queryKey: ['practice-common-errors'],
    queryFn: () => apiGet<CommonErrorGroup[]>('/practice/common-errors'),
  });

  return (
    <div className="space-y-4">
      {/* Formulas to brush up */}
      <section
        className="rounded-2xl p-4"
        style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}
      >
        <h3 className="mb-2 text-sm font-bold" style={{ color: 'var(--text-body)' }}>
          Formulas to brush up
        </h3>
        {formulas.isLoading ? (
          <p className="text-sm" style={{ color: 'var(--ink-3)' }}>
            Loading…
          </p>
        ) : (formulas.data ?? []).length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--ink-3)' }}>
            Nothing flagged — you're on top of your formulas!
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {(formulas.data ?? []).map((f) => (
              <span
                key={f.subtopicId}
                className="rounded-full px-2.5 py-1 text-xs font-semibold"
                style={{ background: 'var(--orange-bg)', color: 'var(--orange-text)' }}
              >
                {f.subtopicName}
                {f.theoryRef ? ` · ${f.theoryRef}` : ''}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Your common errors */}
      <section
        className="rounded-2xl p-4"
        style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}
      >
        <h3 className="mb-2 text-sm font-bold" style={{ color: 'var(--text-body)' }}>
          Your common errors
        </h3>
        {errors.isLoading ? (
          <p className="text-sm" style={{ color: 'var(--ink-3)' }}>
            Loading…
          </p>
        ) : (errors.data ?? []).length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--ink-3)' }}>
            No recurring errors — keep it up!
          </p>
        ) : (
          <ul className="space-y-2 text-sm">
            {(errors.data ?? []).map((g) => (
              <li key={g.subtopicId}>
                <span className="font-semibold" style={{ color: 'var(--text-body)' }}>
                  {g.subtopicName}:
                </span>{' '}
                <span style={{ color: 'var(--ink-2)' }}>
                  {g.errors.map((e) => e.description).join('; ')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <button
        onClick={onStart}
        className="w-full rounded-2xl px-4 py-3 font-bold text-white transition"
        style={{ background: 'var(--action-bg)' }}
      >
        Start practice
      </button>
    </div>
  );
}
