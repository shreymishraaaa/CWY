// Study — choose how to attempt today's questions, then jump into the real
// flow behind each mode. Batch size is a client-side preference only (not yet
// persisted server-side); Rapid Fire reuses the untimed Practice flow framed
// as a sprint until a dedicated timed mode exists on the backend.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import type { CommonErrorGroup, FormulaItem } from '@/types';
import { Icon } from '@/components/garden';

const REFERENCE_PAPER_ID = 'paper_cbse10_mock1';

type ModeKey = 'rapid' | 'practice' | 'full' | 'study';

const MODES: { key: ModeKey; name: string; meta: string; blurb: string; varKey: string }[] = [
  { key: 'rapid', name: 'Rapid Fire', meta: 'Practice · sprint', blurb: 'Speed through a topic — race the clock, no hints.', varKey: 'orange' },
  { key: 'practice', name: 'Practice', meta: 'Untimed · full scaffold', blurb: 'Full hints and worked examples at every step.', varKey: 'green' },
  { key: 'full', name: 'Full Attempt', meta: 'Exam conditions', blurb: 'A full board paper under real timing — report at the end.', varKey: 'blue' },
  { key: 'study', name: 'Study Mode', meta: 'Self-paced, no scoring', blurb: 'Read theory and formulas, or rebuild from the ground up.', varKey: 'purple' },
];

export function StudyPage() {
  const navigate = useNavigate();
  const [batch, setBatch] = useState(9);
  const [mode, setMode] = useState<ModeKey>('practice');

  const formulas = useQuery({ queryKey: ['practice-formulas'], queryFn: () => apiGet<FormulaItem[]>('/practice/formulas') });
  const errors = useQuery({ queryKey: ['practice-common-errors'], queryFn: () => apiGet<CommonErrorGroup[]>('/practice/common-errors') });

  const startExam = useMutation({
    mutationFn: () => apiPost<{ id: string }>('/student-papers', { paperId: REFERENCE_PAPER_ID }),
    onSuccess: (sp) => navigate(`/exam/${sp.id}`),
  });

  function enterMode(key: ModeKey) {
    setMode(key);
    if (key === 'rapid' || key === 'practice') navigate('/practice');
    else if (key === 'full') startExam.mutate();
    else navigate('/scaffold');
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold text-forest">Study</h1>
        <p className="text-sm text-ink-soft">Choose how you want to attempt today's questions.</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {MODES.map((m) => {
          const on = mode === m.key;
          return (
            <button
              key={m.key}
              onClick={() => enterMode(m.key)}
              disabled={m.key === 'full' && startExam.isPending}
              className="flex flex-col gap-2 rounded-2xl p-4 text-left transition disabled:opacity-60"
              style={{
                background: on ? `var(--${m.varKey}-bg)` : 'var(--surface-card)',
                border: `1px solid ${on ? `var(--${m.varKey}-border)` : 'var(--border-default)'}`,
              }}
            >
              <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: `var(--${m.varKey}-text)` }}>
                {m.meta}
              </span>
              <span className="text-[16px] font-extrabold tracking-tight" style={{ color: 'var(--text-strong)' }}>
                {m.key === 'full' && startExam.isPending ? 'Starting…' : m.name}
              </span>
              <span className="text-[12.5px] font-medium leading-snug" style={{ color: 'var(--ink-3)' }}>{m.blurb}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div
          className="flex flex-1 items-center gap-4 rounded-2xl p-4"
          style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}
        >
          <div>
            <div className="text-[14px] font-bold" style={{ color: 'var(--text-body)' }}>Batch size</div>
            <div className="text-[12.5px] font-medium" style={{ color: 'var(--ink-3)' }} data-numeric="">
              {batch} questions at a time
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={() => setBatch((b) => Math.max(3, b - 3))}
              className="flex h-8 w-8 items-center justify-center rounded-full text-lg font-bold transition"
              style={{ border: '1px solid var(--border-strong)', color: 'var(--text-body)' }}
            >
              −
            </button>
            <button
              onClick={() => setBatch((b) => Math.min(30, b + 3))}
              className="flex h-8 w-8 items-center justify-center rounded-full text-lg font-bold transition"
              style={{ border: '1px solid var(--border-strong)', color: 'var(--text-body)' }}
            >
              +
            </button>
          </div>
        </div>
        <button
          onClick={() => navigate('/doubt')}
          className="flex flex-1 items-center gap-3 rounded-2xl p-4 text-left transition"
          style={{ background: 'var(--brand-forest)' }}
        >
          <span style={{ color: 'var(--brand-lime)' }}><Icon name="sparkles" size={20} /></span>
          <div>
            <div className="text-[14px] font-bold text-white">Stuck on something else?</div>
            <div className="text-[12.5px] font-medium" style={{ color: '#b9d197' }}>Ask a doubt — snap a photo or type it in</div>
          </div>
        </button>
      </div>

      <div className="rounded-2xl p-4" style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}>
        <div className="mb-3 text-[15px] font-bold" style={{ color: 'var(--text-body)' }}>Before you start</div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1.5 text-[11.5px] font-bold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Formulas to brush up</div>
            {formulas.isLoading ? (
              <p className="text-sm" style={{ color: 'var(--ink-3)' }}>Loading…</p>
            ) : (formulas.data ?? []).length === 0 ? (
              <p className="text-sm" style={{ color: 'var(--ink-3)' }}>Nothing flagged — you're on top of your formulas!</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {(formulas.data ?? []).map((f) => (
                  <span
                    key={f.subtopicId}
                    className="rounded-full px-2.5 py-1 text-xs font-semibold"
                    style={{ background: 'var(--orange-bg)', color: 'var(--orange-text)' }}
                  >
                    {f.subtopicName}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div>
            <div className="mb-1.5 text-[11.5px] font-bold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Your common errors</div>
            {errors.isLoading ? (
              <p className="text-sm" style={{ color: 'var(--ink-3)' }}>Loading…</p>
            ) : (errors.data ?? []).length === 0 ? (
              <p className="text-sm" style={{ color: 'var(--ink-3)' }}>No recurring errors — keep it up!</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {(errors.data ?? []).slice(0, 4).map((g) => (
                  <li key={g.subtopicId}>
                    <span className="font-semibold" style={{ color: 'var(--text-body)' }}>{g.subtopicName}:</span>{' '}
                    <span style={{ color: 'var(--ink-2)' }}>{g.errors[0]?.description}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
