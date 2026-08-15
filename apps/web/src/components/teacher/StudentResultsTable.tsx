// Per-student results matrix for one paper: a row per student, a column per
// question (Q1..Qn, aligned to the paper's question order), each cell showing
// earned marks tinted by the question's final bin, plus a total column.
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import type { BinColor, PaperStudentsMatrix } from '@/types';
import { BIN_VAR_KEY } from '@/lib/bins';

const BIN_TINT: Record<BinColor, { bg: string; text: string }> = Object.fromEntries(
  Object.entries(BIN_VAR_KEY).map(([bin, key]) => [bin, { bg: `var(--${key}-bg)`, text: `var(--${key}-text)` }]),
) as Record<BinColor, { bg: string; text: string }>;

export function StudentResultsTable({ paperId }: { paperId: string }) {
  const query = useQuery({
    queryKey: ['teacher-paper-students', paperId],
    queryFn: () => apiGet<PaperStudentsMatrix>(`/teacher/papers/${paperId}/students`),
    refetchInterval: 60_000, // keep marks fresh while students are attempting
  });

  const data = query.data;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="mb-3 text-sm font-semibold text-slate-800">Student results — question-wise marks</h3>

      {query.isLoading ? (
        <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
      ) : !data ? (
        <p className="py-6 text-center text-sm text-slate-500">Couldn't load student results.</p>
      ) : data.rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">No students have attempted this paper yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 border-b border-slate-200 bg-white px-3 py-2 text-left font-semibold text-slate-700">
                  Student
                </th>
                {data.questions.map((q) => (
                  <th key={q.questionId} className="border-b border-slate-200 px-2 py-2 text-center font-semibold text-slate-700">
                    Q{q.number}
                    <span className="block text-[10px] font-normal text-slate-400">/ {q.maxMarks}</span>
                  </th>
                ))}
                <th className="border-b border-slate-200 px-3 py-2 text-center font-semibold text-slate-700">Total</th>
                <th className="border-b border-slate-200 px-2 py-2 text-center font-semibold text-slate-700">Status</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.studentId}>
                  <td className="sticky left-0 z-10 border-b border-slate-100 bg-white px-3 py-1.5 font-medium text-slate-800">
                    {row.studentName}
                  </td>
                  {row.marks.map((m, i) => (
                    <td key={data.questions[i].questionId} className="border-b border-slate-100 px-1 py-1 text-center">
                      {m ? (
                        <span
                          className="inline-block min-w-9 rounded-md px-1.5 py-0.5 font-semibold"
                          style={{ background: BIN_TINT[m.finalBin].bg, color: BIN_TINT[m.finalBin].text }}
                          title={`Bin: ${m.finalBin}`}
                        >
                          {m.earnedMarks}
                        </span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  ))}
                  <td className="border-b border-slate-100 px-3 py-1.5 text-center font-bold text-slate-900">
                    {row.total}
                    <span className="text-[10px] font-normal text-slate-400"> / {row.totalMax}</span>
                  </td>
                  <td className="border-b border-slate-100 px-2 py-1.5 text-center">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        row.status === 'submitted' ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {row.status === 'submitted' ? 'Submitted' : 'In progress'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
