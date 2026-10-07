/**
 * The exam header, with a way out.
 *
 * Shadows `@/components/exam/ExamHeader` by wrapping it. The exam screen had no
 * exit at all: the only ways off a paper were to submit it or to use the
 * browser's back button, so a student who opened the wrong paper, or had to
 * stop, either handed in a half-done paper or left by a door nobody showed them.
 *
 * Leaving does not submit. Every answered question is already saved as it is
 * graded, so the paper stays in progress and "Resume" brings the student back
 * to it — only an answer typed and not yet submitted is lost, and the
 * confirmation says so. The header sits on both the question list and every
 * question, so the button is reachable from either.
 */
import { useEffect, useState, type ComponentProps } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ExamHeader as ProductExamHeader } from '../../../../web/src/components/exam/ExamHeader';

type Props = ComponentProps<typeof ProductExamHeader>;

export function ExamHeader(props: Props) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!confirming) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setConfirming(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirming]);

  // Back to wherever the paper was started from — Assigned, Past papers, Today.
  // A paper opened straight from a link has nowhere in the app to go back to.
  const leave = () => {
    // Everything fetched before the paper began is now out of date, and the
    // cache would serve it for 30 s: the lists would offer "Start" on the paper
    // just left, and Resume would hydrate the exam from the empty session it
    // opened with — showing 0 answered over answers that are saved.
    void queryClient.invalidateQueries({ queryKey: ['papers'] });
    void queryClient.invalidateQueries({ queryKey: ['challenge'] });
    void queryClient.invalidateQueries({ queryKey: ['session'] });
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (index > 0) navigate(-1);
    else navigate('/tests/assigned', { replace: true });
  };

  const done = props.attempted;
  return (
    <div className="sticky top-0 z-30">
      <div className="border-b border-slate-200 bg-card">
        <div className="mx-auto flex max-w-3xl items-center px-3 py-1.5">
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="text-sm font-semibold text-slate-600 transition-colors duration-150 hover:text-ink"
          >
            ← Leave exam
          </button>
        </div>
      </div>
      <ProductExamHeader {...props} />

      {confirming && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center"
          onClick={() => setConfirming(false)}
        >
          <div
            className="w-full max-w-md rounded-t-2xl bg-card p-5 shadow-xl sm:rounded-2xl"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Leave this exam"
          >
            <h3 className="text-lg font-bold text-ink">Leave this exam?</h3>
            <p className="mt-2 text-sm text-slate-600">
              {done > 0
                ? `Your ${done} answered question${done === 1 ? ' is' : 's are'} saved.`
                : 'You haven’t answered anything yet.'}{' '}
              The paper stays open — choose <strong>Resume</strong> on it to carry on where you
              left off.
            </p>
            <p className="mt-2 text-xs text-slate-400">
              An answer you have typed but not submitted won’t be kept. Leaving doesn’t submit the
              paper.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Keep going
              </button>
              <button
                type="button"
                onClick={leave}
                className="flex-1 rounded-xl bg-slate-900 px-4 py-2.5 font-semibold text-white hover:bg-slate-800"
              >
                Leave exam
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
