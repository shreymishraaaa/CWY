// A paper row's similar questions: what a student meets at tries 2 and 3
// instead of this question again. Drafted by AI while an upload is read, and
// on demand here; every one stays editable, because the teacher's review is
// what stands between a drafted key and a student's marks.
import {
  SIMILAR_PER_QUESTION,
  similarQuestionProblem,
  type SimilarQuestionItem,
} from '@cwy/config/contracts';
import type { CustomPaperItem } from '@/types';
import type { PaperQuestionType } from './editorItems';
import type { PatchItem } from './PaperItemEditor';

const LABEL = 'mb-1 block text-fs-11 font-semibold uppercase tracking-wide text-slate-500';
const INPUT =
  'w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-forest disabled:bg-paper-sunk';

const ORDINAL = ['1st', '2nd', '3rd'];

export function SimilarQuestionsEditor({
  idPrefix,
  item,
  type,
  locked,
  drafting,
  onPatch,
  onDraft,
}: {
  idPrefix: string;
  item: CustomPaperItem;
  type: PaperQuestionType;
  locked: boolean;
  drafting: boolean;
  onPatch: PatchItem;
  onDraft: () => void;
}) {
  const similar = item.similar ?? [];
  const isMcq = type === 'MCQ';

  const put = (next: SimilarQuestionItem[]) => onPatch(item.index, { similar: next });
  const patchOne = (at: number, patch: Partial<SimilarQuestionItem>) =>
    put(similar.map((s, i) => (i === at ? { ...s, ...patch } : s)));

  return (
    <div className="mt-3 rounded-xl border border-line bg-paper p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-fs-11 font-bold uppercase tracking-[0.08em] text-forest">
          Similar questions
        </span>
        <span className="text-xs text-slate-500">
          {similar.length} of {SIMILAR_PER_QUESTION} · asked at tries 2 and 3 instead of this one
        </span>
        <button
          type="button"
          disabled={locked || drafting}
          onClick={onDraft}
          className="ml-auto rounded-full border border-line bg-card px-3 py-1 text-xs font-semibold text-forest hover:bg-paper-sunk disabled:opacity-50"
        >
          {drafting ? 'Writing…' : similar.length ? '↻ Redraft with AI' : 'Draft with AI'}
        </button>
      </div>

      {similar.length < SIMILAR_PER_QUESTION && (
        <p className="mt-2 text-xs text-slate-600">
          {similar.length === 0
            ? 'None yet. Without them, tries 2 and 3 ask this question again.'
            : 'Only one. The third try will ask this question again.'}
        </p>
      )}

      {similar.map((s, at) => {
        const problem = similarQuestionProblem(
          { type, question: item.question, options: item.options ?? null },
          s,
        );
        const options = s.options?.length ? s.options : isMcq ? ['', '', '', ''] : [];
        return (
          <div key={at} className="mt-3 rounded-lg border border-line bg-card p-3">
            <div className="mb-2 flex items-center gap-2">
              <span className="text-xs font-bold text-ink">
                Q{item.index} · {ORDINAL[at] ?? `${at + 1}th`} similar
              </span>
              {problem && (
                <span className="text-fs-11 text-bin-pink-text">This one {problem}.</span>
              )}
              <button
                type="button"
                disabled={locked}
                onClick={() => put(similar.filter((_, i) => i !== at))}
                className="ml-auto text-xs text-slate-500 hover:text-bin-pink-text disabled:opacity-50"
              >
                Remove
              </button>
            </div>

            <label className="block">
              <span className={LABEL}>Question</span>
              <textarea
                value={s.question}
                disabled={locked}
                rows={2}
                onChange={(event) => patchOne(at, { question: event.target.value })}
                className={INPUT}
              />
            </label>

            {isMcq ? (
              <div className="mt-2 flex flex-col gap-1.5">
                <span className={LABEL}>Options · mark the correct one</span>
                {options.map((option, optionIndex) => (
                  <div key={optionIndex} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`${idPrefix}-similar-${item.index}-${at}`}
                      checked={s.correctOptionIdx === optionIndex}
                      disabled={locked}
                      onChange={() =>
                        patchOne(at, {
                          correctOptionIdx: optionIndex,
                          answer: options[optionIndex] ?? '',
                        })
                      }
                    />
                    <input
                      value={option}
                      disabled={locked}
                      onChange={(event) => {
                        const next = [...options];
                        next[optionIndex] = event.target.value;
                        patchOne(at, {
                          options: next,
                          answer:
                            s.correctOptionIdx === optionIndex ? event.target.value : s.answer,
                        });
                      }}
                      className={INPUT}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <label className="mt-2 block">
                <span className={LABEL}>Answer</span>
                <textarea
                  value={s.answer}
                  disabled={locked}
                  rows={2}
                  onChange={(event) => patchOne(at, { answer: event.target.value })}
                  className={INPUT}
                />
              </label>
            )}

            <label className="mt-2 block">
              <span className={LABEL}>Tip · shown after it is tried</span>
              <input
                value={s.lightHint ?? ''}
                disabled={locked}
                onChange={(event) => patchOne(at, { lightHint: event.target.value })}
                className={INPUT}
              />
            </label>
            <label className="mt-2 block">
              <span className={LABEL}>Explanation · the idea, then the worked steps</span>
              <textarea
                value={s.explanation ?? ''}
                disabled={locked}
                rows={3}
                onChange={(event) => patchOne(at, { explanation: event.target.value })}
                className={INPUT}
              />
            </label>
          </div>
        );
      })}
    </div>
  );
}
