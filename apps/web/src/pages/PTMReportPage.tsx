// (11) PTM report view (teacher-only). Print-optimised, growth-focused.
// Generate for a term → render sections → Download PDF (S3 pre-signed URL).
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import { apiPost } from '@/lib/api';
import type { Band, PTMReportDTO } from '@/types';

const GRADE_LABEL: Record<string, string> = { TEN: '10', TWELVE: '12' };
const BAND_LEVEL: Record<Band, number> = { ORANGE_PINK: 1, BLUE: 2, GREEN: 3 };
const BAND_LABEL: Record<Band, string> = { ORANGE_PINK: 'Orange-Pink', BLUE: 'Blue', GREEN: 'Green' };

// Default to the current term window.
function defaultTerm() {
  const end = new Date();
  const start = new Date();
  start.setMonth(start.getMonth() - 3);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

export function PTMReportPage() {
  const { studentId = '' } = useParams();
  const [term] = useState(defaultTerm);
  const [report, setReport] = useState<PTMReportDTO | null>(null);
  const [pdfStatus, setPdfStatus] = useState<string>('');

  const generate = useMutation({
    mutationFn: () =>
      apiPost<PTMReportDTO>('/teacher/ptm-reports', {
        studentId,
        termStart: new Date(term.start).toISOString(),
        termEnd: new Date(term.end).toISOString(),
      }),
    onSuccess: (dto) => setReport(dto),
  });

  const downloadPdf = useMutation({
    mutationFn: async () => {
      if (!report?.id) throw new Error('No report');
      setPdfStatus('Rendering PDF…');
      const res = await apiPost<{ url: string; filename: string }>(`/teacher/ptm-reports/${report.id}/pdf`);
      setPdfStatus('Opening…');
      window.open(res.url, '_blank', 'noopener');
      setPdfStatus('');
      return res;
    },
    onError: () => setPdfStatus('PDF failed — please retry.'),
  });

  return (
    <div className="min-h-full bg-slate-50 print:bg-white">
      <div className="mx-auto max-w-3xl px-4 py-6 print:max-w-none print:px-0">
        {!report ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center">
            <h1 className="text-lg font-bold text-slate-900">PTM Report</h1>
            <p className="mt-1 text-sm text-slate-500">
              Generate a growth-focused report for term {term.start} → {term.end}.
            </p>
            <button
              onClick={() => generate.mutate()}
              disabled={generate.isPending}
              className="mt-4 rounded-xl bg-slate-900 px-5 py-2.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              {generate.isPending ? 'Generating…' : 'Generate report'}
            </button>
            {generate.isError && <p className="mt-2 text-sm text-red-600">Couldn't generate this report.</p>}
          </div>
        ) : (
          <article className="space-y-6 rounded-2xl bg-white p-6 shadow-sm print:shadow-none">
            {/* Header */}
            <header className="flex items-baseline justify-between border-b-2 border-slate-900 pb-2">
              <div>
                <h1 className="text-xl font-bold text-slate-900">{report.studentName} — Progress Report</h1>
                <p className="text-xs text-slate-500">
                  Term {report.termStart.slice(0, 10)} → {report.termEnd.slice(0, 10)}
                </p>
              </div>
              <span className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
                Grade {GRADE_LABEL[report.grade]} · {report.board}
              </span>
            </header>

            {/* Effort */}
            <section>
              <h2 className="mb-1 text-sm font-semibold text-slate-700">Effort this term</h2>
              <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700">
                Studied <strong>{report.effortData.totalHours} hours</strong> · avg{' '}
                <strong>{report.effortData.avgSessionMin} min/session</strong> ·{' '}
                <strong>{report.effortData.daysPerWeek} days/week</strong>
              </div>
            </section>

            {/* Progress timeline (band per topic, start vs end) */}
            <section>
              <h2 className="mb-1 text-sm font-semibold text-slate-700">Progress</h2>
              <div className="space-y-3">
                {report.progressData.map((p) => (
                  <div key={p.topicId} className="rounded-xl border border-slate-200 p-2">
                    <p className="px-1 text-sm font-medium text-slate-800">{p.topicName}</p>
                    <div className="h-24">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                          data={[
                            { name: 'Start', level: BAND_LEVEL[p.startBand] },
                            { name: 'Now', level: BAND_LEVEL[p.endBand] },
                          ]}
                          margin={{ top: 6, right: 12, left: -24, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                          <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                          <YAxis domain={[1, 3]} ticks={[1, 2, 3]} tickFormatter={(v: number) => BAND_LABEL[(['ORANGE_PINK', 'BLUE', 'GREEN'] as Band[])[v - 1]]} width={80} tick={{ fontSize: 10 }} stroke="#94a3b8" />
                          <Area type="monotone" dataKey="level" stroke="var(--bin-green)" fill="var(--bin-green)" fillOpacity={0.15} strokeWidth={2} isAnimationActive={false} />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Strengths */}
            <section>
              <h2 className="mb-1 text-sm font-semibold text-green-700">Strengths 💪</h2>
              <ul className="list-inside list-disc text-sm text-slate-700">
                {report.strengthTopics.length ? report.strengthTopics.map((s) => <li key={s.topicId}>{s.name}</li>) : <li>Building steadily</li>}
              </ul>
            </section>

            {/* Growth */}
            <section>
              <h2 className="mb-1 text-sm font-semibold text-green-700">Growth areas 🌱</h2>
              <ul className="list-inside list-disc text-sm text-slate-700">
                {report.growthTopics.length ? report.growthTopics.map((g) => <li key={g.topicId}>{g.name}</li>) : <li>New topics underway</li>}
              </ul>
            </section>

            {/* Next steps */}
            <section>
              <h2 className="mb-1 text-sm font-semibold text-slate-700">Next steps</h2>
              <ul className="list-inside list-disc text-sm text-slate-700">
                {report.nextSteps.map((s, i) => (
                  <li key={i} className="text-green-800">
                    {s}
                  </li>
                ))}
              </ul>
            </section>

            {/* Actions (hidden on print) */}
            <div className="flex items-center gap-3 print:hidden">
              <button
                onClick={() => downloadPdf.mutate()}
                disabled={downloadPdf.isPending}
                className="rounded-xl bg-slate-900 px-5 py-2.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                {downloadPdf.isPending ? 'Generating PDF…' : 'Download PDF'}
              </button>
              {pdfStatus && <span className="text-sm text-slate-500">{pdfStatus}</span>}
              <button onClick={() => window.print()} className="text-sm font-medium text-slate-500 hover:text-slate-800">
                Print
              </button>
            </div>
          </article>
        )}
      </div>
    </div>
  );
}
