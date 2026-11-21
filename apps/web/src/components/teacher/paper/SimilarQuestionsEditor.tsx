// A paper row's similar questions: what a student meets at tries 2 and 3
// instead of this question again. Drafted by AI while an upload is read, and
// on demand here; every one stays editable, because the teacher's review is
// what stands between a drafted key and a student's marks.
//
// A similar question to "identify the asana" names a different asana, so it
// carries a picture of its own, drawn by AI when it was drafted. It is shown
// here to be checked against the answer, and can be removed. When the row's
// choices are pictures, so are its similar questions' — the row's own under
// another question, or new ones drawn by AI — shown beside each choice.
import {
  SIMILAR_PER_QUESTION,
  similarQuestionProblem,
  type SimilarQuestionItem,
} from '@cwy/config/contracts';
import type { CustomPaperItem } from '@/types';
import { pictureKeys, usePictureUrls, type PictureEndpoints } from '@/lib/questionPictures';
import type { PaperQuestionType } from './editorItems';
import type { PatchItem } from './PaperItemEditor';

const LABEL = 'mb-1 block text-fs-11 font-semibold uppercase tracking-wide text-slate-500';
const INPUT =
  'w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-forest disabled:bg-paper-sunk';

const ORDINAL = ['1st', '2nd', '3rd'];

/** A choice's picture, beside the label it is chosen by. */
function ChoiceThumb({ url, failed, label }: { url?: string; failed: boolean; label: string }) {
  return url ? (
    <img
      src={url}
      alt={label}
      className="h-20 w-28 flex-none rounded-lg border border-line bg-white object-contain"
    />
  ) : (
    <span className="flex h-20 w-28 flex-none items-center justify-center rounded-lg border border-line bg-paper-sunk text-xs text-slate-500">
      {failed ? 'Could not load' : 'Loading…'}
    </span>
  );
}

export function SimilarQuestionsEditor({
  idPrefix,
  item,
  type,
  locked,
  drafting,
  pictures,
  onPatch,
  onDraft,
}: {
  idPrefix: string;
  item: CustomPaperItem;
  type: PaperQuestionType;
  locked: boolean;
  drafting: boolean;
  /** Where pictures' URLs come from. Absent, a similar question's picture is not shown. */
  pictures?: PictureEndpoints;
  onPatch: PatchItem;
  onDraft: () => void;
}) {
  const similar = item.similar ?? [];
  const isMcq = type === 'MCQ';
  const urls = usePictureUrls(pictures, pictureKeys(similar.flatMap((s) => s.images ?? [])));
  // A picture the row does not have was drawn for the similar question.
  const rowKeys = new Set((item.images ?? []).map((image) => image.key));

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
          { type, question: item.question, options: item.options ?? null, images: item.images },
          s,
        );
        const options = s.options?.length ? s.options : isMcq ? ['', '', '', ''] : [];
        const own = (s.images ?? []).filter((image) => image.option == null);
        const choicePicture = (option: number) =>
          (s.images ?? []).find((image) => image.option === option);
        const choicePictures = (s.images ?? []).filter((image) => image.option != null);
        const choicesDrawn = choicePictures.some((image) => !rowKeys.has(image.key));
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

            {pictures && own.length > 0 && (
              <div className="mt-2">
                <span className={LABEL}>
                  Its own picture · drawn by AI — check it matches the answer
                </span>
                <div className="flex flex-wrap gap-2">
                  {own.map((image) => {
                    const url = urls.data?.[image.key];
                    return (
                      <div key={image.key} className="flex items-end gap-2">
                        {url ? (
                          <img
                            src={url}
                            alt={`Picture for Q${item.index}'s ${ORDINAL[at] ?? `${at + 1}th`} similar question`}
                            className="max-h-48 max-w-full rounded-lg border border-line bg-white object-contain"
                          />
                        ) : (
                          <span className="flex h-24 w-36 items-center justify-center rounded-lg border border-line bg-paper-sunk text-xs text-slate-500">
                            {urls.isError ? 'Could not load' : 'Loading…'}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() =>
                            patchOne(at, {
                              images: (s.images ?? []).filter((other) => other.key !== image.key),
                            })
                          }
                          className="text-xs text-slate-500 hover:text-bin-pink-text disabled:opacity-50"
                        >
                          Remove picture
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {isMcq ? (
              <div className="mt-2 flex flex-col gap-1.5">
                <span className={LABEL}>
                  {choicePictures.length === 0
                    ? 'Options · mark the correct one'
                    : choicesDrawn
                      ? 'Options · pictures drawn by AI — check each one, then mark the correct one'
                      : 'Options · this question’s own pictures, asked about another way — mark the correct one'}
                </span>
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
                    {pictures && choicePicture(optionIndex) && (
                      <ChoiceThumb
                        url={urls.data?.[choicePicture(optionIndex)!.key]}
                        failed={urls.isError}
                        label={`Option ${'ABCDEF'[optionIndex] ?? optionIndex + 1} of Q${item.index}'s ${ORDINAL[at] ?? `${at + 1}th`} similar question`}
                      />
                    )}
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
