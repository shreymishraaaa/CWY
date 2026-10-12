/**
 * The paper editor, as the client asked for it.
 *
 * Shadows `apps/web`'s `CustomPaperPanel` (see vite.config.ts) and keeps its
 * whole flow — the list, save as draft, publish, read-only once published — so
 * both pages that mount it behave as before. What it adds, per question:
 *
 *  - a **time** the teacher sets, defaulting to the product's publish rule;
 *  - a **word limit** for the written answer, defaulting by type;
 *  - a live **preview** of any `$…$` maths, which the product renders only once
 *    a student sees it — too late to find a typo;
 *  - a **TEAM** section in place of the two hint fields — a Hint, Explanation, the
 *    Answer with its marking scheme, common Mistakes — that AI can fill or
 *    rewrite, part by part, and that stays editable;
 *  - a **concept tag** that points at a sub-topic, with a pencil and a re-tag;
 *  - a **video** for the third-attempt lifeline, defaulting to the sub-topic's;
 *  - **Add from bank**, so a teacher can reuse what the bank already holds.
 *
 * The model and its rules live in `~/mock/paperAuthoring.ts`, shared with the
 * mock routes. Storing any of it is [backend]: the product's item has none of
 * these fields.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useAccount } from '@/hooks/useSession';
import { paperCodeFor } from '~/mock/actionPlans';
import { OmrSheet, PrintablePaper } from '~/components/paper/PrintSheets';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import type { CustomPaperDetail, CustomPaperListItem } from '@/types';
import { MathText } from '@/components/exam/MathText';
import { OriginalPdfButton } from '@/components/teacher/OriginalPdfButton';
import { useTeacherYear, withYear } from '@/hooks/useTeacherYear';
import { isEnabledQuestionType } from '@cwy/config/contracts';
import {
  TEAM_PART_LABEL,
  WORD_LIMIT,
  bankToItem,
  blankParts,
  defaultAllocatedSeconds,
  embeddableVideo,
  PDF_READ_MS,
  paperSeconds,
  schemeTotal,
  wordCount,
  type ConceptOption,
  type PaperQuestionType,
  type TeamItem,
  type TeamPart,
} from '~/mock/paperAuthoring';
import { QuestionBankPicker } from '~/components/paper/QuestionBankPicker';
// The product's own type list — `ENABLED_QUESTION_TYPES`, MCQ only for now.
import { QUESTION_TYPE_LABEL, QUESTION_TYPES } from '@/components/teacher/paper/editorItems';

type Detail = Omit<CustomPaperDetail, 'items'> & { items: TeamItem[] };
type TagResult = (ConceptOption & { sure: boolean }) | null;

interface Props {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Render only the editor, for `/teacher/papers/:id/edit`. */
  standalone?: boolean;
  onBack?: () => void;
}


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

const LABEL = 'mb-1 block text-[11px] font-semibold uppercase tracking-wide';
const INPUT =
  'w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-forest disabled:bg-paper-sunk';

/** A new row starts as the first type a teacher can set — multiple choice, for now. */
function defaultItem(index: number): TeamItem {
  const type = QUESTION_TYPES[0]!.value;
  return normalizeItem(
    {
      index,
      type,
      question: '',
      answer: '',
      marks: 1,
      options: type === 'MCQ' ? ['', '', '', ''] : null,
    },
    index,
  );
}

function normalizeItem(item: TeamItem, index: number): TeamItem {
  return {
    ...item,
    index,
    type: item.type ?? 'SHORT_DESC',
    question: item.question ?? '',
    answer: item.answer ?? '',
    marks: item.marks ?? 1,
    // One hint per question. A paper saved with two keeps its first, or its
    // second when that is all it has.
    lightHint: item.lightHint || item.strongHint || '',
    strongHint: '',
    concept: item.concept ?? '',
    options: item.options ?? null,
    correctOptionIdx: item.correctOptionIdx ?? null,
    explanation: item.explanation ?? '',
    markingScheme: item.markingScheme ?? [],
    mistakes: item.mistakes ?? [],
    allocatedSeconds: item.allocatedSeconds ?? null,
    wordLimit: item.wordLimit ?? null,
    videoRef: item.videoRef ?? null,
    subtopicId: item.subtopicId ?? null,
    bankId: item.bankId ?? null,
    aiDrafted: item.aiDrafted ?? [],
  };
}

/**
 * Items as they arrive, numbered from 1 like everything the server stores.
 *
 * Not `items.map(normalizeItem)`: `map` hands over the array position, which
 * is 0-based, and the item's `index` is what every per-question call sends.
 * The product editor does exactly that (`CustomPaperPanel.tsx:236`), so after
 * any save its cards read Q0, Q1… and "Generate" on one fills the question
 * above it — the API matches on `index`, and its items count from 1.
 */
const fromServer = (item: TeamItem, position: number): TeamItem =>
  normalizeItem(item, position + 1);

/** Trim and re-index before a draft crosses the API boundary. */
export function serializeItems(items: TeamItem[]): TeamItem[] {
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
      strongHint: '',
      concept: item.concept?.trim() ?? '',
      options: type === 'MCQ' && options.length > 0 ? options : null,
      correctOptionIdx: correctOptionIdx === -1 ? null : correctOptionIdx,
      explanation: item.explanation?.trim() ?? '',
      markingScheme: (item.markingScheme ?? [])
        .map((s) => ({ step: s.step.trim(), marks: Number(s.marks) || 0 }))
        .filter((s) => s.step),
      mistakes: (item.mistakes ?? []).map((m) => m.trim()).filter(Boolean),
      videoRef: item.videoRef?.trim() || null,
    };
  });
}

/** What the reader is doing, by the share of the read that has passed. */
const READ_STEPS: { at: number; label: string }[] = [
  { at: 0, label: 'Uploading the PDF' },
  { at: 0.1, label: 'Reading every page' },
  { at: 0.3, label: 'Finding the questions and their options' },
  { at: 0.5, label: 'Working out the answers' },
  { at: 0.68, label: 'Writing a hint and the theory for each question' },
  { at: 0.84, label: 'Choosing videos and tagging sub-topics' },
];

/**
 * The upload's "Reading paper…" state, paced to the mock's read
 * (`PDF_READ_MS`): a bar and the steps the reader works through. Timed from
 * the upload, so a reload mid-read picks up where it was. The detail query's
 * 3-second poll swaps this for the editor the moment the paper lands.
 */
function ReadingPaper({ title, since }: { title: string; since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const started = Date.parse(since);
  const elapsed = Number.isFinite(started) ? Math.max(0, now - started) : 0;
  // Never 100% before the paper lands: the bar finishes when the editor opens.
  const progress = Math.min(0.97, elapsed / PDF_READ_MS);
  const current = READ_STEPS.findLastIndex((step) => progress >= step.at);
  const secondsLeft = Math.max(1, Math.ceil((PDF_READ_MS - elapsed) / 1000));

  return (
    <div className="rounded-2xl border border-line bg-card px-6 py-10">
      <div className="mx-auto flex max-w-md flex-col gap-5">
        <div className="flex items-center gap-3">
          <div className="h-7 w-7 shrink-0 animate-spin rounded-full border-2 border-slate-300 border-t-forest" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink">AI is reading “{title}”</p>
            <p className="text-xs text-slate-500">
              {elapsed < PDF_READ_MS ? `About ${secondsLeft}s left` : 'Almost done…'}
            </p>
          </div>
        </div>

        <div className="h-2 overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-forest transition-[width] duration-300 ease-linear"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>

        <ol className="flex flex-col gap-2 text-sm">
          {READ_STEPS.map((step, i) => {
            const done = i < current;
            const active = i === current;
            return (
              <li
                key={step.label}
                className={`flex items-center gap-2.5 ${done ? 'text-slate-600' : active ? 'font-semibold text-ink' : 'text-slate-400'}`}
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                  {done ? (
                    <span className="text-forest">✓</span>
                  ) : active ? (
                    <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-forest" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                  )}
                </span>
                {step.label}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

function detailState(
  detail: Detail | undefined,
  detailQuery: { isLoading: boolean },
  children: ReactNode,
) {
  if (detailQuery.isLoading) return <div className="h-32 animate-pulse rounded-2xl bg-slate-100" />;
  if (!detail)
    return <p className="py-10 text-center text-sm text-slate-500">Couldn’t load this paper.</p>;
  if (detail.status === 'processing') {
    return <ReadingPaper title={detail.title} since={detail.createdAt} />;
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
  const { yearParam } = useTeacherYear();
  const listQuery = useQuery({
    queryKey: ['custom-papers', yearParam],
    queryFn: () => apiGet<CustomPaperListItem[]>(withYear('/teacher/custom-papers', yearParam)),
    refetchInterval: (query) =>
      (query.state.data ?? []).some((paper) => paper.status === 'processing') ? 5_000 : false,
  });

  const detailQuery = useQuery({
    queryKey: ['custom-paper', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () => apiGet<Detail>(`/teacher/custom-papers/${selectedId}`),
    refetchInterval: (query) => (query.state.data?.status === 'processing' ? 3_000 : false),
  });

  const detail = detailQuery.data;

  if (standalone) {
    return detailState(
      detail,
      detailQuery,
      detail ? <PaperReview key={detail.id} detail={detail} standalone onBack={onBack} /> : null,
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
                detail ? <PaperReview key={detail.id} detail={detail} /> : null,
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PaperReview({
  detail,
  standalone = false,
  onBack,
}: {
  detail: Detail;
  standalone?: boolean;
  onBack?: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [items, setItems] = useState<TeamItem[]>(() => detail.items.map(fromServer));
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [bankOpen, setBankOpen] = useState(false);

  useEffect(() => {
    if (!dirty) setItems(detail.items.map(fromServer));
  }, [detail.items, dirty]);

  const concepts = useQuery({
    queryKey: ['concepts', detail.subjectId],
    enabled: Boolean(detail.subjectId),
    queryFn: () => apiGet<ConceptOption[]>(`/teacher/concepts?subjectId=${detail.subjectId}`),
  });

  // A previous year's paper opens and prints; nothing on it changes.
  const editable = isReviewable(detail.status) && !detail.readOnly;

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['custom-papers'] });
    void queryClient.invalidateQueries({ queryKey: ['custom-paper', detail.id] });
    void queryClient.invalidateQueries({ queryKey: ['teacher-papers'] });
  };

  /** Anything unsaved goes up first, so the AI reads what is on the screen. */
  const flush = async () => {
    if (!dirty) return;
    await apiPatch(`/teacher/custom-papers/${detail.id}`, { items: serializeItems(items) });
    setDirty(false);
  };

  const save = useMutation({
    mutationFn: () =>
      apiPatch<Detail>(`/teacher/custom-papers/${detail.id}`, { items: serializeItems(items) }),
    onSuccess: (saved) => {
      setItems(saved.items.map(fromServer));
      setDirty(false);
      setMessage('Draft saved.');
      setError('');
      invalidate();
    },
    onError: (err: unknown) => setError(messageFor(err)),
  });

  const publish = useMutation({
    mutationFn: async () => {
      await flush();
      return apiPost<{ paperId: string }>(`/teacher/custom-papers/${detail.id}/publish`, {});
    },
    onSuccess: () => {
      setMessage('Published. Students in this class can now attempt the paper.');
      setError('');
      invalidate();
    },
    onError: (err: unknown) => setError(messageFor(err)),
  });

  const generate = useMutation({
    mutationFn: async (vars: { index: number; parts: TeamPart[]; mode: 'fill' | 'rewrite' }) => {
      await flush();
      return apiPost<Detail>(`/teacher/custom-papers/${detail.id}/generate-content`, vars);
    },
    onSuccess: (generated, vars) => {
      setItems(generated.items.map(fromServer));
      setMessage(
        `Q${vars.index}: AI ${vars.mode === 'rewrite' ? 'rewrote' : 'wrote'} ${vars.parts
          .map((p) => TEAM_PART_LABEL[p])
          .join(', ')}. It is marked as a draft until you edit it — read it before publishing.`,
      );
      setError('');
      invalidate();
    },
    onError: (err: unknown) => setError(messageFor(err)),
  });

  const tag = useMutation({
    mutationFn: async (index: number) => {
      await flush();
      return apiPost<Detail & { tag: TagResult }>(`/teacher/custom-papers/${detail.id}/tag`, {
        index,
      });
    },
    onSuccess: (tagged, index) => {
      setItems(tagged.items.map(fromServer));
      setMessage(
        !tagged.tag
          ? `Q${index}: nothing in this subject to tag it with.`
          : tagged.tag.sure
            ? `Q${index} re-read and tagged ${tagged.tag.name} · ${tagged.tag.chapterName}.`
            : `Q${index}: nothing in the question names a sub-topic, so ${tagged.tag.name} is a best guess — check it.`,
      );
      setError('');
      invalidate();
    },
    onError: (err: unknown) => setError(messageFor(err)),
  });

  /** Editing a part the AI wrote makes it the teacher's — the draft flag comes off. */
  const patchItem = (index: number, patch: Partial<TeamItem>, part?: TeamPart) => {
    setItems((current) =>
      current.map((item) =>
        item.index === index
          ? {
              ...item,
              ...patch,
              aiDrafted: part ? (item.aiDrafted ?? []).filter((p) => p !== part) : item.aiDrafted,
            }
          : item,
      ),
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

  // What a Print shows: the question paper or the OMR sheet. Rendered only for
  // the print, synchronously, so there is no effect and no stale sheet left in
  // the DOM for the next one.
  const [printing, setPrinting] = useState<'paper' | 'omr' | null>(null);
  const account = useAccount(true);
  const printHeader = {
    schoolName: account.data?.tenant?.name ?? 'CWY',
    title: detail.title,
    classroomName: detail.classroomName ?? '',
    subjectName: detail.subjectName ?? '',
    // The class report's own code for the paper, so the code a scanner reads
    // off an OMR is the one printed on that paper's report.
    paperCode: paperCodeFor(detail.publishedPaperId ?? detail.id),
  };
  const print = (kind: 'paper' | 'omr') => {
    flushSync(() => setPrinting(kind));
    window.print();
    setPrinting(null);
  };

  const inPaper = useMemo(
    () => new Set(items.map((i) => i.bankId).filter((id): id is string => Boolean(id))),
    [items],
  );

  const busy = save.isPending || publish.isPending || generate.isPending || tag.isPending;
  const totalMarks = items.reduce((sum, i) => sum + (i.marks ?? 0), 0);
  const totalMinutes = Math.round(paperSeconds(items) / 60);

  const confirmPublish = () => {
    // A scheme that does not total its question is the first thing a teacher
    // checks on a marked script — say so before students sit it, not after.
    const off = items.filter(
      (i) => (i.markingScheme?.length ?? 0) > 0 && schemeTotal(i.markingScheme) !== (i.marks ?? 0),
    );
    // The hint is the first lifeline; a question without one gives a student
    // a stock line on attempts 2 and 3 instead of help.
    const hintless = items.filter((i) => !i.lightHint?.trim());
    const warning = [
      off.length
        ? `The marking scheme does not total the marks on ${off.map((i) => `Q${i.index}`).join(', ')}.`
        : '',
      hintless.length
        ? `${hintless.map((i) => `Q${i.index}`).join(', ')} ${hintless.length === 1 ? 'has' : 'have'} no hint — “Generate TEAM with AI” can write one.`
        : '',
    ]
      .filter(Boolean)
      .map((line) => `\n\n${line}`)
      .join('');
    if (
      window.confirm(
        `Publish this paper? Students in the selected class will be able to attempt it.${warning}`,
      )
    ) {
      publish.mutate();
    }
  };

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
        <div className="flex flex-wrap items-center gap-2">
          {detail.hasOriginal && (
            <OriginalPdfButton
              customPaperId={detail.id}
              className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-paper-sunk disabled:opacity-50"
            />
          )}
          {(['paper', 'omr'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              disabled={items.length === 0}
              onClick={() => print(kind)}
              className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-paper-sunk disabled:opacity-50"
            >
              {kind === 'paper' ? 'Print paper' : 'Print OMR sheet'}
            </button>
          ))}
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${(STATUS_BADGE[detail.status] ?? STATUS_BADGE.draft).cls}`}
          >
            {(STATUS_BADGE[detail.status] ?? STATUS_BADGE.draft).text}
          </span>
        </div>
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
            {items.length} question{items.length === 1 ? '' : 's'} · {totalMarks} marks · about{' '}
            {totalMinutes} min · Save keeps this paper as a draft.
          </p>
          <button
            onClick={addQuestion}
            disabled={busy}
            className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-paper-sunk disabled:opacity-50"
          >
            + Add question
          </button>
          <button
            onClick={() => setBankOpen(true)}
            disabled={busy || !detail.subjectId}
            className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-paper-sunk disabled:opacity-50"
          >
            + Add from bank
          </button>
          <button
            onClick={() => save.mutate()}
            disabled={!dirty || busy}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {save.isPending ? 'Saving…' : 'Save draft'}
          </button>
          <button
            onClick={confirmPublish}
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
          Each question carries its TEAM — a Hint, the Explanation, the Answer with its marking
          scheme, and common Mistakes. “Generate TEAM with AI” fills what is blank and leaves what
          you wrote alone; ↻ on a part rewrites just that part. Everything it writes stays editable,
          and is marked as a draft until you touch it.
        </p>
      )}

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-card py-12 text-center">
          <p className="text-sm font-semibold text-ink">This draft is empty.</p>
          <p className="mt-1 text-xs text-slate-500">
            Add a question to start building the paper, or pull some from the bank.
          </p>
        </div>
      ) : (
        items.map((item) => (
          <PaperItemEditor
            key={item.index}
            detailId={detail.id}
            item={item}
            concepts={concepts.data ?? []}
            editable={editable}
            busy={busy}
            generating={generate.isPending && generate.variables?.index === item.index}
            tagging={tag.isPending && tag.variables === item.index}
            onPatch={patchItem}
            onTypeChange={changeType}
            onGenerate={(parts, mode) => generate.mutate({ index: item.index, parts, mode })}
            onTag={() => tag.mutate(item.index)}
            onRemove={() => removeQuestion(item.index)}
          />
        ))
      )}

      {/* Outside #root, so the print rules can drop the whole app from the
          page flow — see globals.css. */}
      {printing === 'paper' &&
        createPortal(<PrintablePaper header={printHeader} items={items} />, document.body)}
      {printing === 'omr' &&
        createPortal(<OmrSheet header={printHeader} items={items} />, document.body)}

      {bankOpen && detail.subjectId && (
        <QuestionBankPicker
          subjectId={detail.subjectId}
          subjectName={detail.subjectName ?? 'This subject'}
          inPaper={inPaper}
          onClose={() => setBankOpen(false)}
          onAdd={(b) => {
            setItems((current) => [
              ...current,
              normalizeItem(bankToItem(b, current.length + 1), current.length + 1),
            ]);
            setDirty(true);
            setMessage(`Added from the bank: ${b.subtopicName}. Save to keep it.`);
          }}
        />
      )}
    </div>
  );
}

/** A live render of `$…$` maths, shown only when there is some to render. */
function MathPreview({ text }: { text: string }) {
  if (!text.includes('$')) return null;
  return (
    <div className="mt-1.5 rounded-lg bg-paper-sunk px-3 py-2 text-sm text-ink">
      <span className="mr-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">
        Preview
      </span>
      <MathText>{text}</MathText>
    </div>
  );
}

export function PaperItemEditor({
  detailId,
  item,
  concepts,
  editable,
  busy,
  generating,
  tagging,
  onPatch,
  onTypeChange,
  onGenerate,
  onTag,
  onRemove,
}: {
  detailId: string;
  item: TeamItem;
  concepts: ConceptOption[];
  editable: boolean;
  busy: boolean;
  generating: boolean;
  tagging: boolean;
  onPatch: (index: number, patch: Partial<TeamItem>, part?: TeamPart) => void;
  onTypeChange: (index: number, type: PaperQuestionType) => void;
  onGenerate: (parts: TeamPart[], mode: 'fill' | 'rewrite') => void;
  onTag: () => void;
  /** Absent where there is nothing to remove the question from — the Author page. */
  onRemove?: () => void;
}) {
  const type = item.type ?? 'SHORT_DESC';
  const marks = item.marks ?? 1;
  const options = item.options?.length ? item.options : type === 'MCQ' ? ['', '', '', ''] : [];
  const locked = !editable || busy;

  const defaultSeconds = defaultAllocatedSeconds(type, marks);
  const seconds = item.allocatedSeconds ?? defaultSeconds;
  const limit = item.wordLimit ?? WORD_LIMIT[type];

  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-sm font-bold text-ink">Q{item.index}</span>
        <select
          value={type}
          disabled={locked}
          onChange={(event) => onTypeChange(item.index, event.target.value as PaperQuestionType)}
          className="rounded-lg border border-line bg-card px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-forest disabled:bg-paper-sunk"
        >
          {QUESTION_TYPES.map((questionType) => (
            <option key={questionType.value} value={questionType.value}>
              {questionType.label}
            </option>
          ))}
          {/* A row read out of a PDF can arrive as a written question. Show it
              as what it is; it cannot be published until it is changed. */}
          {!isEnabledQuestionType(type) && (
            <option value={type} disabled>
              {QUESTION_TYPE_LABEL[type]} — not offered
            </option>
          )}
        </select>
        <label className="flex items-center gap-1 text-xs text-slate-500">
          Marks
          <input
            type="number"
            min={0.5}
            step={0.5}
            value={item.marks ?? ''}
            disabled={locked}
            onChange={(event) =>
              onPatch(item.index, {
                marks: event.target.value === '' ? null : Number(event.target.value),
              })
            }
            className="w-14 rounded-lg border border-line px-2 py-1.5 text-center text-xs outline-none focus:border-forest disabled:bg-paper-sunk"
          />
        </label>

        {/* Time: the product derives it at publish and never asks. The default
            is that same rule, so leaving it alone changes nothing. */}
        <label className="flex items-center gap-1 text-xs text-slate-500">
          Time
          <input
            type="number"
            min={0.5}
            step={0.5}
            value={seconds / 60}
            disabled={locked}
            onChange={(event) =>
              onPatch(item.index, {
                allocatedSeconds:
                  event.target.value === '' ? null : Math.round(Number(event.target.value) * 60),
              })
            }
            className="w-14 rounded-lg border border-line px-2 py-1.5 text-center text-xs outline-none focus:border-forest disabled:bg-paper-sunk"
          />
          min
          {item.allocatedSeconds !== null && item.allocatedSeconds !== undefined ? (
            <button
              type="button"
              disabled={locked}
              onClick={() => onPatch(item.index, { allocatedSeconds: null })}
              className="ml-1 text-[11px] font-semibold text-forest hover:underline disabled:opacity-50"
              title={`The default for this type and marks is ${defaultSeconds / 60} min`}
            >
              set by you · reset
            </button>
          ) : (
            <span className="ml-1 text-[11px] text-slate-400">default</span>
          )}
        </label>

        {limit !== null && (
          <label className="flex items-center gap-1 text-xs text-slate-500">
            Answer in ≤
            <input
              type="number"
              min={5}
              step={5}
              value={limit}
              disabled={locked}
              onChange={(event) =>
                onPatch(item.index, {
                  wordLimit: event.target.value === '' ? null : Number(event.target.value),
                })
              }
              className="w-14 rounded-lg border border-line px-2 py-1.5 text-center text-xs outline-none focus:border-forest disabled:bg-paper-sunk"
            />
            words
          </label>
        )}

        {editable && onRemove && (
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
        disabled={locked}
        onChange={(event) => onPatch(item.index, { question: event.target.value })}
        rows={3}
        placeholder="Question text — maths in $…$, e.g. $x^2 + 5x + 6 = 0$"
        className="mt-3 w-full resize-y rounded-xl border border-line px-3 py-2 text-sm text-ink outline-none focus:border-forest disabled:bg-paper-sunk"
      />
      <MathPreview text={item.question} />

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
                  disabled={locked || !option.trim()}
                  onChange={() => onPatch(item.index, { correctOptionIdx: optionIndex })}
                />
                <input
                  value={option}
                  disabled={locked}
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

      <TeamEditor
        item={item}
        limit={limit}
        editable={editable}
        locked={locked}
        generating={generating}
        onPatch={onPatch}
        onGenerate={onGenerate}
      />

      <label className="mt-3 block">
        <span className={`${LABEL} text-slate-500`}>Video · the third-attempt lifeline</span>
        <input
          value={item.videoRef ?? ''}
          disabled={locked}
          placeholder="YouTube link — leave blank for this sub-topic’s videos"
          onChange={(event) => onPatch(item.index, { videoRef: event.target.value })}
          className={INPUT}
        />
        {item.videoRef?.trim() && !embeddableVideo(item.videoRef) && (
          <span className="mt-1 block text-[11px] text-bin-orange-text">
            Not a link to one video, so it can’t play in the exam — students will get a search
            instead. Paste a watch or share link.
          </span>
        )}
      </label>

      <ConceptTag
        item={item}
        concepts={concepts}
        editable={editable}
        locked={locked}
        tagging={tagging}
        onPatch={onPatch}
        onTag={onTag}
      />
    </div>
  );
}

/**
 * TEAM, in place of the two hint fields.
 *
 * One section with four parts rather than four loose fields, because the four
 * are read together — by the student as the ladder climbs, and by the teacher
 * on the class report's TEAM panel, which prints them in this same order.
 */
function TeamEditor({
  item,
  limit,
  editable,
  locked,
  generating,
  onPatch,
  onGenerate,
}: {
  item: TeamItem;
  limit: number | null;
  editable: boolean;
  locked: boolean;
  generating: boolean;
  onPatch: (index: number, patch: Partial<TeamItem>, part?: TeamPart) => void;
  onGenerate: (parts: TeamPart[], mode: 'fill' | 'rewrite') => void;
}) {
  const blanks = blankParts(item);
  const marks = item.marks ?? 0;
  const scheme = item.markingScheme ?? [];
  const total = schemeTotal(scheme);
  const answerWords = wordCount(item.answer);

  const main =
    blanks.length === 4
      ? { label: 'Generate TEAM with AI', mode: 'fill' as const, parts: blanks }
      : blanks.length > 0
        ? {
            label: `Fill ${blanks.length} blank part${blanks.length === 1 ? '' : 's'} with AI`,
            mode: 'fill' as const,
            parts: blanks,
          }
        : {
            label: 'Regenerate all four',
            mode: 'rewrite' as const,
            parts: ['T', 'E', 'A', 'M'] as TeamPart[],
          };

  const runMain = () => {
    if (
      main.mode === 'rewrite' &&
      !window.confirm('Replace all four parts with a new AI draft? What you wrote will be lost.')
    ) {
      return;
    }
    onGenerate(main.parts, main.mode);
  };

  const setScheme = (next: TeamItem['markingScheme']) =>
    onPatch(item.index, { markingScheme: next }, 'A');

  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-line">
      <div className="flex flex-wrap items-center gap-2 bg-paper-sunk px-3 py-2">
        <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-forest">TEAM</span>
        <span className="text-[11px] text-slate-500">{4 - blanks.length} of 4 written</span>
        {editable && (
          <button
            onClick={runMain}
            disabled={locked || !item.question.trim()}
            title={!item.question.trim() ? 'Write the question first' : undefined}
            className="ml-auto rounded-lg border border-forest bg-card px-3 py-1.5 text-xs font-semibold text-forest hover:bg-forest/5 disabled:opacity-50"
          >
            {generating ? 'Writing…' : main.label}
          </button>
        )}
      </div>

      <TeamPartRow part="T" item={item} editable={editable} locked={locked} onRewrite={onGenerate}>
        <label className="block">
          <span className={`${LABEL} text-amber-600`}>Hint · after a wrong first try</span>
          {/* Two lines, not one: a hint is a sentence, and a single-line
              field hid the half of it that names the step. */}
          <textarea
            value={item.lightHint ?? ''}
            disabled={locked}
            rows={2}
            placeholder="Point to the method without giving the answer"
            onChange={(event) => onPatch(item.index, { lightHint: event.target.value }, 'T')}
            className={`${INPUT} resize-y`}
          />
        </label>
      </TeamPartRow>

      <TeamPartRow part="E" item={item} editable={editable} locked={locked} onRewrite={onGenerate}>
        <textarea
          value={item.explanation ?? ''}
          disabled={locked}
          rows={4}
          placeholder={'A line of theory, then the worked steps — one per line'}
          onChange={(event) => onPatch(item.index, { explanation: event.target.value }, 'E')}
          className={`${INPUT} resize-y`}
        />
        <MathPreview text={item.explanation ?? ''} />
      </TeamPartRow>

      <TeamPartRow part="A" item={item} editable={editable} locked={locked} onRewrite={onGenerate}>
        <textarea
          value={item.answer}
          disabled={locked}
          rows={3}
          placeholder={
            item.type === 'MCQ' ? 'What the correct option says, in full' : 'The model answer'
          }
          onChange={(event) => onPatch(item.index, { answer: event.target.value }, 'A')}
          className={`${INPUT} resize-y`}
        />
        {limit !== null && item.answer.trim() && (
          <p
            className="mt-1 text-[11px]"

            style={{ color: answerWords > limit ? 'var(--orange-text)' : 'var(--ink-3)' }}
          >
            Model answer {answerWords} words · students get {limit}
            {answerWords > limit && ' — either the answer or the limit needs another look'}
          </p>
        )}
        <MathPreview text={item.answer} />

        <p className={`${LABEL} mt-3 text-slate-500`}>Marking scheme — where the marks are</p>
        <ul className="flex flex-col gap-1.5">
          {scheme.map((s, i) => (
            <li key={i} className="flex items-center gap-2">
              <input
                value={s.step}
                disabled={locked}
                placeholder="What earns the mark"
                onChange={(event) =>
                  setScheme(
                    scheme.map((x, j) => (j === i ? { ...x, step: event.target.value } : x)),
                  )
                }
                className={`${INPUT} flex-1`}
              />
              <input
                type="number"
                min={0.5}
                step={0.5}
                value={s.marks}
                disabled={locked}
                onChange={(event) =>
                  setScheme(
                    scheme.map((x, j) =>
                      j === i ? { ...x, marks: Number(event.target.value) } : x,
                    ),
                  )
                }
                className="w-16 rounded-xl border border-line px-2 py-2 text-center text-sm outline-none focus:border-forest disabled:bg-paper-sunk"
                aria-label="Marks for this step"
              />
              {editable && (
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => setScheme(scheme.filter((_, j) => j !== i))}
                  className="text-xs font-semibold text-slate-400 hover:text-red-600"
                  aria-label="Remove this step"
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-1.5 flex flex-wrap items-center gap-3">
          {editable && (
            <button
              type="button"
              disabled={locked}
              onClick={() => setScheme([...scheme, { step: '', marks: 1 }])}
              className="text-xs font-semibold text-forest hover:underline disabled:opacity-50"
            >
              + Add step
            </button>
          )}
          {scheme.length > 0 && (
            <span
              className="text-[11px] font-semibold"

              style={{ color: total === marks ? 'var(--green-text)' : 'var(--orange-text)' }}
            >
              {total === marks
                ? `Totals ${marks} of ${marks} ✓`
                : `Totals ${total} of ${marks} — a scheme has to add up to the question`}
            </span>
          )}
        </div>
      </TeamPartRow>

      <TeamPartRow part="M" item={item} editable={editable} locked={locked} onRewrite={onGenerate}>
        <textarea
          value={(item.mistakes ?? []).join('\n')}
          disabled={locked}
          rows={2}
          placeholder="One per line — what students get wrong here"
          onChange={(event) =>
            onPatch(item.index, { mistakes: event.target.value.split('\n') }, 'M')
          }
          className={`${INPUT} resize-y`}
        />
      </TeamPartRow>
    </div>
  );
}

function TeamPartRow({
  part,
  item,
  editable,
  locked,
  onRewrite,
  children,
}: {
  part: TeamPart;
  item: TeamItem;
  editable: boolean;
  locked: boolean;
  onRewrite: (parts: TeamPart[], mode: 'fill' | 'rewrite') => void;
  children: ReactNode;
}) {
  const drafted = item.aiDrafted?.includes(part);
  return (
    <div className="flex gap-3 border-t border-line px-3 py-3">
      <span
        aria-hidden
        className="flex h-6 w-6 flex-none items-center justify-center rounded-md text-xs font-bold"
        style={{ background: 'var(--brand-lime-soft)', color: 'var(--brand-ink)' }}
      >
        {part}
      </span>
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex items-center gap-2">
          <span className="text-xs font-bold text-ink">{TEAM_PART_LABEL[part]}</span>
          {drafted && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700">
              AI draft — review
            </span>
          )}
          {editable && (
            <button
              type="button"
              disabled={locked || !item.question.trim()}
              onClick={() => onRewrite([part], 'rewrite')}
              className="ml-auto text-[11px] font-semibold text-slate-500 hover:text-forest disabled:opacity-40"
              title={`Rewrite ${TEAM_PART_LABEL[part].toLowerCase()} with AI`}
            >
              ↻ Rewrite
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * The concept, as a tag on the syllabus rather than a free-text label.
 *
 * The product's field is a 2–4 word string that becomes a sub-topic at
 * publish; what it could not do was point at one that already exists, show
 * which chapter that is, or be re-read after the question changed.
 */
function ConceptTag({
  item,
  concepts,
  editable,
  locked,
  tagging,
  onPatch,
  onTag,
}: {
  item: TeamItem;
  concepts: ConceptOption[];
  editable: boolean;
  locked: boolean;
  tagging: boolean;
  onPatch: (index: number, patch: Partial<TeamItem>) => void;
  onTag: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const tagged = concepts.find((c) => c.subtopicId === item.subtopicId);
  const byChapter = useMemo(() => {
    const groups = new Map<string, ConceptOption[]>();
    for (const c of concepts) groups.set(c.chapterName, [...(groups.get(c.chapterName) ?? []), c]);
    return [...groups];
  }, [concepts]);

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        Concept
      </span>
      {editing ? (
        <select
          autoFocus
          value={item.subtopicId ?? ''}
          disabled={locked}
          onChange={(event) => {
            const picked = concepts.find((c) => c.subtopicId === event.target.value);
            onPatch(item.index, {
              subtopicId: picked?.subtopicId ?? null,
              concept: picked?.name ?? item.concept,
            });
            setEditing(false);
          }}
          onBlur={() => setEditing(false)}
          className="rounded-lg border border-line bg-card px-2 py-1.5 text-xs outline-none focus:border-forest"
        >
          <option value="">Choose a sub-topic</option>
          {byChapter.map(([chapter, list]) => (
            <optgroup key={chapter} label={chapter}>
              {list.map((c) => (
                <option key={c.subtopicId} value={c.subtopicId}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      ) : item.concept?.trim() ? (
        <span className="rounded-full border border-line bg-paper-sunk px-2.5 py-1 text-xs text-ink">
          <strong>{item.concept}</strong>
          {tagged ? <span className="text-slate-500"> · {tagged.chapterName}</span> : null}
          {!tagged && <span className="text-slate-400"> · not on the syllabus yet</span>}
        </span>
      ) : (
        <span className="text-xs italic text-slate-400">Not tagged</span>
      )}
      {editable && !editing && (
        <>
          <button
            type="button"
            disabled={locked}
            onClick={() => setEditing(true)}
            className="text-xs font-semibold text-slate-500 hover:text-forest disabled:opacity-40"
            title="Pick the sub-topic yourself"
          >
            ✎ Change
          </button>
          <button
            type="button"
            disabled={locked || !item.question.trim()}
            onClick={onTag}
            className="text-xs font-semibold text-slate-500 hover:text-forest disabled:opacity-40"
            title="Re-read the question and tag it again"
          >
            {tagging ? 'Reading…' : '↻ Re-tag with AI'}
          </button>
        </>
      )}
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
