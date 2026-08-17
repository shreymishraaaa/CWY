// Teacher "assessment" panel: lists PDF papers the teacher uploaded and drives
// the review → edit → publish flow. The AI extracts each question with a model
// answer, two progressive hints and a concept label; the teacher can fix anything
// before publishing, at which point the paper goes live on student dashboards.
// Bucket-free — the file was parsed to text on upload and never stored. Polls
// while a paper is solving.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import type { CustomPaperDetail, CustomPaperItem, CustomPaperListItem } from '@/types';

interface Props {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

const STATUS_BADGE: Record<string, { text: string; cls: string }> = {
  processing: { text: 'Solving…', cls: 'bg-amber-50 text-amber-700' },
  review: { text: 'Ready to review', cls: 'bg-indigo-50 text-indigo-700' },
  done: { text: 'Ready to review', cls: 'bg-indigo-50 text-indigo-700' }, // legacy status
  published: { text: 'Published', cls: 'bg-green-50 text-green-700' },
  failed: { text: 'Failed', cls: 'bg-red-50 text-red-700' },
};

const isReviewable = (status: string) => status === 'review' || status === 'done';

export function CustomPaperPanel({ selectedId, onSelect }: Props) {
  const listQuery = useQuery({
    queryKey: ['custom-papers'],
    queryFn: () => apiGet<CustomPaperListItem[]>('/teacher/custom-papers'),
    // Keep statuses fresh while any paper is still solving.
    refetchInterval: (query) =>
      (query.state.data ?? []).some((p) => p.status === 'processing') ? 5_000 : false,
  });

  const detailQuery = useQuery({
    queryKey: ['custom-paper', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () => apiGet<CustomPaperDetail>(`/teacher/custom-papers/${selectedId}`),
    // Poll the open paper until the AI worker finishes.
    refetchInterval: (query) => (query.state.data?.status === 'processing' ? 3_000 : false),
  });

  const papers = listQuery.data ?? [];
  const detail = detailQuery.data;

  return (
    <div className="rounded-2xl border border-slate-200 bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold text-ink">Uploaded papers (review & publish)</h3>

      {papers.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">
          No uploaded papers yet. Use “+ Upload Paper” to add a PDF — the AI will extract questions, answers and hints.
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-[220px_1fr]">
          {/* Paper list */}
          <ul className="space-y-1">
            {papers.map((p) => {
              const badge = STATUS_BADGE[p.status] ?? STATUS_BADGE.processing;
              const active = p.id === selectedId;
              return (
                <li key={p.id}>
                  <button
                    onClick={() => onSelect(p.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${
                      active ? 'bg-forest/10 ring-1 ring-forest/30' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate font-medium text-slate-700">{p.title}</span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                      {badge.text}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Selected paper */}
          <div className="min-w-0">
            {!selectedId ? (
              <p className="py-6 text-center text-sm text-slate-500">Select a paper to review its questions, answers and hints.</p>
            ) : detailQuery.isLoading ? (
              <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
            ) : !detail ? (
              <p className="py-6 text-center text-sm text-slate-500">Couldn't load this paper.</p>
            ) : detail.status === 'processing' ? (
              <div className="flex flex-col items-center gap-2 py-10 text-sm text-slate-500">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-slate-300 border-t-forest" />
                AI is reading and solving “{detail.title}”…
              </div>
            ) : detail.status === 'failed' ? (
              <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
                {detail.error ?? 'This paper could not be solved.'}
              </p>
            ) : (
              <CustomPaperReview key={detail.id} detail={detail} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Review / edit / publish ──

function CustomPaperReview({ detail }: { detail: CustomPaperDetail }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [items, setItems] = useState<CustomPaperItem[]>(detail.items);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Fresh server copy (e.g. after save) resets the local draft.
  useEffect(() => {
    if (!dirty) setItems(detail.items);
  }, [detail.items, dirty]);

  const editable = isReviewable(detail.status);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['custom-papers'] });
    queryClient.invalidateQueries({ queryKey: ['custom-paper', detail.id] });
    queryClient.invalidateQueries({ queryKey: ['teacher-papers'] });
  };

  const save = useMutation({
    mutationFn: () => apiPatch<CustomPaperDetail>(`/teacher/custom-papers/${detail.id}`, { items }),
    onSuccess: () => {
      setDirty(false);
      setMessage('Changes saved.');
      setError('');
      invalidate();
    },
    onError: (err: unknown) => setError(messageFor(err)),
  });

  const publish = useMutation({
    mutationFn: async () => {
      // Persist any pending edits first so what the teacher sees is what ships.
      if (dirty) await apiPatch(`/teacher/custom-papers/${detail.id}`, { items });
      return apiPost<{ paperId: string }>(`/teacher/custom-papers/${detail.id}/publish`, {});
    },
    onSuccess: () => {
      setDirty(false);
      setMessage('Published! Students in this board/grade can now attempt this paper.');
      setError('');
      invalidate();
    },
    onError: (err: unknown) => setError(messageFor(err)),
  });

  const patchItem = (index: number, patch: Partial<CustomPaperItem>) => {
    setItems((prev) => prev.map((it) => (it.index === index ? { ...it, ...patch } : it)));
    setDirty(true);
    setMessage('');
  };

  const busy = save.isPending || publish.isPending;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">
          {items.length} question{items.length === 1 ? '' : 's'} · {detail.board} · Grade{' '}
          {detail.grade === 'TEN' ? '10' : '12'}
        </p>

        {editable ? (
          <div className="flex items-center gap-2">
            <button
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              disabled={!dirty || busy}
              onClick={() => save.mutate()}
            >
              {save.isPending ? 'Saving…' : 'Save changes'}
            </button>
            <button
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
              disabled={busy}
              onClick={() => {
                if (window.confirm('Publish this paper? It will appear on student dashboards for attempt.')) {
                  publish.mutate();
                }
              }}
            >
              {publish.isPending ? 'Publishing…' : 'Publish to students'}
            </button>
          </div>
        ) : detail.status === 'published' ? (
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-green-50 px-2.5 py-1 text-[11px] font-semibold text-green-700">
              Live for students
            </span>
            {detail.publishedPaperId && (
              <button
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                onClick={() => navigate(`/teacher/papers/${detail.publishedPaperId}`)}
              >
                View class analytics →
              </button>
            )}
          </div>
        ) : null}
      </div>

      {message && <p className="rounded-lg bg-green-50 px-3 py-2 text-xs font-medium text-green-700">{message}</p>}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{error}</p>}
      {editable && (
        <p className="text-[11px] text-slate-400">
          Review the AI's extraction below. The light and stronger hints appear after the first and second wrong attempts;
          neither should give away the answer. The concept groups questions on the student's mastery board.
        </p>
      )}

      {items.map((item) => (
        <div key={item.index} className="rounded-xl border border-slate-200 p-3">
          <div className="flex items-start justify-between gap-2">
            <span className="shrink-0 pt-2 text-sm font-semibold text-ink">Q{item.index}.</span>
            {editable ? (
              <textarea
                value={item.question}
                onChange={(e) => patchItem(item.index, { question: e.target.value })}
                rows={2}
                className="w-full resize-y rounded-[var(--control-radius)] border border-line px-2.5 py-1.5 text-sm text-ink outline-none focus:border-forest"
              />
            ) : (
              <p className="w-full pt-1.5 text-sm text-ink">{item.question}</p>
            )}
            <label className="flex shrink-0 items-center gap-1 pt-1.5 text-[11px] text-slate-500">
              Marks
              <input
                type="number"
                min={0.5}
                step={0.5}
                value={item.marks ?? ''}
                placeholder="1"
                disabled={!editable}
                onChange={(e) => patchItem(item.index, { marks: e.target.value === '' ? null : Number(e.target.value) })}
                className="w-14 rounded-[var(--control-radius)] border border-line px-1.5 py-1 text-center text-xs outline-none focus:border-forest disabled:bg-slate-50"
              />
            </label>
          </div>

          {/* MCQ options (read-only display; editing choices happens via answer text) */}
          {Array.isArray(item.options) && item.options.length > 0 && (
            <div className="mt-2 space-y-1">
              {item.options.map((opt, oi) => (
                <label key={oi} className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="radio"
                    name={`mcq-${detail.id}-${item.index}`}
                    checked={item.correctOptionIdx === oi}
                    disabled={!editable}
                    onChange={() => patchItem(item.index, { correctOptionIdx: oi })}
                  />
                  <span className={item.correctOptionIdx === oi ? 'font-semibold text-forest' : ''}>{opt}</span>
                </label>
              ))}
            </div>
          )}

          <div className="mt-2 rounded-lg bg-slate-50 p-3">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-forest">Model answer</p>
            {editable ? (
              <textarea
                value={item.answer}
                onChange={(e) => patchItem(item.index, { answer: e.target.value })}
                rows={3}
                className="w-full resize-y rounded-[var(--control-radius)] border border-line bg-card px-2.5 py-1.5 text-sm text-slate-700 outline-none focus:border-forest"
              />
            ) : (
              <p className="whitespace-pre-wrap text-sm text-slate-700">{item.answer}</p>
            )}
          </div>

          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-amber-600">
                Light hint (after 1st wrong attempt)
              </span>
              <input
                value={item.lightHint ?? ''}
                disabled={!editable}
                placeholder="Point to the method — never the answer"
                onChange={(e) => patchItem(item.index, { lightHint: e.target.value })}
                className="w-full rounded-[var(--control-radius)] border border-line px-2.5 py-1.5 text-sm outline-none focus:border-forest disabled:bg-slate-50"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-orange-700">
                Strong hint (after 2nd wrong attempt)
              </span>
              <input
                value={item.strongHint ?? ''}
                disabled={!editable}
                placeholder="Name the exact next method — never the answer"
                onChange={(e) => patchItem(item.index, { strongHint: e.target.value })}
                className="w-full rounded-[var(--control-radius)] border border-line px-2.5 py-1.5 text-sm outline-none focus:border-forest disabled:bg-slate-50"
              />
            </label>
          </div>
          <label className="mt-2 block max-w-[200px]">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Concept</span>
            <input
              value={item.concept ?? ''}
              disabled={!editable}
              placeholder="e.g. Quadratic Formula"
              onChange={(e) => patchItem(item.index, { concept: e.target.value })}
              className="w-full rounded-[var(--control-radius)] border border-line px-2.5 py-1.5 text-sm outline-none focus:border-forest disabled:bg-slate-50"
            />
          </label>
        </div>
      ))}
    </div>
  );
}

function messageFor(err: unknown): string {
  if (typeof err === 'object' && err !== null) {
    const e = err as { message?: string };
    if (e.message) return e.message;
  }
  return 'Something went wrong. Please try again.';
}
