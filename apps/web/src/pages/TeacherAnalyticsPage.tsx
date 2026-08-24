// Analytics has two useful scopes: one selected paper for marks and question
// analysis, and the teacher's cross-paper roster for ongoing mastery work.
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { decodeClaims } from '@/lib/auth';
import type {
  AnalyticsSummary,
  Board,
  Grade,
  TeacherOverview,
  TeacherPaperListItem,
  TeacherRosterResponse,
} from '@/types';
import { BIN_LABEL } from '@/lib/bins';
import { Sack } from '@/components/garden';
import type { DsBin } from '@/components/ds';
import { AnalyticsBreakdown } from '@/components/dashboard/AnalyticsCard';
import { ClassStatsBar } from '@/components/teacher/ClassStatsBar';
import { QuestionAnalysisCard } from '@/components/teacher/QuestionAnalysisCard';
import { StudentResultsTable } from '@/components/teacher/StudentResultsTable';

const GRADE_LABEL: Record<Grade, string> = { TEN: '10', TWELVE: '12' };
const BIN_ORDER_LIST: DsBin[] = ['green', 'purple', 'blue', 'orange', 'pink'];
const upBin = (bin: DsBin) => bin.toUpperCase() as keyof TeacherRosterResponse['bucketCounts'];

type View =
  | { kind: 'roster' }
  | { kind: 'bucket'; bin: DsBin }
  | { kind: 'student'; studentId: string; studentName: string };

export function TeacherAnalyticsPage() {
  const claims = useMemo(() => decodeClaims(), []);
  const [searchParams, setSearchParams] = useSearchParams();
  const [board, setBoard] = useState<Board>(claims?.board ?? 'CBSE');
  const [grade, setGrade] = useState<Grade>(claims?.grade ?? 'TEN');
  const [view, setView] = useState<View>({ kind: 'roster' });
  const selectedPaperId = searchParams.get('paperId') ?? '';

  const papersQuery = useQuery({
    queryKey: ['teacher-papers'],
    queryFn: () => apiGet<TeacherPaperListItem[]>('/teacher/papers'),
  });
  const rosterQuery = useQuery({
    queryKey: ['teacher-roster', board, grade],
    queryFn: () => apiGet<TeacherRosterResponse>(`/teacher/roster?board=${board}&grade=${grade}`),
  });
  const analyticsQuery = useQuery({
    queryKey: [
      'teacher-student-analytics',
      view.kind === 'student' ? view.studentId : null,
      board,
      grade,
    ],
    enabled: view.kind === 'student',
    queryFn: () =>
      apiGet<AnalyticsSummary>(
        `/dashboard/${view.kind === 'student' ? view.studentId : ''}/analytics-summary?board=${board}&grade=${grade}`,
      ),
  });

  const publishedPapers = (papersQuery.data ?? []).filter((paper) => paper.paperId);
  const selectedPaper = publishedPapers.find((paper) => paper.paperId === selectedPaperId);
  const roster = rosterQuery.data;

  const choosePaper = (paperId: string) => {
    const next = new URLSearchParams(searchParams);
    if (paperId) next.set('paperId', paperId);
    else next.delete('paperId');
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-bold text-forest">Analytics</h1>
        <select
          value={board}
          onChange={(event) => setBoard(event.target.value as Board)}
          className="rounded-lg border border-line px-2 py-1 text-sm"
        >
          <option value="ICSE">ICSE</option>
          <option value="CBSE">CBSE</option>
        </select>
        <select
          value={grade}
          onChange={(event) => setGrade(event.target.value as Grade)}
          className="rounded-lg border border-line px-2 py-1 text-sm"
        >
          <option value="TEN">Grade 10</option>
          <option value="TWELVE">Grade 12</option>
        </select>
        <span className="ml-auto text-xs text-slate-500">
          Grade {GRADE_LABEL[grade]} · {board}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-card p-4">
        <div className="mr-auto">
          <p className="text-sm font-semibold text-ink">Paper analytics</p>
          <p className="mt-0.5 text-xs text-slate-500">
            Choose a published paper for class performance, question breakdown and marks.
          </p>
        </div>
        <select
          value={selectedPaperId}
          onChange={(event) => choosePaper(event.target.value)}
          className="min-w-[240px] rounded-lg border border-line bg-card px-3 py-2 text-sm outline-none focus:border-forest"
        >
          <option value="">Select a paper</option>
          {publishedPapers.map((paper) => (
            <option key={paper.paperId} value={paper.paperId!}>
              {paper.title} · {paper.classroomName ?? 'Class'}
            </option>
          ))}
        </select>
        {selectedPaperId && (
          <button
            onClick={() => choosePaper('')}
            className="text-xs font-semibold text-slate-500 hover:text-forest"
          >
            Clear
          </button>
        )}
      </div>

      {selectedPaperId && selectedPaper ? (
        <SelectedPaperAnalytics paper={selectedPaper} />
      ) : selectedPaperId ? (
        <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-800">
          This paper is no longer available in your teacher scope.
        </p>
      ) : null}

      <div className="border-t border-line pt-5">
        <div className="mb-3">
          <h2 className="text-lg font-bold text-ink">All-student mastery</h2>
          <p className="mt-1 text-xs text-slate-500">
            Cross-paper bucket distribution for this board and grade.
          </p>
        </div>

        {rosterQuery.isLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[0, 1, 2, 3, 4].map((index) => (
              <div key={index} className="h-28 animate-pulse rounded-2xl bg-slate-200" />
            ))}
          </div>
        ) : !roster ? (
          <p className="py-10 text-center text-slate-500">Couldn’t load the roster.</p>
        ) : roster.students.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line bg-card py-10 text-center text-sm text-slate-500">
            No students have sat one of your papers for this board/grade yet.
          </p>
        ) : (
          <RosterAnalytics
            roster={roster}
            view={view}
            setView={setView}
            analyticsQuery={analyticsQuery}
          />
        )}
      </div>
    </div>
  );
}

function SelectedPaperAnalytics({ paper }: { paper: TeacherPaperListItem }) {
  const overviewQuery = useQuery({
    queryKey: ['teacher-overview', paper.paperId],
    enabled: Boolean(paper.paperId),
    queryFn: () => apiGet<TeacherOverview>(`/teacher/papers/${paper.paperId}/overview`),
    refetchInterval: 5 * 60 * 1000,
  });
  const overview = overviewQuery.data;
  const sortedStats = useMemo(
    () =>
      overview
        ? [...overview.questionStats].sort(
            (a, b) =>
              b.binCounts.PINK * 2 +
              b.binCounts.ORANGE -
              (a.binCounts.PINK * 2 + a.binCounts.ORANGE),
          )
        : [],
    [overview],
  );
  const actionByQuestion = useMemo(() => {
    const actions = new Map<string, TeacherOverview['recommendedActions'][number]>();
    overview?.recommendedActions.forEach((action) => actions.set(action.questionId, action));
    return actions;
  }, [overview]);
  const ageMinutes = overview ? (Date.now() - new Date(overview.computedAt).getTime()) / 60000 : 0;

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-bold text-ink">{paper.title}</h2>
        <p className="mt-1 text-xs text-slate-500">
          {paper.classroomName ?? 'Class'} · {paper.subjectName ?? 'Subject'} ·{' '}
          {paper.questionCount} questions · {paper.totalMarks} marks
        </p>
      </div>
      {overviewQuery.isLoading ? (
        <div className="h-32 animate-pulse rounded-2xl bg-slate-100" />
      ) : !overview ? (
        <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-800">
          Couldn’t load this paper’s analytics yet.
        </p>
      ) : (
        <>
          <ClassStatsBar
            overview={overview}
            ageMinutes={ageMinutes}
            onRefresh={() => void overviewQuery.refetch()}
          />
          <StudentResultsTable paperId={paper.paperId!} />
          <div>
            <h3 className="mb-3 text-sm font-semibold text-ink">Question analysis</h3>
            <div className="grid gap-3 lg:grid-cols-2">
              {sortedStats.map((stat, index) => (
                <QuestionAnalysisCard
                  key={stat.questionId}
                  stat={stat}
                  index={index}
                  action={actionByQuestion.get(stat.questionId)}
                />
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function RosterAnalytics({
  roster,
  view,
  setView,
  analyticsQuery,
}: {
  roster: TeacherRosterResponse;
  view: View;
  setView: (view: View) => void;
  analyticsQuery: { isLoading: boolean; data?: AnalyticsSummary };
}) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {BIN_ORDER_LIST.map((bin) => {
          const bin5 = upBin(bin);
          const count = roster.bucketCounts[bin5];
          const active = view.kind === 'bucket' && view.bin === bin;
          return (
            <button
              key={bin}
              onClick={() => setView(active ? { kind: 'roster' } : { kind: 'bucket', bin })}
              className="flex flex-col items-center gap-1.5 rounded-2xl border bg-card p-3 text-center shadow-sm transition hover:shadow"
              style={{
                borderColor: active ? 'var(--brand-forest, #14532d)' : '#e2e8f0',
                borderWidth: active ? 2 : 1,
              }}
            >
              <Sack bin={bin} size={44} />
              <span className="text-sm font-bold text-ink">{BIN_LABEL[bin5]}</span>
              <span data-numeric="" className="text-lg font-extrabold text-ink">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {view.kind === 'bucket' && (
        <div className="rounded-2xl border border-line bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold text-ink">
            {BIN_LABEL[upBin(view.bin)]} bucket — student, question &amp; topic
          </h3>
          {roster.byBucket[upBin(view.bin)].length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-500">No cards in this bucket.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-max text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold text-slate-500">
                    <th className="py-1.5 pr-4">Student</th>
                    <th className="py-1.5 pr-4">Topic / Sub-topic</th>
                    <th className="py-1.5">Question</th>
                  </tr>
                </thead>
                <tbody>
                  {roster.byBucket[upBin(view.bin)].map((item, index) => (
                    <tr
                      key={`${item.studentId}-${item.questionId}-${index}`}
                      className="border-t border-slate-100"
                    >
                      <td className="py-1.5 pr-4">
                        <button
                          className="font-medium text-forest hover:underline"
                          onClick={() =>
                            setView({
                              kind: 'student',
                              studentId: item.studentId,
                              studentName: item.studentName,
                            })
                          }
                        >
                          {item.studentName}
                        </button>
                      </td>
                      <td className="py-1.5 pr-4 text-slate-600">
                        {item.topicName} › {item.subtopicName}
                      </td>
                      <td
                        className="max-w-[360px] truncate py-1.5 text-slate-600"
                        title={item.questionText}
                      >
                        {item.questionText}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {view.kind === 'roster' && (
        <div className="rounded-2xl border border-line bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold text-ink">Students</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold text-slate-500">
                  <th className="py-1.5 pr-4">Student</th>
                  {BIN_ORDER_LIST.map((bin) => (
                    <th key={bin} className="px-2 py-1.5 text-center">
                      {BIN_LABEL[upBin(bin)]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {roster.students.map((student) => (
                  <tr key={student.studentId} className="border-t border-slate-100">
                    <td className="py-1.5 pr-4">
                      <button
                        className="font-medium text-forest hover:underline"
                        onClick={() =>
                          setView({
                            kind: 'student',
                            studentId: student.studentId,
                            studentName: student.studentName,
                          })
                        }
                      >
                        {student.studentName}
                      </button>
                    </td>
                    {BIN_ORDER_LIST.map((bin) => (
                      <td
                        key={bin}
                        data-numeric=""
                        className="px-2 py-1.5 text-center text-slate-700"
                      >
                        {student.bucketCounts[upBin(bin)]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {view.kind === 'student' && (
        <div className="rounded-2xl border border-line bg-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink">{view.studentName} — analytics</h3>
            <button
              onClick={() => setView({ kind: 'roster' })}
              className="text-xs font-medium text-slate-500 hover:text-ink"
            >
              ← Back to roster
            </button>
          </div>
          {analyticsQuery.isLoading ? (
            <div className="h-40 animate-pulse rounded-xl bg-slate-100" />
          ) : !analyticsQuery.data ? (
            <p className="py-6 text-center text-sm text-slate-500">
              Couldn’t load this student’s analytics.
            </p>
          ) : analyticsQuery.data.totalAttempts === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              No practice/exam attempts yet for this student.
            </p>
          ) : (
            <AnalyticsBreakdown data={analyticsQuery.data} showNeedLabels />
          )}
        </div>
      )}
    </>
  );
}
