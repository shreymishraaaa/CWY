// The ladder's last rung, shown once a question closes in Pink — or, on the
// similar-question journey, after any third try, right or wrong: the last
// question in small steps, then CWY's own scaffold for its sub-topic.
// Encouraging, never punitive — nothing here is scored.
// A question with a picture gets pictures in its steps too: its own picture
// again where a step asks the student to look, and drawings — one, or two to
// compare — that the server draws after the steps arrive.
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { apiGet } from '@/lib/api';
import type { ExamScaffoldDTO, ScaffoldStepsDTO, ScaffoldVisualDTO } from '@/types';
import { ScaffoldIcon } from '@/components/exam/icons';
import { MathText } from '@/components/exam/MathText';

interface ScaffoldRevealProps {
  spId: string;
  questionId: string;
  /** The last try was right (Orange): the steps confirm a method, not rescue one. */
  solved?: boolean;
  onContinue: () => void;
}

export function ScaffoldReveal({
  spId,
  questionId,
  solved = false,
  onContinue,
}: ScaffoldRevealProps) {
  // Two asks, as the theory drawer makes: the authored scaffold is a read, the
  // steps are written by a model and can be slow or absent. Neither waits on
  // the other.
  const authored = useQuery({
    queryKey: ['exam-scaffold', spId, questionId],
    staleTime: Infinity,
    queryFn: () =>
      apiGet<{ scaffold: ExamScaffoldDTO }>(`/student-papers/${spId}/scaffold/${questionId}`),
  });
  // Pictures are drawn after the steps are written: ask again while they are,
  // for as long as a drawing could reasonably take.
  const openedAt = useRef(Date.now());
  const forQuestion = useQuery({
    queryKey: ['exam-scaffold-steps', spId, questionId],
    staleTime: Infinity,
    retry: false,
    queryFn: () =>
      apiGet<{ steps: ScaffoldStepsDTO | null }>(
        `/student-papers/${spId}/scaffold-steps/${questionId}`,
      ),
    refetchInterval: (query) =>
      query.state.data?.steps?.picturesPending && Date.now() - openedAt.current < PICTURE_WAIT_MS
        ? 4_000
        : false,
  });

  const scaffold = authored.data?.scaffold ?? null;
  const levels = scaffold?.levels ?? [];
  const steps = forQuestion.data?.steps ?? null;
  const loading = authored.isLoading || forQuestion.isLoading;

  return (
    // `bg-pink-50` was a raw Tailwind tint, so it stayed light while the themed
    // ink above it went near-white — the heading vanished into the panel. The
    // bin ramp re-points with the theme; the literal never could.
    <div className="flex flex-col gap-4 rounded-2xl border border-bin-pink-border bg-bin-pink-bg p-5">
      <div className="flex flex-col items-center gap-2 text-center">
        <motion.div
          initial={{ scale: 0.6, rotate: -8, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          // Was `var(--bin-pink-text)`, which is not a token — the ramp stop is
          // `--pink-text`. Undefined, so the icon silently inherited body ink.
          style={{ color: 'var(--pink-text)' }}
        >
          <ScaffoldIcon className="h-10 w-10" />
        </motion.div>
        <p className="text-lg font-bold text-bin-pink-text">
          {solved ? 'You got there!' : "We'll get there!"}
        </p>
        <p className="max-w-sm text-sm text-slate-600">
          {solved
            ? 'Scaffolding unlocked. Here is the last question in smaller steps, so the method sticks.'
            : 'Scaffolding unlocked. Here is this question again in smaller steps — climb them one at a time.'}
        </p>
      </div>

      {loading && (
        <p className="animate-pulse rounded-xl bg-card p-3 text-center text-xs text-slate-500">
          Breaking this question into steps…
        </p>
      )}

      {steps && <StepLadder steps={steps} />}

      {levels.length > 0 && (
        <section className="rounded-[14px] border border-slate-200 bg-card p-4">
          <p className="text-fs-10 font-bold uppercase tracking-[0.08em] text-slate-500">
            From the basics · {scaffold?.subtopicName}
          </p>
          <ol className="mt-2 flex flex-col gap-3">
            {levels.map((level) => (
              <li key={level.level}>
                <p className="text-sm font-semibold text-ink">Rung {level.level + 1}</p>
                <div className="mt-1 space-y-1.5 text-sm leading-relaxed text-slate-700">
                  {level.theoryNote.split(/\n{2,}/).map((para, i) => (
                    <p key={i}>
                      <MathText>{para}</MathText>
                    </p>
                  ))}
                </div>
                {level.workedExamples.map((example, i) =>
                  example.step || example.explanation ? (
                    <div
                      key={i}
                      className="mt-2 rounded-lg bg-slate-50 p-2.5 text-sm text-slate-700"
                    >
                      {example.step && (
                        <p className="font-semibold">
                          <MathText>{example.step}</MathText>
                        </p>
                      )}
                      {example.explanation && (
                        <p>
                          <MathText>{example.explanation}</MathText>
                        </p>
                      )}
                    </div>
                  ) : null,
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {!loading && (
        <p className="text-center text-xs text-slate-600">
          {!steps && levels.length === 0 && 'No steps are written for this one yet. '}
          After you submit, answer it again from your Cards — the AI tutor is there too.
        </p>
      )}

      <button
        type="button"
        onClick={onContinue}
        className="self-center rounded-xl bg-slate-900 px-5 py-2.5 font-semibold text-white transition hover:bg-slate-800"
      >
        Back to questions
      </button>
    </div>
  );
}

/** How long the panel keeps asking for pictures still being drawn. */
const PICTURE_WAIT_MS = 150_000;

/** The steps one at a time: each opens only when the student asks for it. */
function StepLadder({ steps }: { steps: ScaffoldStepsDTO }) {
  const drawn = hasDrawnPictures(steps);
  const [shown, setShown] = useState(1);
  const all = steps.steps;

  return (
    <section className="rounded-[14px] border border-slate-200 bg-card p-4">
      <p className="text-fs-10 font-bold uppercase tracking-[0.08em] text-slate-500">
        Step by step
      </p>
      <h4 className="mt-1 text-sm font-semibold text-ink">
        <MathText>{steps.title}</MathText>
      </h4>
      <ol className="mt-3 flex flex-col gap-2.5">
        {all.slice(0, shown).map((step, i) => (
          <motion.li
            key={i}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.15 }}
            className="flex gap-3"
          >
            <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full border border-bin-pink-border bg-bin-pink-bg text-xs font-bold text-bin-pink-text">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold text-ink">
                <MathText>{step.title}</MathText>
              </p>
              <p className="mt-0.5 leading-relaxed text-slate-700">
                <MathText>{step.detail}</MathText>
              </p>
              {step.visual && <StepVisual visual={step.visual} />}
            </div>
          </motion.li>
        ))}
      </ol>
      {shown < all.length ? (
        <button
          type="button"
          onClick={() => setShown((n) => n + 1)}
          className="mt-3 w-full rounded-xl border border-slate-200 bg-card px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          Show step {shown + 1} of {all.length}
        </button>
      ) : (
        <p className="mt-3 text-xs text-slate-500">Now work the last step out yourself.</p>
      )}
      {drawn && (
        <p className="mt-2 text-fs-10 text-slate-400">
          Pictures drawn by AI for CWY to explain each idea.
        </p>
      )}
    </section>
  );
}

/** True when a shown step has a picture the AI drew (not the question's own). */
function hasDrawnPictures(steps: ScaffoldStepsDTO): boolean {
  return steps.steps.some((step) => step.visual && step.visual.kind !== 'question');
}

/**
 * A step's pictures: the question's own picture again, one drawing, or two
 * drawings side by side to compare. A picture still being drawn holds its
 * place, so the step does not jump when it arrives.
 */
function StepVisual({ visual }: { visual: ScaffoldVisualDTO }) {
  if (visual.kind === 'compare' && visual.pictures.length === 2) {
    return (
      <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <StepPicture picture={visual.pictures[0]!} />
        <span className="rounded-full border border-bin-pink-border bg-bin-pink-bg px-2 py-0.5 text-fs-10 font-bold uppercase text-bin-pink-text">
          vs
        </span>
        <StepPicture picture={visual.pictures[1]!} />
      </div>
    );
  }
  // The question's own picture keeps its shape; a drawing is square.
  const own = visual.kind === 'question';
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {visual.pictures.map((picture, i) => (
        <div key={i} className={own ? 'w-full max-w-md' : 'w-full max-w-[16rem]'}>
          <StepPicture picture={picture} natural={own} />
        </div>
      ))}
    </div>
  );
}

function StepPicture({
  picture,
  natural = false,
}: {
  picture: ScaffoldVisualDTO['pictures'][number];
  /** Shown at its own shape, not in the drawings' square frame. */
  natural?: boolean;
}) {
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      {picture.url ? (
        <img
          src={picture.url}
          alt={picture.caption || 'The question’s picture'}
          width={picture.width ?? undefined}
          height={picture.height ?? undefined}
          className={`w-full rounded-lg border border-slate-200 bg-white object-contain ${
            natural ? 'h-auto' : 'aspect-square'
          }`}
        />
      ) : (
        <div className="flex aspect-square w-full animate-pulse items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-2 text-center text-fs-11 text-slate-500">
          Drawing a picture for this step…
        </div>
      )}
      {picture.caption && (
        <figcaption className="text-center text-xs leading-snug text-slate-600">
          {picture.caption}
        </figcaption>
      )}
    </figure>
  );
}
