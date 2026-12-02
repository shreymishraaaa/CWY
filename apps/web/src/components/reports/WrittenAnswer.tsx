/**
 * A written question's tries, as the student wrote them: each typed reply or
 * uploaded scan, what the scan model read in it — word for word, never
 * corrected — and how sure it was, with the AI's marks and the verdict.
 *
 * One view for everyone who reads a sitting (`GET /reports/:spId/answers/:qid`):
 * the student in the exam, as each try is graded, and on their report; a
 * teacher on the same report, who may also give the marks of a flagged answer
 * or change marks the AI got wrong (`canMark`, decided by the server).
 */
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { writtenPassMark } from '@cwy/config/contracts';
import type {
  ResolveAnswerReviewResponse,
  WrittenAnswerDTO,
  WrittenAnswerTryDTO,
} from '@cwy/config/contracts';
import { apiErrorMessage, apiGet, apiPost } from '@/lib/api';
import { Button, Input } from '@/components/ds';
import { MathText } from '@/components/exam/MathText';
import { ScanConfidencePill } from '@/components/exam/ScanConfidence';

type Viewer = 'student' | 'teacher';

export function writtenAnswerKey(spId: string, questionId: string) {
  return ['written-answer', spId, questionId] as const;
}

function marksText(marks: number, maxMarks: number): string {
  return `${marks} of ${maxMarks}`;
}

/**
 * What the scan model read, exactly as it returned it. Plain text on purpose —
 * not MathText, which would typeset `$…$` and so show the student something
 * other than what was read.
 */
export function TranscriptBlock({ transcript }: { transcript: string | null }) {
  if (!transcript) {
    return <p className="text-sm text-ink-faint">Nothing could be read in this scan.</p>;
  }
  return (
    <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-card border border-line bg-paper p-3 font-sans text-sm leading-relaxed text-ink">
      {transcript}
    </pre>
  );
}

/**
 * Every page of a scanned answer, in order, each opening full size. Shared by
 * the report drawer and the teacher's review queue.
 */
export function ScanPages({ urls, label }: { urls: readonly string[]; label: string }) {
  if (urls.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {urls.map((url, i) => (
        <a
          key={url}
          href={url}
          target="_blank"
          rel="noreferrer"
          className="block"
          title="Open this page full size"
        >
          {urls.length > 1 && (
            <span className="mb-1 block text-xs font-semibold text-ink-soft">
              Page {i + 1} of {urls.length}
            </span>
          )}
          <img
            src={url}
            alt={urls.length > 1 ? `${label}, page ${i + 1}` : label}
            className="max-h-96 w-full rounded-card border border-line object-contain"
          />
        </a>
      ))}
    </div>
  );
}

/** One try's scan reading: its confidence and what was read. */
function ScanReading({ attempt }: { attempt: WrittenAnswerTryDTO }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold uppercase tracking-wide text-ink-faint">
          What the AI read
        </span>
        <ScanConfidencePill confidence={attempt.scanConfidence} />
      </div>
      <TranscriptBlock transcript={attempt.transcript} />
    </div>
  );
}

function verdictText(attempt: WrittenAnswerTryDTO, maxMarks: number, viewer: Viewer): string {
  if (attempt.reviewReason) {
    if (attempt.teacherMarks !== null) return 'Teacher’s marks saved — being applied';
    return viewer === 'student'
      ? 'Waiting for your teacher to give the marks'
      : 'Waiting for a teacher to give the marks';
  }
  if (attempt.isCorrect === null) return 'Being graded';
  if (attempt.teacherMarks !== null) return `Marks given by a teacher: ${attempt.teacherMarks}`;
  const verdict = attempt.isCorrect ? 'Right' : 'Not right yet';
  return attempt.aiMarks === null
    ? verdict
    : `${verdict} · AI’s marks: ${marksText(attempt.aiMarks, maxMarks)}`;
}

/**
 * The student's written tries in the exam, under the question they are on: the
 * marks the AI gave each graded try, and for a scan what was read and how sure
 * the reader was. The bucket, and the share of the marks a closed question
 * keeps, arrive with the ladder (`BinReveal`).
 */
export function ExamWrittenTries({
  spId,
  questionId,
  refreshKey,
}: {
  spId: string;
  questionId: string;
  /** Changes when a try is graded, so the newest marks and reading are fetched. */
  refreshKey: string;
}) {
  const { data } = useQuery({
    queryKey: [...writtenAnswerKey(spId, questionId), refreshKey],
    queryFn: () => apiGet<WrittenAnswerDTO>(`/reports/${spId}/answers/${questionId}`),
  });
  const shown = (data?.tries ?? []).filter(
    (attempt) =>
      attempt.answerMethod === 'TYPED' ||
      (attempt.answerMethod === 'SCAN' &&
        (attempt.transcript !== null ||
          attempt.scanConfidence !== null ||
          attempt.aiMarks !== null)),
  );
  if (!data || shown.length === 0) return null;
  const scanned = shown.some((attempt) => attempt.answerMethod === 'SCAN');
  const marked = shown.some((attempt) => attempt.aiMarks !== null);
  return (
    <section
      aria-label="How your answers were marked"
      className="flex flex-col gap-3 rounded-card border border-line bg-white p-3"
    >
      {shown.map((attempt) => (
        <div key={attempt.attemptId} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-ink-faint">
              Try {attempt.attemptIndex} · {attempt.answerMethod === 'SCAN' ? 'Scanned' : 'Typed'}
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                attempt.aiMarks !== null ? 'bg-lime-soft text-forest' : 'bg-paper-sunk text-ink'
              }`}
            >
              {verdictText(attempt, data.maxMarks, 'student')}
            </span>
          </div>
          {attempt.answerMethod === 'SCAN' && <ScanReading attempt={attempt} />}
        </div>
      ))}
      {marked && (
        <p className="text-xs text-ink-faint">
          The AI marks each answer out of {data.maxMarks}, and {writtenPassMark(data.maxMarks)} or
          more counts as right. A question you get right on your first try keeps all of its marks,
          on a second try half, on a third a quarter.
        </p>
      )}
      {scanned && (
        <p className="text-xs text-ink-faint">
          What the AI read is your writing word for word — mistakes are not corrected. If it misread
          something, your teacher can see your scan and change the marks.
        </p>
      )}
    </section>
  );
}

/** The written answer on the paper's report — the question drawer's section. */
export function WrittenAnswerPanel({
  spId,
  questionId,
  viewer,
}: {
  spId: string;
  questionId: string;
  viewer: Viewer;
}) {
  const { data, isLoading, isError } = useQuery({
    queryKey: writtenAnswerKey(spId, questionId),
    queryFn: () => apiGet<WrittenAnswerDTO>(`/reports/${spId}/answers/${questionId}`),
    // The scan links last fifteen minutes; a drawer reopened later fetches new ones.
    staleTime: 5 * 60_000,
    // A teacher's marks are applied by the worker: watch until they land.
    refetchInterval: (query) =>
      query.state.data?.tries.some((t) => t.reviewReason && t.teacherMarks !== null)
        ? 2_000
        : false,
  });

  if (isLoading) return <p className="text-sm text-ink-soft">Loading the answer…</p>;
  if (isError || !data) return <p className="text-sm text-danger">Could not load the answer.</p>;
  if (data.tries.length === 0) {
    return <p className="text-sm text-ink-soft">No answer was given to this question.</p>;
  }

  return (
    <section aria-label="Written answer" className="flex flex-col gap-3">
      <h3 className="text-sm font-bold text-forest">
        {viewer === 'student' ? 'Your answer' : 'Student’s answer'}
      </h3>

      {data.tries.map((attempt) => (
        <div
          key={attempt.attemptId}
          className="flex flex-col gap-2 rounded-card border border-line bg-white p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-ink-soft">
              Try {attempt.attemptIndex} ·{' '}
              {attempt.answerMethod === 'SCAN'
                ? 'Scanned'
                : attempt.answerMethod === 'TYPED'
                  ? 'Typed'
                  : attempt.answerMethod === 'SKIPPED'
                    ? 'Left unanswered'
                    : 'Answered'}
            </span>
            <span className="text-xs text-ink-soft">
              {verdictText(attempt, data.maxMarks, viewer)}
            </span>
          </div>

          {attempt.servedQuestionText && (
            <div className="text-xs text-ink-soft">
              <span className="font-semibold">Similar question shown: </span>
              <MathText>{attempt.servedQuestionText}</MathText>
            </div>
          )}

          {attempt.typedAnswer !== null && (
            <p className="whitespace-pre-wrap break-words text-sm text-ink">
              {attempt.typedAnswer}
            </p>
          )}

          <ScanPages
            urls={attempt.scanUrls ?? (attempt.scanUrl ? [attempt.scanUrl] : [])}
            label={`Scanned answer, try ${attempt.attemptIndex}`}
          />

          {attempt.answerMethod === 'SCAN' && <ScanReading attempt={attempt} />}
        </div>
      ))}

      <p className="text-sm text-ink">
        {data.result ? (
          <>
            <span className="font-semibold">
              Marks: {marksText(data.result.earnedMarks, data.maxMarks)}
            </span>{' '}
            <span className="text-ink-soft">
              {data.result.markedByTeacher ? '· given by a teacher' : '· from the AI’s grading'}
            </span>
          </>
        ) : data.pendingReviewId ? (
          <span className="text-ink-soft">Not marked yet — waiting for a teacher.</span>
        ) : (
          <span className="text-ink-soft">Not marked yet.</span>
        )}
      </p>

      {data.canMark && (data.pendingReviewId || data.result) && (
        <MarksForm spId={spId} answer={data} />
      )}
    </section>
  );
}

/**
 * A teacher's marks: for a flagged answer (`resolve`, applied by the worker
 * with the bucket that follows) or in place of the AI's (`marks`, at once).
 */
function MarksForm({ spId, answer }: { spId: string; answer: WrittenAnswerDTO }) {
  const qc = useQueryClient();
  const pending = answer.tries.find((t) => t.attemptId === answer.pendingReviewId) ?? null;
  const saved = pending?.teacherMarks ?? null;
  const [value, setValue] = useState(
    saved !== null ? String(saved) : answer.result ? String(answer.result.earnedMarks) : '',
  );
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async (marks: number): Promise<void> => {
      if (answer.pendingReviewId) {
        await apiPost<ResolveAnswerReviewResponse>(
          `/teacher/answer-reviews/${answer.pendingReviewId}/resolve`,
          { marks },
        );
      } else {
        await apiPost<{ earnedMarks: number }>(
          `/teacher/student-papers/${spId}/questions/${answer.questionId}/marks`,
          { marks },
        );
      }
    },
    onSuccess: () => setError(null),
    onError: (err) => setError(apiErrorMessage(err)),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: writtenAnswerKey(spId, answer.questionId) });
      void qc.invalidateQueries({ queryKey: ['report', spId, 'mastery-sheet'] });
      void qc.invalidateQueries({ queryKey: ['teacher', 'answer-reviews'] });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const marks = Number(value);
    if (value.trim() === '' || !Number.isFinite(marks) || marks < 0 || marks > answer.maxMarks) {
      setError(`Give a mark from 0 to ${answer.maxMarks}.`);
      return;
    }
    if (Math.round(marks * 2) !== marks * 2) {
      setError('Give the marks in whole or half marks.');
      return;
    }
    save.mutate(marks);
  }

  const locked = saved !== null || save.isPending;
  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-2 rounded-card border border-line bg-paper p-3"
    >
      <label htmlFor={`marks-${answer.questionId}`} className="text-sm font-semibold text-forest">
        {answer.pendingReviewId ? 'Give the marks' : 'Change the marks'}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={`marks-${answer.questionId}`}
          type="number"
          inputMode="decimal"
          min={0}
          max={answer.maxMarks}
          step={0.5}
          value={value}
          disabled={locked}
          onChange={(event) => setValue(event.target.value)}
          style={{ width: '6rem' }}
          controlSize="sm"
        />
        <span className="text-sm text-ink-soft">of {answer.maxMarks}</span>
        <Button type="submit" size="sm" disabled={locked}>
          {save.isPending ? 'Saving…' : 'Save marks'}
        </Button>
      </div>
      <p className="text-xs text-ink-faint">
        {answer.pendingReviewId
          ? `Your marks count exactly as given. ${writtenPassMark(answer.maxMarks)} or more (the pass mark) places it in the bucket a right answer at this try gets; below that is Pink.`
          : 'Your marks replace the AI’s for this question. The bucket and review card stay as they are.'}
      </p>
      {save.isSuccess && !answer.pendingReviewId && (
        <p role="status" className="text-xs text-forest">
          Saved.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
