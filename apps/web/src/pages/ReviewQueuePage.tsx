// Teacher moderation: give marks to flagged answers and resolve reported
// question issues. Answer keys stay within the role-gated question review.
import { useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { Button, Card, Input } from '@/components/ds';
import { MathText } from '@/components/exam/MathText';
import { ScanConfidencePill } from '@/components/exam/ScanConfidence';
import { ScanPages, TranscriptBlock } from '@/components/reports/WrittenAnswer';
import {
  writtenPassMark,
  type AnswerReviewDTO,
  type ResolveAnswerReviewResponse,
} from '@cwy/config/contracts';

interface ReportQuestion {
  id: string;
  type: string;
  prompt: string;
  options: string[] | null;
  correctOptionIdx: number | null;
  correctAnswer: string | null;
  subtopic: { name: string; topic: { name: string } };
}
interface Report {
  id: string;
  questionId: string;
  reason: string;
  note: string | null;
  board: string;
  grade: string;
  createdAt: string;
  question: ReportQuestion | null;
}

const REASON_LABEL: Record<string, string> = {
  wrong_answer: 'Wrong answer',
  typo: 'Typo / formatting',
  unclear: 'Unclear',
  off_syllabus: 'Off-syllabus',
  other: 'Other',
};

export function ReviewQueuePage() {
  const qc = useQueryClient();
  const reports = useQuery({
    queryKey: ['admin', 'reports', 'OPEN'],
    queryFn: () => apiGet<Report[]>('/admin/reports?status=OPEN'),
  });
  const answers = useQuery({
    queryKey: ['teacher', 'answer-reviews'],
    queryFn: () => apiGet<AnswerReviewDTO[]>('/teacher/answer-reviews'),
    refetchInterval: (query) =>
      query.state.data?.some((answer) => answer.teacherBin) ? 2_000 : 30_000,
  });

  const fixKey = useMutation({
    mutationFn: (v: { questionId: string; correctOptionIdx: number }) =>
      apiPatch(`/admin/questions/${v.questionId}`, { correctOptionIdx: v.correctOptionIdx }),
  });
  const resolve = useMutation({
    mutationFn: (v: { id: string; status: 'RESOLVED' | 'DISMISSED' }) =>
      apiPatch(`/admin/reports/${v.id}`, { status: v.status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'reports', 'OPEN'] }),
  });

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold text-forest">Review queue</h1>
        <p className="mt-1 text-ink-soft">
          Answers awaiting your review and questions reported by students.
        </p>
      </div>

      <section className="flex flex-col gap-3" aria-label="Answers awaiting review">
        <h2 className="text-lg font-semibold text-forest">Answers awaiting review</h2>
        {answers.isLoading && <p className="text-ink-soft">Loading answers…</p>}
        {answers.isError && <p className="text-danger">Could not load answers awaiting review.</p>}
        {answers.data?.length === 0 && <p className="text-ink-soft">No answers flagged for you.</p>}
        {answers.data?.map((answer) => (
          <AnswerReviewCard key={answer.id} answer={answer} />
        ))}
      </section>

      <h2 className="text-lg font-semibold text-forest">Reported questions</h2>

      {reports.isLoading && <p className="text-ink-soft">Loading reports…</p>}
      {reports.data && reports.data.length === 0 && (
        <Card>
          <p className="p-1 text-ink">Nothing in the queue 🎉 All clear.</p>
        </Card>
      )}

      <div className="flex flex-col gap-3">
        {reports.data?.map((r) => (
          <ReportCard key={r.id} report={r} fixKey={fixKey} resolve={resolve} />
        ))}
      </div>
    </div>
  );
}

function AnswerReviewCard({ answer }: { answer: AnswerReviewDTO }) {
  const qc = useQueryClient();
  const [scanUrls, setScanUrls] = useState<string[] | null>(null);
  const [value, setValue] = useState(
    answer.teacherMarks !== null ? String(answer.teacherMarks) : '',
  );
  const [invalid, setInvalid] = useState<string | null>(null);
  const saved = answer.teacherMarks;
  const applying = answer.resolutionState === 'waiting' || answer.resolutionState === 'active';
  const resolve = useMutation({
    mutationFn: (marks: number) =>
      apiPost<ResolveAnswerReviewResponse>(`/teacher/answer-reviews/${answer.id}/resolve`, {
        marks,
      }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['teacher', 'answer-reviews'] }),
  });
  const scan = useMutation({
    mutationFn: () =>
      apiGet<{ url: string; urls?: string[] }>(`/teacher/answer-reviews/${answer.id}/scan`),
    onSuccess: ({ url, urls }) => setScanUrls(urls?.length ? urls : [url]),
  });

  function save(event: FormEvent) {
    event.preventDefault();
    const marks = saved ?? Number(value);
    if (value.trim() === '' || !Number.isFinite(marks) || marks < 0 || marks > answer.maxMarks) {
      setInvalid(`Give a mark from 0 to ${answer.maxMarks}.`);
      return;
    }
    if (Math.round(marks * 2) !== marks * 2) {
      setInvalid('Give the marks in whole or half marks.');
      return;
    }
    setInvalid(null);
    resolve.mutate(marks);
  }

  return (
    <Card>
      <div className="flex flex-col gap-3">
        <div>
          <h3 className="font-semibold text-forest">
            {answer.studentName} · Q{answer.questionNumber}
          </h3>
          <p className="text-sm text-ink-soft">
            {answer.paperTitle} · Attempt {answer.attemptIndex} · out of {answer.maxMarks} marks
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
          <span>
            {answer.reviewReason === 'low_scan_confidence'
              ? 'The AI could not read this scan confidently.'
              : answer.reviewReason === 'marks_inconsistent'
                ? 'The AI’s verdict and its marks disagreed.'
                : 'The AI asked for a teacher to mark this.'}{' '}
            It has no marks or bucket until you give them.
          </span>
          {answer.hasScan && <ScanConfidencePill confidence={answer.scanConfidence} />}
        </div>
        <MathText>{answer.questionText}</MathText>
        {answer.submittedAnswer && (
          <p className="whitespace-pre-wrap text-sm">{answer.submittedAnswer}</p>
        )}
        {answer.hasScan && (
          <div className="flex flex-col gap-1">
            <span className="text-xs font-bold uppercase tracking-wide text-ink-faint">
              What the AI read
            </span>
            <TranscriptBlock transcript={answer.transcript} />
          </div>
        )}
        {answer.hasScan && !scanUrls && (
          <Button variant="ghost" disabled={scan.isPending} onClick={() => scan.mutate()}>
            {scan.isPending
              ? 'Loading scan…'
              : answer.scanPages > 1
                ? `View original scan · ${answer.scanPages} pages`
                : 'View original scan'}
          </Button>
        )}
        {scan.isError && (
          <p className="text-sm text-danger">Could not open this scan. Please try again.</p>
        )}
        {scanUrls && <ScanPages urls={scanUrls} label={`Answer scan from ${answer.studentName}`} />}
        <form onSubmit={save} className="flex flex-col gap-2">
          <label htmlFor={`marks-${answer.id}`} className="text-sm font-semibold">
            Give the marks
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={`marks-${answer.id}`}
              type="number"
              inputMode="decimal"
              min={0}
              max={answer.maxMarks}
              step={0.5}
              value={value}
              disabled={saved !== null || resolve.isPending}
              onChange={(event) => setValue(event.target.value)}
              style={{ width: '6rem' }}
              controlSize="sm"
            />
            <span className="text-sm text-ink-soft">of {answer.maxMarks}</span>
            {!applying && (
              <Button type="submit" size="sm" disabled={resolve.isPending}>
                {resolve.isPending
                  ? 'Saving…'
                  : saved !== null
                    ? 'Retry saving marks'
                    : 'Save marks'}
              </Button>
            )}
          </div>
          <p className="text-sm text-ink-soft">
            Your marks count exactly as given. Saving closes this review:{' '}
            {writtenPassMark(answer.maxMarks)} or more (the pass mark) places the answer in the
            bucket a right answer at this attempt gets, and below that in Pink, with its review
            card.
          </p>
        </form>
        {applying && (
          <p role="status" className="text-sm text-ink-soft">
            Applying {saved} of {answer.maxMarks}… You can leave this page while it finishes.
          </p>
        )}
        {invalid && (
          <p role="alert" className="text-sm text-danger">
            {invalid}
          </p>
        )}
        {(resolve.isError || answer.resolutionState === 'failed') && (
          <p role="alert" className="text-sm text-danger">
            {resolve.error?.message ?? 'The marks could not be applied. Retry saving them.'}
          </p>
        )}
      </div>
    </Card>
  );
}

function ReportCard({
  report,
  fixKey,
  resolve,
}: {
  report: Report;
  fixKey: ReturnType<
    typeof useMutation<unknown, Error, { questionId: string; correctOptionIdx: number }>
  >;
  resolve: ReturnType<
    typeof useMutation<unknown, Error, { id: string; status: 'RESOLVED' | 'DISMISSED' }>
  >;
}) {
  const q = report.question;
  const [savedIdx, setSavedIdx] = useState<number | null>(null);

  return (
    <Card>
      <div className="flex flex-col gap-3 p-1">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-700">
            ⚑ {REASON_LABEL[report.reason] ?? report.reason}
          </span>
          <span className="text-ink-faint" data-numeric="">
            {report.board} · {report.grade}
          </span>
          {q && (
            <span className="text-ink-faint">
              {q.subtopic.topic.name} › {q.subtopic.name}
            </span>
          )}
        </div>

        {report.note && <p className="text-sm italic text-ink-soft">“{report.note}”</p>}

        {q ? (
          <>
            <div className="text-ink">
              <MathText>{q.prompt}</MathText>
            </div>

            {q.type === 'MCQ' && q.options && (
              <div className="flex flex-col gap-1.5">
                {q.options.map((opt, i) => {
                  const isCurrent = (savedIdx ?? q.correctOptionIdx) === i;
                  return (
                    <div key={i} className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={fixKey.isPending}
                        onClick={() =>
                          fixKey.mutate(
                            { questionId: q.id, correctOptionIdx: i },
                            { onSuccess: () => setSavedIdx(i) },
                          )
                        }
                        className="rounded border px-2 py-1 text-left text-sm"
                        style={{
                          borderColor: isCurrent ? 'var(--brand-forest)' : 'var(--surface-sunk)',
                          background: isCurrent ? 'var(--green-bg)' : '#fff',
                        }}
                      >
                        <span className="font-semibold" data-numeric="">
                          {String.fromCharCode(65 + i)}.
                        </span>{' '}
                        <MathText>{opt}</MathText>
                      </button>
                      {isCurrent && (
                        <span className="text-xs font-semibold text-forest">✓ correct key</span>
                      )}
                    </div>
                  );
                })}
                <p className="text-fs-11 text-ink-faint">
                  Click an option to set it as the correct answer key.
                </p>
              </div>
            )}

            {q.type !== 'MCQ' && q.correctAnswer && (
              <div className="rounded-card border border-line p-3 text-sm text-ink-soft">
                <span className="font-semibold">Model answer: </span>
                <MathText>{q.correctAnswer}</MathText>
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-ink-faint">Question no longer exists.</p>
        )}

        <div className="flex gap-3">
          <Button
            disabled={resolve.isPending}
            onClick={() => resolve.mutate({ id: report.id, status: 'RESOLVED' })}
          >
            Resolve
          </Button>
          <Button
            variant="ghost"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate({ id: report.id, status: 'DISMISSED' })}
          >
            Dismiss
          </Button>
        </div>
      </div>
    </Card>
  );
}
