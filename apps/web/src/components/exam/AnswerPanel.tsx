// (5) Orchestrator for the attempt ladder:
// IDLE → ANSWERING → GRADING → [HELP →] RESULT | ATTEMPT_2 | ATTEMPT_3
// The original ladder (SAME_QUESTION): wrong once → hint; twice → video and
// theory; three times → Pink, and the question opens its scaffold.
// The similar-question journey: every try is followed by its help, right or
// wrong — tips after try 1, theory and explanation after try 2, scaffolding
// after try 3 — and tries 2 and 3 show a similar question the server chose.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { answerReviewMessage, wordLimitFor, youTubeVideoId } from '@cwy/config/contracts';
import type { ExamTheoryDTO } from '@cwy/config/contracts';
import { apiGet, apiPost } from '@/lib/api';
import type { Attempt, BinColor, ExamRungDTO, Question, SupportPayload } from '@/types';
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
import { TryHelp } from '@/components/exam/TryHelp';
import { HelplineDrawer } from '@/components/exam/HelplineDrawer';
import { TheoryNoteView } from '@/components/theory/TheoryNoteView';
import { MathText } from '@/components/exam/MathText';
import { MotivationBanner } from '@/components/MotivationBanner';
import { WatchVideosButton } from '@/components/video/VideoLibrary';
import { ExamWrittenTries } from '@/components/reports/WrittenAnswer';

type AttemptResponse =
  | {
      finalized: true;
      isCorrect: boolean;
      finalBin: BinColor;
      earnedMarks: number;
      attemptsUsed: number;
      overTime: boolean;
      scaffoldActive: boolean;
      /** The closing try's help — the similar-question journey shows it on a right answer too. */
      support?: SupportPayload | null;
    }
  | {
      finalized: false;
      isCorrect: false;
      nextState: string;
      nextAttemptIndex: number;
      support?: SupportPayload | null;
    }
  | { pending: true; jobId: string };

const NO_ATTEMPTS: Attempt[] = [];

/**
 * The answer panel. An exam runs exactly two clocks: the paper's, in the
 * header, and this question's — the one that separates Green from Purple,
 * which starts when the ladder mounts.
 */
export function AnswerPanel({ onClose }: { onClose: () => void }) {
  const activeId = useExamStore((s) => s.activeQuestionId);
  // Keyed so each question starts with its own clock.
  return <AnswerLadder key={activeId ?? ''} onClose={onClose} />;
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

function AnswerLadder({ onClose }: { onClose: () => void }) {
  const spId = useExamStore((s) => s.spId);
  const questions = useExamStore((s) => s.questions);
  const activeId = useExamStore((s) => s.activeQuestionId);
  const result = useExamStore((s) => (activeId ? s.results[activeId] : undefined));
  const recordAttempt = useExamStore((s) => s.recordAttempt);
  const recordResult = useExamStore((s) => s.recordResult);
  const pendingJobId = useExamStore((s) => s.pendingJobId);
  const setPendingJob = useExamStore((s) => s.setPendingJob);
  const openLadderGrade = useExamStore((s) => s.openLadderGrade);
  const setOpenLadderGrade = useExamStore((s) => s.setOpenLadderGrade);
  const attemptsByQuestion = useExamStore((s) => s.attempts);
  const questionAttempts = activeId ? (attemptsByQuestion[activeId] ?? NO_ATTEMPTS) : NO_ATTEMPTS;
  const reviewAttempt = questionAttempts.find(
    (attempt) => attempt.reviewReason && attempt.isCorrect === null,
  );

  const question = useMemo<Question | undefined>(
    () => questions.find((q) => q.id === activeId),
    [questions, activeId],
  );

  const attemptIndex = useExamStore((s) => (activeId ? nextAttemptIndex(s, activeId) : null));
  const journey = useExamStore((s) => s.journey);
  const similarJourney = journey === 'SIMILAR_QUESTIONS';

  const [submitting, setSubmitting] = useState(false);
  const [scanMode, setScanMode] = useState<'typed' | 'scan'>('typed');
  const [theoryOpen, setTheoryOpen] = useState(false);
  // The video library is open — the only place a video plays, so the effort timer's.
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [typedDraft, setTypedDraft] = useState('');
  // The help the latest graded try opened, with the try it belongs to: a
  // result can arrive over SSE without passing through here, and help kept
  // from an earlier try must not be shown as the closing try's.
  const [support, setSupport] = useState<{
    attemptIndex: number;
    payload: SupportPayload | null;
  } | null>(null);
  // The similar-question journey's help step: shown after a wrong try graded
  // in this visit, before the next (similar) question. A reload skips it and
  // shows the same help above that question instead.
  const [helpStep, setHelpStep] = useState<{
    attemptIndex: number;
    support: SupportPayload | null;
  } | null>(null);
  // Transient note for AI grades that need manual review / failed.
  const [gradeNote, setGradeNote] = useState<string | null>(null);
  const startRef = useRef<number>(Date.now());
  const pendingAttemptRef = useRef<{
    answer: string | null;
    method: 'OPTION' | 'TYPED' | 'SCAN';
  } | null>(null);

  // Reset per-question UI state when the active question changes.
  useEffect(() => {
    startRef.current = Date.now();
    setScanMode('typed');
    setLibraryOpen(false);
    setSupport(null);
    setHelpStep(null);
    setGradeNote(null);
    setTypedDraft('');
  }, [activeId]);

  // Poll the AI grading job as a fallback to the socket result.
  const poller = useGradingPoller(pendingJobId);

  // When the real result arrives (socket or poll-complete), clear pending.
  useEffect(() => {
    if ((result || reviewAttempt) && pendingJobId) setPendingJob(null);
  }, [result, reviewAttempt, pendingJobId, setPendingJob]);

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
    const method =
      pendingAttemptRef.current?.method ??
      (question?.type === 'MCQ' ? 'OPTION' : scanMode === 'scan' ? 'SCAN' : 'TYPED');
    const submittedAnswer = pendingAttemptRef.current?.answer ?? null;

    if (r.finalized) {
      recordAttempt({
        id: `${activeId}-${r.attemptIndex}`,
        studentPaperId: spId,
        questionId: activeId,
        attemptIndex: r.attemptIndex,
        submittedAnswer,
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
      setSupport({ attemptIndex: r.attemptIndex, payload: r.support ?? null });
    } else if (r.manualReview) {
      recordAttempt({
        id: `${activeId}-${r.attemptIndex}`,
        studentPaperId: spId,
        questionId: activeId,
        attemptIndex: r.attemptIndex,
        submittedAnswer,
        answerMethod: method,
        isCorrect: null,
        secondsTaken: 0,
        reviewReason: r.reviewReason,
        scanConfidence: r.scanConfidence,
      });
    } else {
      // Wrong but ladder open — record the miss and reveal the unlocked support.
      recordAttempt({
        id: `${activeId}-${r.attemptIndex}`,
        studentPaperId: spId,
        questionId: activeId,
        attemptIndex: r.attemptIndex,
        submittedAnswer,
        answerMethod: method,
        isCorrect: false,
        secondsTaken: 0,
      });
      setSupport({ attemptIndex: r.attemptIndex, payload: r.support ?? null });
      if (similarJourney) setHelpStep({ attemptIndex: r.attemptIndex, support: r.support ?? null });
      startRef.current = Date.now();
    }
    pendingAttemptRef.current = null;
    setPendingJob(null);
  }, [
    poller.data,
    pendingJobId,
    activeId,
    spId,
    question,
    scanMode,
    similarJourney,
    recordAttempt,
    recordResult,
    setPendingJob,
  ]);

  // Same wrong-but-open outcome, arriving over SSE instead. This is the fast path
  // — it lands as soon as the worker publishes, rather than on the next poll tick
  // — so it clears `pendingJobId` and the poller stops on its own.
  useEffect(() => {
    if (!openLadderGrade || !activeId || !spId) return;
    if (openLadderGrade.questionId !== activeId) {
      // Graded while the student was on another question; the ladder state will be
      // re-read when they navigate back. Drop it rather than applying it here.
      setOpenLadderGrade(null);
      return;
    }

    recordAttempt({
      id: `${activeId}-${openLadderGrade.attemptIndex}`,
      studentPaperId: spId,
      questionId: activeId,
      attemptIndex: openLadderGrade.attemptIndex,
      submittedAnswer: pendingAttemptRef.current?.answer ?? null,
      answerMethod: pendingAttemptRef.current?.method ?? 'TYPED',
      isCorrect: false,
      secondsTaken: 0,
    });
    setSupport({ attemptIndex: openLadderGrade.attemptIndex, payload: openLadderGrade.support });
    if (similarJourney) {
      setHelpStep({
        attemptIndex: openLadderGrade.attemptIndex,
        support: openLadderGrade.support,
      });
    }
    startRef.current = Date.now();
    pendingAttemptRef.current = null;
    setOpenLadderGrade(null);
    setPendingJob(null);
  }, [
    openLadderGrade,
    activeId,
    spId,
    similarJourney,
    recordAttempt,
    setOpenLadderGrade,
    setPendingJob,
  ]);

  // Polling gave up without a terminal state. The attempt is persisted server-side,
  // so this is a delivery failure, not a lost answer — say that, and let them move on.
  useEffect(() => {
    if (!poller.timedOut || !pendingJobId) return;
    setGradeNote(
      'This is taking longer than usual. Your answer is saved and will be graded — ' +
        'you can carry on with the other questions.',
    );
    setPendingJob(null);
  }, [poller.timedOut, pendingJobId, setPendingJob]);

  // The try whose help is wanted now: the one before the try being answered,
  // or the closing one. Held live from its response, or — after a reload, or
  // when the result came over SSE — re-fetched from what the server says.
  const helpTry = result ? result.attemptsUsed : (attemptIndex ?? 1) - 1;
  const liveHelp = support?.attemptIndex === helpTry ? support : null;
  const supportQuery = useQuery({
    queryKey: ['support', spId, activeId, helpTry, Boolean(result)],
    enabled:
      Boolean(spId && activeId) &&
      !liveHelp &&
      (result
        ? // A closed question's help: the similar-question journey shows it
          // after a right first or second try too.
          similarJourney && result.attemptsUsed < 3
        : helpTry >= 1),
    queryFn: () =>
      apiGet<{ support: SupportPayload | null; attemptIndex?: number }>(
        `/student-papers/${spId}/support/${activeId}`,
      ),
  });

  // The question a try shows. Try 1 is the paper's; on the similar-question
  // journey tries 2 and 3 are the similar questions the server opened when the
  // try before was graded wrong — fetched, never chosen here.
  const shownIndex = result ? result.attemptsUsed : (attemptIndex ?? 1);
  const rungsQuery = useQuery({
    queryKey: ['exam-rungs', spId, activeId, shownIndex],
    enabled: similarJourney && Boolean(spId && activeId) && shownIndex >= 2,
    queryFn: () => apiGet<{ rungs: ExamRungDTO[] }>(`/student-papers/${spId}/rungs/${activeId}`),
  });
  const rung = rungsQuery.data?.rungs.find((r) => r.attemptIndex === shownIndex) ?? null;

  // The third-attempt video, searched for the mistake the second answer
  // showed. Asked for separately so the attempt response never waits on a
  // model; until it arrives (or if it never does) the sub-topic search stands.
  const videoHint = useQuery({
    queryKey: ['video-hint', spId, activeId],
    enabled:
      Boolean(spId && activeId) && (attemptIndex ?? 1) >= 3 && !result && question?.type === 'MCQ',
    staleTime: Infinity,
    retry: false,
    queryFn: () =>
      apiGet<{ video: { url: string; query: string; focus: string } | null }>(
        `/student-papers/${spId}/video-hint/${activeId}`,
      ),
  });

  useEffortTimer('hint', !result && (attemptIndex ?? 1) >= 2);
  useEffortTimer('video', libraryOpen && !result);
  useEffortTimer('theory', theoryOpen);

  if (!question || !activeId || !spId) return null;

  const secondsTaken = () => Math.max(1, Math.round((Date.now() - startRef.current) / 1000));
  const idx = attemptIndex ?? 1;
  // What this try shows: the paper's question, or the similar one opened for it.
  const shown: Question = similarJourney && shownIndex >= 2 && rung ? rung.question : question;
  const waitingForRung = similarJourney && shownIndex >= 2 && !rung && !result;
  // The request failed, or came back without the try: say so and offer a retry
  // (a GET, so from the click) rather than a spinner that never ends.
  const rungMissing =
    waitingForRung && !rungsQuery.isFetching && (rungsQuery.isError || rungsQuery.isSuccess);
  const askedAgain = shown.id === question.id;

  async function submit(payload: {
    answer: string | null;
    answerMethod: 'OPTION' | 'TYPED' | 'SCAN' | 'SKIPPED';
    /** A scan's pages, in order. */
    s3Keys?: string[];
  }) {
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
        s3Keys: payload.s3Keys,
      });

      if ('pending' in res) {
        pendingAttemptRef.current = {
          answer: payload.answer,
          method: payload.answerMethod as 'OPTION' | 'TYPED' | 'SCAN',
        };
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
        isCorrect: res.isCorrect,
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
        setSupport({ attemptIndex: thisIndex, payload: res.support ?? null });
      } else {
        // Wrong but ladder open — reveal the unlocked support tier and reset
        // the timer for the next attempt.
        setSupport({ attemptIndex: thisIndex, payload: res.support ?? null });
        if (similarJourney) setHelpStep({ attemptIndex: thisIndex, support: res.support ?? null });
        startRef.current = Date.now();
      }
    } catch (err) {
      setGradeNote(
        err instanceof Error ? err.message : 'Could not submit your answer. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  const grading = Boolean(pendingJobId) || poller.data?.state === 'active';
  const writtenHere = questionAttempts.some(
    (attempt) => attempt.answerMethod === 'SCAN' || attempt.answerMethod === 'TYPED',
  );
  const readingsKey = `${questionAttempts
    .map((a) => `${a.attemptIndex}:${String(a.isCorrect)}:${a.reviewReason ?? ''}`)
    .join(',')}|${result?.finalBin ?? ''}`;
  // Live help takes precedence; the resolver is the fallback, and only for the
  // same try (it answers with the latest graded one, which a skip is not).
  const resolved =
    supportQuery.data?.attemptIndex === helpTry ? (supportQuery.data?.support ?? null) : null;
  const activeSupport: SupportPayload | null = liveHelp ? liveHelp.payload : resolved;
  const hint =
    activeSupport?.content.tipsText?.trim() ||
    activeSupport?.content.strongHintText?.trim() ||
    null;
  const videoRef = activeSupport?.content.videoRef ?? null;
  // The question's own videos: the ones found when its paper was uploaded,
  // and a single video its teacher chose. Both play in the library, which
  // stops before YouTube's end screen; a plain embed here did not.
  const questionVideos = activeSupport?.content.videos ?? [];
  const pinnedVideoId = youTubeVideoId(videoRef);
  const ownVideoCount =
    questionVideos.length +
    (pinnedVideoId && !questionVideos.some((video) => video.id === pinnedVideoId) ? 1 : 0);
  const mistakeVideo = videoHint.data?.video ?? null;
  // Only a limit the paper actually set. A bank question with none must not
  // suddenly tell a student "40 words" because that is the editor's default.
  const wordLimit = question.wordLimit ? wordLimitFor(question) : null;
  // A written answer is carried to the next try only when that try asks the
  // same question again; a similar question starts from an empty box.
  const previousTypedAnswer = askedAgain
    ? [...questionAttempts]
        .reverse()
        .find((attempt) => attempt.answerMethod === 'TYPED' && attempt.submittedAnswer)
        ?.submittedAnswer
    : undefined;
  // The help a closed question shows beside its bucket (similar-question journey).
  // Try 3's help is the scaffold, which has its own panel.
  const resultHelp = similarJourney && result && result.attemptsUsed < 3 ? activeSupport : null;
  const submitAnyway = question.type !== 'MCQ' && idx >= 2;

  return (
    <div className="mx-auto max-w-2xl px-3 py-4">
      <button
        disabled={grading}
        onClick={onClose}
        className="mb-3 text-sm text-slate-500 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
      >
        {grading ? 'Grading this answer…' : '← All questions'}
      </button>

      <div className="rounded-2xl border border-slate-200 bg-card p-4 shadow-sm">
        {similarJourney && shownIndex >= 2 && rung?.similar && !helpStep && (
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Question {shownIndex} of 3 · similar to the one you just tried
          </p>
        )}
        {helpStep ? null : rungMissing ? (
          <div
            className="rounded-xl border border-line bg-paper p-3 text-sm text-slate-600"
            role="alert"
          >
            We couldn’t load your next question.{' '}
            <button
              type="button"
              onClick={() => void rungsQuery.refetch()}
              className="font-semibold text-forest underline"
            >
              Try again
            </button>
          </div>
        ) : waitingForRung ? (
          <p className="animate-pulse rounded-xl bg-slate-100 p-3 text-sm text-slate-500">
            Loading your next question…
          </p>
        ) : (
          <QuestionDisplay question={shown} />
        )}

        <div className="my-4">
          <AttemptBar
            attemptIndex={helpStep ? helpStep.attemptIndex : result ? result.attemptsUsed : idx}
            scaffold={Boolean(result?.scaffoldActive)}
            helping={Boolean(helpStep)}
            journey={journey}
          />
        </div>

        {/* The AI's marks for each written try, and what it read in a scan
            with how sure it was — fetched again each time a try is graded or
            flagged. */}
        {writtenHere && !grading && (
          <div className="mb-4">
            <ExamWrittenTries spId={spId} questionId={activeId} refreshKey={readingsKey} />
          </div>
        )}

        {/* RESULT */}
        {result ? (
          <>
            <BinReveal
              bin={result.finalBin}
              earnedMarks={result.earnedMarks}
              maxMarks={question.maxMarks}
              overTime={result.overTime}
            />
            {resultHelp && (
              <div className="mb-3">
                <TryHelp support={resultHelp} />
              </div>
            )}
            {/* The server's own verdict that this ladder opened its scaffold —
                Pink, or any third try on the similar-question journey. */}
            {result.scaffoldActive ? (
              <ScaffoldReveal
                spId={spId}
                questionId={activeId}
                solved={result.finalBin !== 'PINK'}
                onContinue={onClose}
              />
            ) : (
              <button
                onClick={onClose}
                className="mt-2 w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white hover:bg-slate-800"
              >
                Next question
              </button>
            )}
          </>
        ) : reviewAttempt ? (
          <div className="rounded-xl border border-line bg-paper p-4" role="status">
            <h2 className="font-semibold text-forest">Flagged for your teacher</h2>
            <p className="mt-2 text-sm text-ink-soft">
              {answerReviewMessage(reviewAttempt.reviewReason!)}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-4 rounded-full bg-forest px-4 py-2 text-sm font-semibold text-white"
            >
              Continue to other questions
            </button>
          </div>
        ) : grading ? (
          /* GRADING */
          <GradingSpinner />
        ) : helpStep ? (
          /* HELP — after a wrong try on the similar-question journey */
          <div className="flex flex-col gap-3">
            <p className="text-sm font-semibold text-ink">
              Not quite. {helpStep.attemptIndex === 1 ? 'Here is a tip' : 'Here is how it works'}{' '}
              before your next question.
            </p>
            {helpStep.support && <TryHelp support={helpStep.support} />}
            <button
              type="button"
              disabled={!rung && !rungMissing}
              onClick={() => {
                if (!rung) {
                  void rungsQuery.refetch();
                  return;
                }
                setHelpStep(null);
                startRef.current = Date.now();
              }}
              className="w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white hover:bg-slate-800 disabled:cursor-wait disabled:opacity-60"
            >
              {!rung
                ? rungMissing
                  ? 'Couldn’t load your next question — try again'
                  : 'Getting your next question…'
                : rung.similar
                  ? 'Try a similar question'
                  : 'Try again'}
            </button>
          </div>
        ) : (
          /* ANSWERING (+ attempt-2 / attempt-3 support) */
          <>
            {gradeNote && (
              <div className="mb-4 rounded-xl border border-info/40 bg-info-bg p-3 text-sm text-info">
                {gradeNote}
              </div>
            )}

            {idx >= 2 && (
              <MotivationBanner
                attemptIndex={idx}
                topicName={question.topicName}
                questionId={question.id}
              />
            )}

            {similarJourney && idx >= 2 && activeSupport && (
              <div className="mb-4">
                <TryHelp support={activeSupport} title="From your last try" />
              </div>
            )}

            {/* One hint, opened by the first wrong try and kept for the rest
                of the question. A question written with two shows its first,
                or its second when that is all it has. */}
            {!similarJourney && idx >= 2 && (
              <div className="mb-4 rounded-xl border border-bin-orange-border bg-bin-orange-bg p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-bin-orange-text">
                  Hint
                </p>
                {hint ? (
                  <p className="mt-1 text-sm text-bin-orange-text">
                    <MathText>{hint}</MathText>
                  </p>
                ) : supportQuery.isLoading ? (
                  <p className="text-sm text-bin-orange-text">Loading a hint…</p>
                ) : (
                  <p className="text-sm text-bin-orange-text">
                    Think about the key formula for this topic.
                  </p>
                )}
              </div>
            )}

            {idx >= 3 && (
              <div className="mb-4 space-y-3">
                {ownVideoCount > 0 && (
                  <WatchVideosButton
                    source={{ videoRef: pinnedVideoId ? videoRef : null, videos: questionVideos }}
                    title="Videos for this question"
                    onOpenChange={setLibraryOpen}
                    className="block w-full rounded-xl border border-slate-200 bg-card px-4 py-3 text-center text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    ▶ Watch videos for this question
                    {ownVideoCount > 1 ? ` · ${ownVideoCount}` : ''}
                  </WatchVideosButton>
                )}
                {/* Videos on the student's own mistake, once the search for
                    it is back. Alongside the question's own videos, never
                    instead of them. */}
                {mistakeVideo && (
                  <div>
                    <WatchVideosButton
                      source={{ query: mistakeVideo.query }}
                      title={mistakeVideo.focus || 'Videos on your mistake'}
                      onOpenChange={setLibraryOpen}
                      className="block w-full rounded-xl border border-slate-200 bg-card px-4 py-3 text-center text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      ▶ Watch videos on your mistake
                    </WatchVideosButton>
                    {mistakeVideo.focus && (
                      <p className="mt-1.5 text-xs text-slate-600">
                        Watch for: {mistakeVideo.focus}
                      </p>
                    )}
                  </div>
                )}
                {/* A question with no videos of its own — published before
                    they were found, or none were — keeps the sub-topic
                    search publish wrote, which the library runs and plays
                    here. Without it the lifeline silently vanished. */}
                {ownVideoCount === 0 && !mistakeVideo && videoRef && (
                  <WatchVideosButton
                    source={{ videoRef }}
                    title="Videos on this sub-topic"
                    onOpenChange={setLibraryOpen}
                    className="block w-full rounded-xl border border-slate-200 bg-card px-4 py-3 text-center text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    ▶ Watch videos on this sub-topic
                  </WatchVideosButton>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={() => setTheoryOpen(true)}
                    className="flex-1 rounded-xl border border-slate-200 bg-card px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Read Theory
                  </button>
                </div>
              </div>
            )}

            {/* Input by question type */}
            {waitingForRung ? null : shown.type === 'MCQ' ? (
              <MCQInput
                key={`${shown.id}-${idx}`}
                options={shown.options ?? []}
                images={shown.images}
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
                {wordLimit !== null && (
                  <p className="mb-2 text-xs text-slate-500">Answer in about {wordLimit} words.</p>
                )}
                {scanMode === 'typed' ? (
                  <TypedInput
                    key={`${shown.id}-${idx}`}
                    submitting={submitting}
                    initialValue={previousTypedAnswer ?? ''}
                    onValueChange={setTypedDraft}
                    onSubmit={(answer) => submit({ answer, answerMethod: 'TYPED' })}
                  />
                ) : (
                  <ScanUpload
                    questionId={question.id}
                    studentPaperId={spId}
                    onUploaded={(s3Keys) => submit({ answer: null, answerMethod: 'SCAN', s3Keys })}
                  />
                )}
              </div>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={() =>
                submit({
                  answer:
                    submitAnyway && scanMode === 'typed'
                      ? typedDraft.trim() || previousTypedAnswer || null
                      : null,
                  answerMethod: 'SKIPPED',
                })
              }
              className="mt-3 w-full rounded-xl border border-bin-pink-border bg-bin-pink-bg px-4 py-2.5 text-sm font-semibold text-bin-pink-text transition hover:bg-bin-pink-fill hover:text-bin-pink-deep disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitAnyway ? 'Submit anyway' : 'Mark as unanswered'}
            </button>
            <p className="mt-1 text-center text-xs text-slate-500">
              {submitAnyway
                ? 'Keep your current response as final and close this question in Pink.'
                : 'This closes the question and places it in Pink.'}
            </p>
          </>
        )}
      </div>

      {/* Theory note drawer (unlocked content during attempt 3). */}
      <HelplineDrawer
        open={theoryOpen}
        onClose={() => setTheoryOpen(false)}
        title="Theory note"
        locked={false}
      >
        <TheoryDrawerBody
          spId={spId}
          questionId={activeId}
          open={theoryOpen}
          fallback={activeSupport?.content.theoryRef ?? null}
        />
      </HelplineDrawer>
    </div>
  );
}

interface QuestionTheory {
  title: string;
  explanation: string;
  keyPoints: string[];
}

/**
 * The theory drawer: a note on the idea THIS question tests, then the
 * uploaded note for its sub-topic (or its topic), or the one-line reference
 * when CWY has not written one yet.
 *
 * Both are fetched when the drawer opens rather than with the question: the
 * server releases them only once the ladder has unlocked the theory rung, so
 * asking earlier would only be refused. The question's note is written by a
 * model and can be slow or absent; the stored note never waits on it.
 */
function TheoryDrawerBody({
  spId,
  questionId,
  open,
  fallback,
}: {
  spId: string | null;
  questionId: string | null;
  open: boolean;
  fallback: string | null;
}) {
  const theory = useQuery({
    queryKey: ['exam-theory', spId, questionId],
    enabled: open && Boolean(spId && questionId),
    staleTime: Infinity,
    queryFn: () =>
      apiGet<{ theory: ExamTheoryDTO | null }>(`/student-papers/${spId}/theory/${questionId}`),
  });
  const forQuestion = useQuery({
    queryKey: ['exam-theory-hint', spId, questionId],
    enabled: open && Boolean(spId && questionId),
    staleTime: Infinity,
    retry: false,
    queryFn: () =>
      apiGet<{ theory: QuestionTheory | null }>(
        `/student-papers/${spId}/theory-hint/${questionId}`,
      ),
  });

  const questionNote = forQuestion.data?.theory ?? null;
  const note = theory.data?.theory;
  return (
    <div className="flex flex-col gap-4">
      {forQuestion.isLoading ? (
        <p className="animate-pulse rounded-xl bg-slate-100 p-3 text-xs text-slate-500">
          Writing a note on this question…
        </p>
      ) : (
        questionNote && (
          <section className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-fs-10 font-bold uppercase tracking-[0.08em] text-slate-500">
              For this question
            </p>
            <h4 className="mt-1 text-sm font-semibold text-ink">
              <MathText>{questionNote.title}</MathText>
            </h4>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
              <MathText>{questionNote.explanation}</MathText>
            </p>
            {questionNote.keyPoints.length > 0 && (
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-slate-700">
                {questionNote.keyPoints.map((point, i) => (
                  <li key={i}>
                    <MathText>{point}</MathText>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      )}

      {theory.isLoading ? (
        <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
      ) : note ? (
        <TheoryNoteView
          note={note.content}
          scopeNote={note.scope === 'CHAPTER' ? `From the topic ${note.nodeName}.` : undefined}
        />
      ) : (
        <p className="text-sm leading-relaxed text-slate-700">
          {fallback ?? 'Theory note coming soon for this sub-topic.'}
        </p>
      )}
    </div>
  );
}
