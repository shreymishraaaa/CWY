// (5) Orchestrator for the attempt ladder:
// IDLE → ANSWERING → GRADING → RESULT → [ATTEMPT_2 | ATTEMPT_3 | DONE]
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import type { Attempt, BinColor, Question, SupportPayload } from '@/types';
import { nextAttemptIndex, useExamStore } from '@/store/examStore';
import { useGradingPoller } from '@/hooks/useGradingPoller';
import { QuestionDisplay } from '@/components/exam/QuestionDisplay';
import { AttemptBar } from '@/components/exam/AttemptBar';
import { MCQInput } from '@/components/exam/MCQInput';
import { TypedInput } from '@/components/exam/TypedInput';
import { ScanUpload } from '@/components/exam/ScanUpload';
import { GradingSpinner } from '@/components/exam/GradingSpinner';
import { BinReveal } from '@/components/exam/BinReveal';
import { ScaffoldReveal } from '@/components/exam/ScaffoldReveal';
import { HelplineDrawer } from '@/components/exam/HelplineDrawer';
import { MotivationBanner } from '@/components/MotivationBanner';

type AttemptResponse =
  | { finalized: true; finalBin: BinColor; earnedMarks: number; attemptsUsed: number; overTime: boolean; scaffoldActive: boolean }
  | { finalized: false; isCorrect: false; nextState: string; nextAttemptIndex: number; support?: SupportPayload | null }
  | { pending: true; jobId: string };

function youTubeEmbed(ref?: string | null): string | null {
  if (!ref) return null;
  const idMatch = ref.match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/);
  const id = idMatch ? idMatch[1] : /^[\w-]{11}$/.test(ref) ? ref : null;
  return id ? `https://www.youtube.com/embed/${id}` : null;
}

/** Increment an effort counter by 1s while `active` is true. */
function useEffortTimer(type: 'hint' | 'video' | 'theory', active: boolean) {
  const increment = useExamStore((s) => s.incrementEffort);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => increment(type, 1), 1000);
    return () => window.clearInterval(id);
  }, [type, active, increment]);
}

export function AnswerPanel({ onClose }: { onClose: () => void }) {
  const spId = useExamStore((s) => s.spId);
  const questions = useExamStore((s) => s.questions);
  const activeId = useExamStore((s) => s.activeQuestionId);
  const result = useExamStore((s) => (activeId ? s.results[activeId] : undefined));
  const recordAttempt = useExamStore((s) => s.recordAttempt);
  const recordResult = useExamStore((s) => s.recordResult);
  const pendingJobId = useExamStore((s) => s.pendingJobId);
  const setPendingJob = useExamStore((s) => s.setPendingJob);

  const question = useMemo<Question | undefined>(
    () => questions.find((q) => q.id === activeId),
    [questions, activeId],
  );

  const attemptIndex = useExamStore((s) => (activeId ? nextAttemptIndex(s, activeId) : null));

  const [submitting, setSubmitting] = useState(false);
  const [scanMode, setScanMode] = useState<'typed' | 'scan'>('typed');
  const [theoryOpen, setTheoryOpen] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  // Support unlocked for THIS question, captured from the wrong-attempt response.
  const [support, setSupport] = useState<SupportPayload | null>(null);
  // Transient note for AI grades that need manual review / failed.
  const [gradeNote, setGradeNote] = useState<string | null>(null);
  const startRef = useRef<number>(Date.now());

  // Reset per-question UI state when the active question changes.
  useEffect(() => {
    startRef.current = Date.now();
    setScanMode('typed');
    setShowVideo(false);
    setSupport(null);
    setGradeNote(null);
  }, [activeId]);

  // Poll the AI grading job as a fallback to the socket result.
  const poller = useGradingPoller(pendingJobId);

  // When the real result arrives (socket or poll-complete), clear pending.
  useEffect(() => {
    if (result && pendingJobId) setPendingJob(null);
  }, [result, pendingJobId, setPendingJob]);

  // Apply an async AI grade once its job finishes. The worker runs in a separate
  // process (no socket to this client), so the poller is the delivery channel:
  // we apply its result exactly like a synchronous attempt response.
  useEffect(() => {
    if (!pendingJobId || !activeId || !spId) return;
    const state = poller.data?.state;

    if (state === 'failed') {
      setGradeNote("We couldn't grade that answer. Please try submitting again.");
      setPendingJob(null);
      return;
    }
    if (state !== 'completed' || !poller.data?.result) return;

    const r = poller.data.result;
    const method = question?.type === 'MCQ' ? 'OPTION' : scanMode === 'scan' ? 'SCAN' : 'TYPED';

    if (r.finalized) {
      recordAttempt({
        id: `${activeId}-${r.attemptIndex}`,
        studentPaperId: spId,
        questionId: activeId,
        attemptIndex: r.attemptIndex,
        submittedAnswer: null,
        answerMethod: method,
        isCorrect: r.isCorrect,
        secondsTaken: 0,
      });
      recordResult({
        studentPaperId: spId,
        questionId: activeId,
        finalBin: r.finalBin,
        earnedMarks: r.earnedMarks,
        attemptsUsed: r.attemptsUsed,
        overTime: r.overTime,
        scaffoldActive: r.scaffoldActive,
      });
    } else if (r.manualReview) {
      // Attempt stays pending server-side; let the student know and keep them here.
      setGradeNote('Your answer has been sent for manual review. You can continue for now.');
    } else {
      // Wrong but ladder open — record the miss and reveal the unlocked support.
      recordAttempt({
        id: `${activeId}-${r.attemptIndex}`,
        studentPaperId: spId,
        questionId: activeId,
        attemptIndex: r.attemptIndex,
        submittedAnswer: null,
        answerMethod: method,
        isCorrect: false,
        secondsTaken: 0,
      });
      setSupport(r.support ?? null);
      startRef.current = Date.now();
    }
    setPendingJob(null);
  }, [poller.data, pendingJobId, activeId, spId, question, scanMode, recordAttempt, recordResult, setPendingJob]);

  // Reload fallback: if the page was refreshed mid-ladder we no longer hold the
  // inline `support` from the wrong-attempt response, so re-fetch what the
  // server says is currently unlocked. Skipped entirely once `support` is set.
  const supportQuery = useQuery({
    queryKey: ['support', spId, activeId, attemptIndex],
    enabled: Boolean(spId && activeId) && (attemptIndex ?? 1) >= 2 && !result && !support,
    queryFn: () =>
      apiGet<{ support: SupportPayload | null }>(`/student-papers/${spId}/support/${activeId}`),
  });

  useEffortTimer('hint', !result && (attemptIndex ?? 1) >= 2);
  useEffortTimer('video', showVideo && !result);
  useEffortTimer('theory', theoryOpen);

  if (!question || !activeId || !spId) return null;

  const secondsTaken = () => Math.max(1, Math.round((Date.now() - startRef.current) / 1000));
  const idx = attemptIndex ?? 1;

  async function submit(payload: { answer: string | null; answerMethod: 'OPTION' | 'TYPED' | 'SCAN'; s3Key?: string }) {
    if (!activeId || !spId) return;
    setSubmitting(true);
    const thisIndex = idx;
    try {
      const res = await apiPost<AttemptResponse>(`/student-papers/${spId}/attempts`, {
        questionId: activeId,
        attemptIndex: thisIndex,
        answer: payload.answer,
        answerMethod: payload.answerMethod,
        secondsTaken: secondsTaken(),
        s3Key: payload.s3Key,
      });

      if ('pending' in res) {
        setPendingJob(res.jobId);
        return;
      }

      const localAttempt: Attempt = {
        id: `${activeId}-${thisIndex}`,
        studentPaperId: spId,
        questionId: activeId,
        attemptIndex: thisIndex,
        submittedAnswer: payload.answer,
        answerMethod: payload.answerMethod,
        isCorrect: res.finalized ? true : false,
        secondsTaken: secondsTaken(),
      };
      recordAttempt(localAttempt);

      if (res.finalized) {
        recordResult({
          studentPaperId: spId,
          questionId: activeId,
          finalBin: res.finalBin,
          earnedMarks: res.earnedMarks,
          attemptsUsed: res.attemptsUsed,
          overTime: res.overTime,
          scaffoldActive: res.scaffoldActive,
        });
      } else {
        // Wrong but ladder open — reveal the unlocked support tier and reset
        // the timer for the next attempt.
        setSupport(res.support ?? null);
        startRef.current = Date.now();
      }
    } catch {
      // Surface via a lightweight inline message; keep the student in place.
    } finally {
      setSubmitting(false);
    }
  }

  const grading = Boolean(pendingJobId) || poller.data?.state === 'active';
  // Inline support (live) takes precedence; the resolver query is the reload fallback.
  const activeSupport: SupportPayload | null = support ?? supportQuery.data?.support ?? null;
  const embed = youTubeEmbed(activeSupport?.content.videoRef);

  return (
    <div className="mx-auto max-w-2xl px-3 py-4">
      <button onClick={onClose} className="mb-3 text-sm text-slate-500 hover:text-slate-800">
        ← All questions
      </button>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <QuestionDisplay question={question} />

        <div className="my-4">
          <AttemptBar attemptIndex={result ? result.attemptsUsed : idx} />
        </div>

        {/* RESULT */}
        {result ? (
          <>
            <BinReveal
              bin={result.finalBin}
              earnedMarks={result.earnedMarks}
              maxMarks={question.maxMarks}
              overTime={result.overTime}
            />
            {result.finalBin === 'PINK' ? (
              <ScaffoldReveal onContinue={onClose} />
            ) : (
              <button
                onClick={onClose}
                className="mt-2 w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white hover:bg-slate-800"
              >
                Next question
              </button>
            )}
          </>
        ) : grading ? (
          /* GRADING */
          <GradingSpinner />
        ) : (
          /* ANSWERING (+ attempt-2 / attempt-3 support) */
          <>
            {gradeNote && (
              <div className="mb-4 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
                {gradeNote}
              </div>
            )}

            {idx >= 2 && (
              <MotivationBanner attemptIndex={idx} topicName={question.topicName} questionId={question.id} />
            )}

            {idx >= 2 && (
              <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">Hint</p>
                {activeSupport?.content.tipsText ? (
                  <p className="mt-1 text-sm text-amber-900">{activeSupport.content.tipsText}</p>
                ) : supportQuery.isLoading ? (
                  <p className="text-sm text-amber-800">Loading a hint…</p>
                ) : (
                  <p className="text-sm text-amber-800">Think about the key formula for this topic.</p>
                )}
              </div>
            )}

            {idx >= 3 && (
              <div className="mb-4 space-y-3">
                {embed &&
                  (showVideo ? (
                    <div className="aspect-video w-full overflow-hidden rounded-xl">
                      <iframe
                        src={embed}
                        title="Concept video"
                        className="h-full w-full"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                      />
                    </div>
                  ) : (
                    <button
                      onClick={() => setShowVideo(true)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      ▶ Watch concept video
                    </button>
                  ))}
                <div className="flex gap-2">
                  <button
                    onClick={() => setTheoryOpen(true)}
                    className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Read Theory
                  </button>
                </div>
              </div>
            )}

            {/* Input by question type */}
            {question.type === 'MCQ' ? (
              <MCQInput
                options={question.options ?? []}
                submitting={submitting}
                onSubmit={(selectedIdx) =>
                  submit({ answer: String(selectedIdx), answerMethod: 'OPTION' })
                }
              />
            ) : (
              <div>
                <div className="mb-2 flex gap-2 text-sm">
                  <button
                    onClick={() => setScanMode('typed')}
                    className={`rounded-full px-3 py-1 ${scanMode === 'typed' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}
                  >
                    Type
                  </button>
                  <button
                    onClick={() => setScanMode('scan')}
                    className={`rounded-full px-3 py-1 ${scanMode === 'scan' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}
                  >
                    Scan / Upload
                  </button>
                </div>
                {scanMode === 'typed' ? (
                  <TypedInput
                    submitting={submitting}
                    onSubmit={(answer) => submit({ answer, answerMethod: 'TYPED' })}
                  />
                ) : (
                  <ScanUpload
                    questionId={question.id}
                    studentPaperId={spId}
                    onUploaded={(s3Key) => submit({ answer: null, answerMethod: 'SCAN', s3Key })}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Theory note drawer (unlocked content during attempt 3). */}
      <HelplineDrawer open={theoryOpen} onClose={() => setTheoryOpen(false)} title="Theory note" locked={false}>
        <p className="text-sm leading-relaxed text-slate-700">
          {activeSupport?.content.theoryRef ?? 'Theory note coming soon for this sub-topic.'}
        </p>
      </HelplineDrawer>
    </div>
  );
}
