// (2) Exam page wrapper: loads session + paper, sets up the SSE stream, the 1s timer,
// the 30s effort heartbeat, and the paper's clock — a timed paper is submitted
// when its time is up.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Navigate, useParams, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import type {
  Attempt,
  AttemptJourney,
  Paper,
  PaperClockDTO,
  Question,
  QuestionResult,
} from '@/types';
import { attemptedCount, useExamStore } from '@/store/examStore';
import { useExamEvents } from '@/hooks/useExamEvents';
import { useEffortSync } from '@/hooks/useEffortSync';
import { useExamIntegrity } from '@/hooks/useExamIntegrity';
import { ExamHeader } from '@/components/exam/ExamHeader';
import { QuestionPicker } from '@/components/exam/QuestionPicker';
import { AnswerPanel } from '@/components/exam/AnswerPanel';
import { ExamSubmitFlow } from '@/components/exam/ExamSubmitFlow';

interface SessionResponse {
  session: { id: string; paperId: string; status: string; journey: AttemptJourney };
  attempts: Attempt[];
  results: QuestionResult[];
  /** A timed paper's clock, counted by the server. Null when the clock is advisory. */
  clock: PaperClockDTO | null;
}
interface PaperResponse {
  paper: Paper;
  questions: Question[];
}

export function ExamPage() {
  const { spId = null } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const initSession = useExamStore((s) => s.initSession);
  const hydrateServerState = useExamStore((s) => s.hydrateServerState);
  const tick = useExamStore((s) => s.tick);
  const setActiveQuestion = useExamStore((s) => s.setActiveQuestion);

  const paper = useExamStore((s) => s.paper);
  const questions = useExamStore((s) => s.questions);
  const results = useExamStore((s) => s.results);
  const activeQuestionId = useExamStore((s) => s.activeQuestionId);
  const elapsedSeconds = useExamStore((s) => s.elapsedSeconds);
  const attempted = useExamStore(attemptedCount);

  // Live updates + heartbeats.
  useExamEvents(spId);
  useEffortSync(spId);
  // Server-authoritative question timing + soft proctoring signals.
  useExamIntegrity(spId, activeQuestionId);

  // Load session, then the paper it points at.
  const sessionQuery = useQuery({
    queryKey: ['session', spId],
    enabled: Boolean(spId),
    queryFn: () => apiGet<SessionResponse>(`/student-papers/${spId}`),
  });

  const paperId = sessionQuery.data?.session.paperId ?? null;
  const paperQuery = useQuery({
    queryKey: ['paper', paperId],
    enabled: Boolean(paperId),
    queryFn: () => apiGet<PaperResponse>(`/papers/${paperId}`),
  });

  // Initialize and hydrate in one ordered step. Hydrating as soon as the session
  // arrived could race the later paper initialization, which reset the freshly
  // loaded attempts and made a resumed exam appear untouched.
  useEffect(() => {
    if (spId && paperQuery.data && sessionQuery.data) {
      initSession({
        spId,
        journey: sessionQuery.data.session.journey,
        paper: paperQuery.data.paper,
        questions: paperQuery.data.questions,
      });
      hydrateServerState(sessionQuery.data.attempts, sessionQuery.data.results);
    }
  }, [spId, paperQuery.data, sessionQuery.data, initSession, hydrateServerState]);

  // A timed paper ends at a moment the server counted: the time left it
  // reported, from when that answer arrived. Never the screen's own count from
  // zero, which a reload, a second tab or a night away would start again.
  const clock = sessionQuery.data?.clock ?? null;
  const sessionReadAt = sessionQuery.dataUpdatedAt;
  const endsAt = clock ? sessionReadAt + clock.secondsLeft * 1000 : null;
  const [now, setNow] = useState(() => Date.now());

  // 1-second timer: the advisory count, and the timed paper's countdown.
  useEffect(() => {
    if (!paper) return;
    const id = window.setInterval(() => {
      tick();
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [paper, tick]);

  // Time is up: the paper is submitted as it stands, once, and the student goes
  // to the report. The server would refuse a later answer anyway, and submits a
  // sitting nobody is watching a minute after its time.
  const [timeUp, setTimeUp] = useState(false);
  const timeUpFired = useRef(false);
  const submitOnTimeUp = useCallback(() => {
    if (!spId || timeUpFired.current) return;
    timeUpFired.current = true;
    setTimeUp(true);
    void apiPost(`/student-papers/${spId}/submit`)
      .catch(() => undefined)
      .finally(() => {
        void queryClient.invalidateQueries({ queryKey: ['papers'] });
        void queryClient.invalidateQueries({ queryKey: ['session'] });
        navigate(`/reports/${spId}`, { replace: true });
      });
  }, [spId, navigate, queryClient]);

  const sittingOpen = sessionQuery.data?.session.status === 'in_progress';
  useEffect(() => {
    if (endsAt === null || !sittingOpen) return;
    // A timer, not a write from the effect: StrictMode's second run clears the
    // first, and the ref above lets it fire once.
    const id = window.setTimeout(submitOnTimeUp, Math.max(0, endsAt - Date.now()));
    return () => window.clearTimeout(id);
  }, [endsAt, sittingOpen, submitOnTimeUp]);

  const resultsArray = useMemo<QuestionResult[]>(() => Object.values(results), [results]);
  const submittedCount = resultsArray.length;

  // Submitted already — by the student elsewhere, or by the paper's clock while
  // they were away. The report is all there is to see.
  if (spId && sessionQuery.data && sessionQuery.data.session.status !== 'in_progress') {
    return <Navigate to={`/reports/${spId}`} replace />;
  }
  if (sessionQuery.isLoading || paperQuery.isLoading) {
    return <CenterMessage>Loading your exam…</CenterMessage>;
  }
  if (sessionQuery.isError || paperQuery.isError || !paper) {
    return <CenterMessage>Couldn't load this exam session. Please reopen the link.</CenterMessage>;
  }

  return (
    <div className="flex min-h-full flex-col">
      <ExamHeader
        total={questions.length}
        attempted={attempted}
        submitted={submittedCount}
        elapsedSeconds={
          endsAt === null
            ? elapsedSeconds
            : clock!.totalSeconds - Math.max(0, Math.ceil((endsAt - now) / 1000))
        }
        totalSeconds={clock?.totalSeconds ?? paper.totalSeconds}
        timed={endsAt !== null}
      />

      <main className="flex-1">
        {activeQuestionId ? (
          <AnswerPanel onClose={() => setActiveQuestion('')} />
        ) : (
          <QuestionPicker
            questions={questions}
            results={resultsArray}
            onPick={(id) => setActiveQuestion(id)}
          />
        )}
      </main>

      {!activeQuestionId && <ExamSubmitFlow />}

      {timeUp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6"
          role="alertdialog"
          aria-modal="true"
          aria-label="Time is up"
        >
          <div className="w-full max-w-sm rounded-2xl bg-card p-5 text-center shadow-pop">
            <h2 className="text-lg font-bold text-ink">Time’s up</h2>
            <p className="mt-2 text-sm text-slate-600">
              Your paper is being submitted as it stands. Your report opens next.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function CenterMessage({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-[60vh] items-center justify-center px-6 text-center text-slate-500">
      {children}
    </div>
  );
}
