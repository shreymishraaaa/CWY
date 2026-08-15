// Teacher analytics — cross-paper bucket dashboard (GET /teacher/roster).
// Reuses the Sack visual (same component the student dashboard uses) for the
// five bucket tiles, so the two apps read as one visual system. Clicking a
// sack drills into WHICH student is in that bucket, on WHICH question/topic/
// subtopic; clicking a student instead opens their own analytics breakdown
// (GET /dashboard/:studentId/analytics-summary — already teacher-accessible,
// same endpoint the student's own profile page uses) with "Needs re-teaching
// / Needs revision / Solid" labels per topic.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { decodeClaims } from '@/lib/auth';
import type { AnalyticsSummary, Board, Grade, TeacherRosterResponse } from '@/types';
import { BIN_LABEL } from '@/lib/bins';
import { Sack } from '@/components/garden';
import type { DsBin } from '@/components/ds';
import { AnalyticsBreakdown } from '@/components/dashboard/AnalyticsCard';

const GRADE_LABEL: Record<Grade, string> = { TEN: '10', TWELVE: '12' };
const BIN_ORDER_LIST: DsBin[] = ['green', 'purple', 'blue', 'orange', 'pink'];
const upBin = (b: DsBin) => b.toUpperCase() as keyof TeacherRosterResponse['bucketCounts'];

type View = { kind: 'roster' } | { kind: 'bucket'; bin: DsBin } | { kind: 'student'; studentId: string; studentName: string };

export function TeacherAnalyticsPage() {
  const claims = useMemo(() => decodeClaims(), []);
  const [board, setBoard] = useState<Board>(claims?.board ?? 'CBSE');
  const [grade, setGrade] = useState<Grade>(claims?.grade ?? 'TEN');
  const [view, setView] = useState<View>({ kind: 'roster' });

  const rosterQuery = useQuery({
    queryKey: ['teacher-roster', board, grade],
    queryFn: () => apiGet<TeacherRosterResponse>(`/teacher/roster?board=${board}&grade=${grade}`),
  });

  const analyticsQuery = useQuery({
    queryKey: ['teacher-student-analytics', view.kind === 'student' ? view.studentId : null, board, grade],
    enabled: view.kind === 'student',
    queryFn: () =>
      apiGet<AnalyticsSummary>(
        `/dashboard/${view.kind === 'student' ? view.studentId : ''}/analytics-summary?board=${board}&grade=${grade}`,
      ),
  });

  const roster = rosterQuery.data;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-lg font-bold text-slate-900">Bucket analytics</h1>
        <select value={board} onChange={(e) => setBoard(e.target.value as Board)} className="rounded-lg border border-slate-200 px-2 py-1 text-sm">
          <option value="ICSE">ICSE</option>
          <option value="CBSE">CBSE</option>
        </select>
        <select value={grade} onChange={(e) => setGrade(e.target.value as Grade)} className="rounded-lg border border-slate-200 px-2 py-1 text-sm">
          <option value="TEN">Grade 10</option>
          <option value="TWELVE">Grade 12</option>
        </select>
        <span className="ml-auto text-xs text-slate-500">
          Grade {GRADE_LABEL[grade]} · {board}
        </span>
      </div>

      {rosterQuery.isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-200" />)}
        </div>
      ) : !roster ? (
        <p className="py-10 text-center text-slate-500">Couldn't load the roster.</p>
      ) : roster.students.length === 0 ? (
        <p className="py-10 text-center text-slate-500">No students have sat one of your papers for this board/grade yet.</p>
      ) : (
        <>
          {/* Bucket tiles */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {BIN_ORDER_LIST.map((bin) => {
              const bin5 = upBin(bin);
              const count = roster.bucketCounts[bin5];
              const active = view.kind === 'bucket' && view.bin === bin;
              return (
                <button
                  key={bin}
                  onClick={() => setView(active ? { kind: 'roster' } : { kind: 'bucket', bin })}
                  className="flex flex-col items-center gap-1.5 rounded-2xl border bg-white p-3 text-center shadow-sm transition hover:shadow"
                  style={{ borderColor: active ? 'var(--brand-forest, #14532d)' : '#e2e8f0', borderWidth: active ? 2 : 1 }}
                >
                  <Sack bin={bin} size={44} />
                  <span className="text-sm font-bold text-slate-800">{BIN_LABEL[bin5]}</span>
                  <span data-numeric="" className="text-lg font-extrabold text-slate-900">{count}</span>
                </button>
              );
            })}
          </div>

          {view.kind === 'bucket' && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-sm font-semibold text-slate-800">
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
                        <th className="py-1.5 pr-4">Topic / Subtopic</th>
                        <th className="py-1.5">Question</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roster.byBucket[upBin(view.bin)].map((item, i) => (
                        <tr key={`${item.studentId}-${item.questionId}-${i}`} className="border-t border-slate-100">
                          <td className="py-1.5 pr-4">
                            <button
                              className="font-medium text-forest hover:underline"
                              onClick={() => setView({ kind: 'student', studentId: item.studentId, studentName: item.studentName })}
                            >
                              {item.studentName}
                            </button>
                          </td>
                          <td className="py-1.5 pr-4 text-slate-600">
                            {item.topicName} › {item.subtopicName}
                          </td>
                          <td className="max-w-[360px] truncate py-1.5 text-slate-600" title={item.questionText}>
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

          {/* Roster (default view): one row per student, all 5 bucket counts. */}
          {view.kind === 'roster' && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-sm font-semibold text-slate-800">Students</h3>
              <div className="overflow-x-auto">
                <table className="w-full min-w-max text-sm">
                  <thead>
                    <tr className="text-left text-xs font-semibold text-slate-500">
                      <th className="py-1.5 pr-4">Student</th>
                      {BIN_ORDER_LIST.map((bin) => (
                        <th key={bin} className="px-2 py-1.5 text-center">{BIN_LABEL[upBin(bin)]}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {roster.students.map((s) => (
                      <tr key={s.studentId} className="border-t border-slate-100">
                        <td className="py-1.5 pr-4">
                          <button
                            className="font-medium text-forest hover:underline"
                            onClick={() => setView({ kind: 'student', studentId: s.studentId, studentName: s.studentName })}
                          >
                            {s.studentName}
                          </button>
                        </td>
                        {BIN_ORDER_LIST.map((bin) => (
                          <td key={bin} data-numeric="" className="px-2 py-1.5 text-center text-slate-700">
                            {s.bucketCounts[upBin(bin)]}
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
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-800">{view.studentName} — analytics</h3>
                <button onClick={() => setView({ kind: 'roster' })} className="text-xs font-medium text-slate-500 hover:text-slate-800">
                  ← Back to roster
                </button>
              </div>
              {analyticsQuery.isLoading ? (
                <div className="h-40 animate-pulse rounded-xl bg-slate-100" />
              ) : !analyticsQuery.data ? (
                <p className="py-6 text-center text-sm text-slate-500">Couldn't load this student's analytics.</p>
              ) : analyticsQuery.data.totalAttempts === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">No practice/exam attempts yet for this student.</p>
              ) : (
                <AnalyticsBreakdown data={analyticsQuery.data} showNeedLabels />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
