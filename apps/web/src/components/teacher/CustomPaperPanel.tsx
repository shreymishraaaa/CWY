// Shared paper editor used by the My papers page and the legacy dashboard link.
// Both manual drafts and PDF extraction land in this same editor so a teacher
// only has one place to review, add, fix, enrich and publish a paper.
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import type { CustomPaperDetail, CustomPaperItem, CustomPaperListItem } from '@/types';

interface Props {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Render only the editor, for `/teacher/papers/:id/edit`. */
  standalone?: boolean;
  onBack?: () => void;
}

type PaperQuestionType = NonNullable<CustomPaperItem['type']>;

const QUESTION_TYPES: Array<{ value: PaperQuestionType; label: string }> = [
  { value: 'MCQ', label: 'Multiple choice' },
  { value: 'SHORT_DESC', label: 'Short answer' },
  { value: 'MEDIUM_DESC', label: 'Medium answer' },
  { value: 'LONG_DESC', label: 'Long answer' },
];

const STATUS_BADGE: Record<string, { text: string; cls: string }> = {
  draft: { text: 'Draft', cls: 'bg-slate-100 text-slate-700' },
  processing: { text: 'Reading paper…', cls: 'bg-amber-50 text-amber-700' },
  review: { text: 'Ready to review', cls: 'bg-indigo-50 text-indigo-700' },
  done: { text: 'Ready to review', cls: 'bg-indigo-50 text-indigo-700' },
  publishing: { text: 'Publishing…', cls: 'bg-amber-50 text-amber-700' },
  published: { text: 'Published', cls: 'bg-green-50 text-green-700' },
  failed: { text: 'Failed', cls: 'bg-red-50 text-red-700' },
};

const isReviewable = (status: string) =>
  status === 'draft' || status === 'review' || status === 'done';

function defaultItem(index: number): CustomPaperItem {
  return {
    index,
    type: 'SHORT_DESC',
    question: '',
    answer: '',
    marks: 1,
    lightHint: '',
    strongHint: '',
    concept: '',
    options: null,
    correctOptionIdx: null,
  };
}

function inferredType(item: CustomPaperItem): PaperQuestionType {
  if (item.type) return item.type;
  const options = Array.isArray(item.options)
    ? item.options.filter((option) => option.trim().length > 0)
    : [];
  if (
    options.length >= 2 &&
    item.correctOptionIdx !== null &&
    item.correctOptionIdx !== undefined &&
    item.correctOptionIdx >= 0 &&
    item.correctOptionIdx < options.length
  ) {
    return 'MCQ';
  }
  const marks = item.marks ?? 1;
  if (marks <= 2) return 'SHORT_DESC';
  if (marks <= 4) return 'MEDIUM_DESC';
  return 'LONG_DESC';
}

function normalizeItem(item: CustomPaperItem, index: number): CustomPaperItem {
  return {
    ...item,
    index,
    type: inferredType(item),
    question: item.question ?? '',
    answer: item.answer ?? '',
    marks: item.marks ?? 1,
    lightHint: item.lightHint ?? '',
    strongHint: item.strongHint ?? '',
    concept: item.concept ?? '',
    options: item.options ?? null,
    correctOptionIdx: item.correctOptionIdx ?? null,
  };
}

/** Trim and re-index before a draft crosses the API boundary. */
function serializeItems(items: CustomPaperItem[]): CustomPaperItem[] {
  return items.map((item, position) => {
    const type = item.type ?? 'SHORT_DESC';
    const originalOptions = Array.isArray(item.options) ? item.options : [];
    const selectedOption =
      type === 'MCQ' && item.correctOptionIdx !== null && item.correctOptionIdx !== undefined
        ? originalOptions[item.correctOptionIdx]?.trim()
        : undefined;
    const options =
      type === 'MCQ' ? originalOptions.map((option) => option.trim()).filter(Boolean) : [];
    const correctOptionIdx = selectedOption ? options.indexOf(selectedOption) : null;

    return {
      ...item,
      index: position + 1,
      type,
      question: item.question.trim(),
      answer: item.answer.trim(),
      marks: item.marks ?? null,
      lightHint: item.lightHint?.trim() ?? '',
      strongHint: item.strongHint?.trim() ?? '',
      concept: item.concept?.trim() ?? '',
      options: type === 'MCQ' && options.length > 0 ? options : null,
      correctOptionIdx: correctOptionIdx === -1 ? null : correctOptionIdx,
    };
  });
}

function detailState(
  detail: CustomPaperDetail | undefined,
  detailQuery: { isLoading: boolean },
  children: ReactNode,
) {
  if (detailQuery.isLoading) return <div className="h-32 animate-pulse rounded-2xl bg-slate-100" />;
  if (!detail)
    return <p className="py-10 text-center text-sm text-slate-500">Couldn’t load this paper.</p>;
  if (detail.status === 'processing') {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-card py-14 text-sm text-slate-500">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-300 border-t-forest" />
        AI is reading and solving “{detail.title}”…
      </div>
    );
  }
  if (detail.status === 'failed') {
    return (
      <p className="rounded-2xl bg-red-50 p-5 text-sm text-red-700">
        {detail.error ?? 'This paper could not be solved.'}
      </p>
    );
  }
  return children;
}

export function CustomPaperPanel({ selectedId, onSelect, standalone = false, onBack }: Props) {
  const listQuery = useQuery({
    queryKey: ['custom-papers'],
    queryFn: () => apiGet<CustomPaperListItem[]>('/teacher/custom-papers'),
    refetchInterval: (query) =>
      (query.state.data ?? []).some((paper) => paper.status === 'processing') ? 5_000 : false,
  });

  const detailQuery = useQuery({
    queryKey: ['custom-paper', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () => apiGet<CustomPaperDetail>(`/teacher/custom-papers/${selectedId}`),
    refetchInterval: (query) => (query.state.data?.status === 'processing' ? 3_000 : false),
  });

  const detail = detailQuery.data;

  if (standalone) {
    return detailState(
      detail,
      detailQuery,
      detail ? (
        <CustomPaperReview key={detail.id} detail={detail} standalone onBack={onBack} />
      ) : null,
    );
  }

  const papers = listQuery.data ?? [];
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold text-ink">My papers</h3>

      {papers.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">No papers yet.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-[250px_1fr]">
          <ul className="space-y-1">
            {papers.map((paper) => {
              const badge = STATUS_BADGE[paper.status] ?? STATUS_BADGE.draft;
              const active = paper.id === selectedId;
              return (
                <li key={paper.id}>
                  <button
                    onClick={() => onSelect(paper.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${
                      active ? 'bg-forest/10 ring-1 ring-forest/30' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="min-w-0 truncate font-medium text-slate-700">
                      {paper.title}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                    >
                      {badge.text}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="min-w-0">
            {!selectedId ? (
              <p className="py-10 text-center text-sm text-slate-500">Select a paper to edit it.</p>
            ) : (
              detailState(
                detail,
                detailQuery,
                detail ? <CustomPaperReview key={detail.id} detail={detail} /> : null,
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CustomPaperReview({
  detail,
  standalone = false,
  onBack,
}: {
  detail: CustomPaperDetail;
  standalone?: boolean;
  onBack?: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [items, setItems] = useState<CustomPaperItem[]>(() => detail.items.map(normalizeItem));
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!dirty) setItems(detail.items.map(normalizeItem));
  }, [detail.items, dirty]);

  const editable = isReviewable(detail.status);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['custom-papers'] });
    void queryClient.invalidateQueries({ queryKey: ['custom-paper', detail.id] });
    void queryClient.invalidateQueries({ queryKey: ['teacher-papers'] });
  };

  const save = useMutation({
    mutationFn: () =>
      apiPatch<CustomPaperDetail>(`/teacher/custom-papers/${detail.id}`, {
        items: serializeItems(items),
      }),
    onSuccess: (saved) => {
      setItems(saved.items.map(normalizeItem));
      setDirty(false);
      setMessage('Draft saved.');
      setError('');
      invalidate();
    },
    onError: (err: unknown) => setError(messageFor(err)),
  });

  const publish = useMutation({
    mutationFn: async () => {
      if (dirty) {
        await apiPatch(`/teacher/custom-papers/${detail.id}`, { items: serializeItems(items) });
      }
      return apiPost<{ paperId: string }>(`/teacher/custom-papers/${detail.id}/publish`, {});
    },
    onSuccess: () => {
      setDirty(false);
      setMessage('Published. Students in this class can now attempt the paper.');
      setError('');
      invalidate();
    },
    onError: (err: unknown) => setError(messageFor(err)),
  });

  const generate = useMutation({
    mutationFn: async (index: number) => {
      if (dirty) {
        await apiPatch(`/teacher/custom-papers/${detail.id}`, { items: serializeItems(items) });
        setDirty(false);
      }
      return apiPost<CustomPaperDetail>(`/teacher/custom-papers/${detail.id}/generate-content`, {
        index,
      });
    },
    onSuccess: (generated) => {
      setItems(generated.items.map(normalizeItem));
      setMessage('AI content generated for the selected question. Review it before publishing.');
      setError('');
      invalidate();
    },
    onError: (err: unknown) => setError(messageFor(err)),
  });

  const patchItem = (index: number, patch: Partial<CustomPaperItem>) => {
    setItems((current) =>
      current.map((item) => (item.index === index ? { ...item, ...patch } : item)),
    );
    setDirty(true);
    setMessage('');
  };

  const changeType = (index: number, type: PaperQuestionType) => {
    patchItem(index, {
      type,
      options: type === 'MCQ' ? ['', '', '', ''] : null,
      correctOptionIdx: null,
    });
  };

  const addQuestion = () => {
    setItems((current) => [...current, defaultItem(current.length + 1)]);
    setDirty(true);
    setMessage('');
  };

  const removeQuestion = (index: number) => {
    setItems((current) =>
      current.filter((item) => item.index !== index).map((item, i) => ({ ...item, index: i + 1 })),
    );
    setDirty(true);
    setMessage('');
  };

  const busy = save.isPending || publish.isPending || generate.isPending;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {standalone && onBack && (
            <button
              onClick={onBack}
              className="mb-2 text-xs font-semibold text-slate-500 hover:text-forest"
            >
              ← My papers
            </button>
          )}
          <h1 className="text-xl font-bold text-ink">{detail.title}</h1>
          <p className="mt-1 text-xs text-slate-500">
            {detail.classroomName ?? 'Class not selected'} ·{' '}
            {detail.subjectName ?? 'Subject not selected'} · {detail.board} · Grade{' '}
            {detail.grade === 'TEN' ? '10' : '12'}
          </p>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${(STATUS_BADGE[detail.status] ?? STATUS_BADGE.draft).cls}`}
        >
          {(STATUS_BADGE[detail.status] ?? STATUS_BADGE.draft).text}
        </span>
      </div>

      {message && (
        <p className="rounded-lg bg-green-50 px-3 py-2 text-xs font-medium text-green-700">
          {message}
        </p>
      )}
      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{error}</p>
      )}

      {editable && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-card p-3">
          <p className="mr-auto text-xs text-slate-500">
            {items.length} question{items.length === 1 ? '' : 's'} · Save keeps this paper as a
            draft.
          </p>
          <button
            onClick={addQuestion}
            disabled={busy}
            className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-paper-sunk disabled:opacity-50"
          >
            + Add question
          </button>
          <button
            onClick={() => save.mutate()}
            disabled={!dirty || busy}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {save.isPending ? 'Saving…' : 'Save draft'}
          </button>
          <button
            onClick={() => {
              if (
                window.confirm(
                  'Publish this paper? Students in the selected class will be able to attempt it.',
                )
              ) {
                publish.mutate();
              }
            }}
            disabled={busy || items.length === 0}
            className="rounded-lg bg-forest px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {publish.isPending ? 'Publishing…' : 'Publish'}
          </button>
        </div>
      )}

      {!editable && detail.status === 'published' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-green-200 bg-green-50 p-3">
          <span className="text-xs font-semibold text-green-700">Live for students</span>
          {detail.publishedPaperId && (
            <button
              onClick={() =>
                navigate(
                  `/teacher/analytics?paperId=${encodeURIComponent(detail.publishedPaperId!)}`,
                )
              }
              className="ml-auto rounded-lg border border-green-300 bg-white px-3 py-1.5 text-xs font-semibold text-green-800 hover:bg-green-100"
            >
              View analytics →
            </button>
          )}
        </div>
      )}

      {editable && (
        <p className="text-xs text-slate-500">
          Add or edit questions below. Use “Generate AI content” to fill only missing answers, light
          hints, strong hints and concepts; review those suggestions before publishing.
        </p>
      )}

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-card py-12 text-center">
          <p className="text-sm font-semibold text-ink">This draft is empty.</p>
          <p className="mt-1 text-xs text-slate-500">Add a question to start building the paper.</p>
        </div>
      ) : (
        items.map((item) => (
          <PaperItemEditor
            key={item.index}
            detailId={detail.id}
            item={item}
            editable={editable}
            busy={busy}
            generating={generate.isPending && generate.variables === item.index}
            onPatch={patchItem}
            onTypeChange={changeType}
            onGenerate={() => generate.mutate(item.index)}
            onRemove={() => removeQuestion(item.index)}
          />
        ))
      )}
    </div>
  );
}

function PaperItemEditor({
  detailId,
  item,
  editable,
  busy,
  generating,
  onPatch,
  onTypeChange,
  onGenerate,
  onRemove,
}: {
  detailId: string;
  item: CustomPaperItem;
  editable: boolean;
  busy: boolean;
  generating: boolean;
  onPatch: (index: number, patch: Partial<CustomPaperItem>) => void;
  onTypeChange: (index: number, type: PaperQuestionType) => void;
  onGenerate: () => void;
  onRemove: () => void;
}) {
  const type = item.type ?? 'SHORT_DESC';
  const options = item.options?.length ? item.options : type === 'MCQ' ? ['', '', '', ''] : [];
  const hasMissingAiContent =
    !item.answer.trim() ||
    !item.lightHint?.trim() ||
    !item.strongHint?.trim() ||
    !item.concept?.trim();

  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-bold text-ink">Q{item.index}</span>
        <select
          value={type}
          disabled={!editable || busy}
          onChange={(event) => onTypeChange(item.index, event.target.value as PaperQuestionType)}
          className="rounded-lg border border-line bg-card px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-forest disabled:bg-paper-sunk"
        >
          {QUESTION_TYPES.map((questionType) => (
            <option key={questionType.value} value={questionType.value}>
              {questionType.label}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-xs text-slate-500">
          Marks
          <input
            type="number"
            min={0.5}
            step={0.5}
            value={item.marks ?? ''}
            disabled={!editable || busy}
            onChange={(event) =>
              onPatch(item.index, {
                marks: event.target.value === '' ? null : Number(event.target.value),
              })
            }
            className="w-14 rounded-lg border border-line px-2 py-1.5 text-center text-xs outline-none focus:border-forest disabled:bg-paper-sunk"
          />
        </label>
        {editable && (
          <button
            onClick={onRemove}
            disabled={busy}
            className="ml-auto text-xs font-semibold text-red-600 hover:text-red-800 disabled:opacity-50"
          >
            Remove
          </button>
        )}
      </div>

      <textarea
        value={item.question}
        disabled={!editable || busy}
        onChange={(event) => onPatch(item.index, { question: event.target.value })}
        rows={3}
        placeholder="Question text"
        className="mt-3 w-full resize-y rounded-xl border border-line px-3 py-2 text-sm text-ink outline-none focus:border-forest disabled:bg-paper-sunk"
      />

      {type === 'MCQ' && (
        <div className="mt-3 rounded-xl bg-paper-sunk p-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Options · select the correct choice
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {options.map((option, optionIndex) => (
              <div
                key={`${detailId}-${item.index}-${optionIndex}`}
                className="flex items-center gap-2"
              >
                <input
                  type="radio"
                  name={`correct-${detailId}-${item.index}`}
                  checked={item.correctOptionIdx === optionIndex}
                  disabled={!editable || busy || !option.trim()}
                  onChange={() => onPatch(item.index, { correctOptionIdx: optionIndex })}
                />
                <input
                  value={option}
                  disabled={!editable || busy}
                  placeholder={`Option ${String.fromCharCode(65 + optionIndex)}`}
                  onChange={(event) => {
                    const next = [...options];
                    next[optionIndex] = event.target.value;
                    onPatch(item.index, { options: next });
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-line bg-card px-2.5 py-1.5 text-sm outline-none focus:border-forest disabled:bg-paper-sunk"
                />
              </div>
            ))}
          </div>
          {editable && options.length < 6 && (
            <button
              onClick={() => onPatch(item.index, { options: [...options, ''] })}
              disabled={busy}
              className="mt-2 text-xs font-semibold text-forest hover:underline disabled:opacity-50"
            >
              + Add option
            </button>
          )}
        </div>
      )}

      <label className="mt-3 block">
        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-forest">
          Model answer / marking guidance
        </span>
        <textarea
          value={item.answer}
          disabled={!editable || busy}
          onChange={(event) => onPatch(item.index, { answer: event.target.value })}
          rows={3}
          placeholder="Answer or marking guidance"
          className="w-full resize-y rounded-xl border border-line bg-card px-3 py-2 text-sm text-slate-700 outline-none focus:border-forest disabled:bg-paper-sunk"
        />
      </label>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-amber-600">
            Light hint
          </span>
          <input
            value={item.lightHint ?? ''}
            disabled={!editable || busy}
            placeholder="Point to the method"
            onChange={(event) => onPatch(item.index, { lightHint: event.target.value })}
            className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-forest disabled:bg-paper-sunk"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-orange-700">
            Strong hint
          </span>
          <input
            value={item.strongHint ?? ''}
            disabled={!editable || busy}
            placeholder="Name the exact next method"
            onChange={(event) => onPatch(item.index, { strongHint: event.target.value })}
            className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-forest disabled:bg-paper-sunk"
          />
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="block min-w-[220px] flex-1">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Concept
          </span>
          <input
            value={item.concept ?? ''}
            disabled={!editable || busy}
            placeholder="e.g. Quadratic formula"
            onChange={(event) => onPatch(item.index, { concept: event.target.value })}
            className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-forest disabled:bg-paper-sunk"
          />
        </label>
        {editable && (
          <button
            onClick={onGenerate}
            disabled={busy || !item.question.trim() || !hasMissingAiContent}
            className="rounded-xl border border-forest px-3 py-2 text-xs font-semibold text-forest hover:bg-forest/5 disabled:opacity-50"
          >
            {generating ? 'Generating…' : hasMissingAiContent ? 'Generate AI content' : 'AI content complete'}
          </button>
        )}
      </div>
    </div>
  );
}

function messageFor(err: unknown): string {
  if (typeof err === 'object' && err !== null) {
    const message = (err as { message?: string }).message;
    if (message) return message;
  }
  return 'Something went wrong. Please try again.';
}
