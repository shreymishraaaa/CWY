/**
 * The answer panel, with a reading window in front of it.
 *
 * Shadows `@/components/exam/AnswerPanel` by wrapping it. A subjective question
 * can carry `answerUnlockSeconds`, set by the teacher in the paper editor, and
 * then it runs two timers, one after the other:
 *
 *  1. **Reading.** The question opens and a countdown starts. The question is on
 *     screen; the answer box is not.
 *  2. **The bucket timer.** When the countdown ends the product's own panel
 *     mounts, and its question timer — the one that decides Green from Purple —
 *     starts from that moment, so reading never costs a student Green.
 *
 * Holding the product panel back until the window ends is the whole mechanism:
 * its timer starts on mount, so nothing in it had to change. A question with no
 * window, or one already attempted, goes straight to the product panel.
 */
import { useEffect, useState } from 'react';
import type { Question } from '@/types';
import { useExamStore } from '@/store/examStore';
import { QuestionDisplay } from '@/components/exam/QuestionDisplay';
import { AnswerPanel as ProductAnswerPanel } from '../../../../web/src/components/exam/AnswerPanel';

type WithReading = Question & { answerUnlockSeconds?: number | null };

/**
 * When each question was first opened, per session.
 *
 * Kept outside the component so "← All questions" and back carries on the
 * countdown rather than restarting it.
 */
const OPENED = new Map<string, number>();

const clock = (seconds: number): string => {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function AnswerPanel({ onClose }: { onClose: () => void }) {
  const activeId = useExamStore((s) => s.activeQuestionId);
  // Keyed so each question starts with its own clocks.
  return <ReadingGate key={activeId ?? ''} onClose={onClose} />;
}

function ReadingGate({ onClose }: { onClose: () => void }) {
  const spId = useExamStore((s) => s.spId);
  const activeId = useExamStore((s) => s.activeQuestionId);
  const question = useExamStore((s) => s.questions.find((q) => q.id === s.activeQuestionId)) as
    | WithReading
    | undefined;
  const touched = useExamStore((s) =>
    activeId ? Boolean(s.results[activeId]) || (s.attempts[activeId]?.length ?? 0) > 0 : false,
  );

  const windowSeconds =
    question && question.type !== 'MCQ' ? Math.max(0, question.answerUnlockSeconds ?? 0) : 0;
  const timed = windowSeconds > 0 && !touched;

  const [mountedAt] = useState(() => Date.now());
  const [openedAt] = useState(() => {
    const key = `${spId}__${activeId}`;
    const at = OPENED.get(key) ?? mountedAt;
    OPENED.set(key, at);
    return at;
  });
  const [now, setNow] = useState(mountedAt);

  useEffect(() => {
    if (!timed) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [timed]);

  const opensAt = openedAt + windowSeconds * 1000;
  const reading = timed && now < opensAt;

  if (!question) return <ProductAnswerPanel onClose={onClose} />;

  if (reading) {
    return (
      <div className="mx-auto max-w-2xl px-3 py-4">
        <button onClick={onClose} className="mb-3 text-sm text-slate-500 hover:text-ink">
          ← All questions
        </button>
        <div className="rounded-2xl border border-slate-200 bg-card p-4 shadow-sm">
          <QuestionDisplay question={question} />
          <div className="mt-4 rounded-xl border border-line bg-paper-sunk p-4 text-center">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Reading time
            </p>
            <p className="mt-1 text-3xl font-bold text-ink" data-numeric="">
              {clock((opensAt - now) / 1000)}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              Read the question carefully. The answer box opens when this reaches zero, and your
              question timer starts then.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // The product panel's timer starts on its mount: when the window ended, or
  // now if the window had already ended before this question was reopened.
  const bucketStart = Math.max(opensAt, mountedAt);
  const spent = (now - bucketStart) / 1000;
  const over = spent > question.allocatedSeconds;

  return (
    <>
      {timed && (
        <div className="mx-auto max-w-2xl px-3 pt-4">
          <p
            className={`rounded-xl border px-3 py-2 text-sm font-semibold ${
              over
                ? 'border-bin-purple-border bg-bin-purple-bg text-bin-purple-text'
                : 'border-bin-green-border bg-bin-green-bg text-bin-green-text'
            }`}
            data-numeric=""
          >
            Question timer {clock(spent)} ·{' '}
            {over
              ? `past ${clock(question.allocatedSeconds)} — a right answer now lands in Purple`
              : `Green within ${clock(question.allocatedSeconds)}`}
          </p>
        </div>
      )}
      <ProductAnswerPanel onClose={onClose} />
    </>
  );
}
