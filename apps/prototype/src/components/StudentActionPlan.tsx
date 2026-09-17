/**
 * The student action plan — one paper, one child, grouped by topic.
 *
 * The teacher's copy of a single student's result, and the sheet that gets
 * printed for a PTM. It is NOT the mastery sheet with a different border: the
 * mastery sheet is the child's own, sorted by band so they read the Green rows
 * they own first, and every column on it is a door into practice. This one is
 * sorted by TOPIC, because the conversation a teacher has over it is "these two
 * topics, this fortnight" — and it carries the one column the child's sheet
 * deliberately does not, what the rest of the class did on the same question.
 *
 * CWY is Compete With Yourself, so that column never appears on a student
 * surface. On a teacher's sheet it is the difference between "he lost four
 * marks here" and "he lost four marks here and so did everyone else", which
 * changes who the work belongs to.
 */
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { binRamp } from '@/lib/bins';
import { ReportSkeleton } from '@/components/reports/ReportSkeleton';
import { BAND_ACTION, type StudentActionPlanReport } from '~/mock/actionPlans';
import {
  BandLegend,
  BandRamp,
  BandTag,
  FooterStat,
  GRADE_LABEL,
  HeaderField,
  MODE_LABEL,
  SheetFrame,
  StartHere,
  TYPE_LABEL,
  TickBox,
  TopicHeading,
  TopicRankBars,
  fmtDate,
} from '~/components/ActionPlanKit';

const COLUMNS: { key: string; label: string; width: number; align?: 'center' }[] = [
  { key: 'band', label: 'Band', width: 104 },
  { key: 'q', label: 'Q#', width: 58 },
  { key: 'mm', label: 'Worth', width: 56, align: 'center' },
  { key: 'mo', label: 'Scored', width: 58, align: 'center' },
  { key: 'descriptor', label: 'Sub-topic & descriptor', width: 300 },
  { key: 'class', label: 'Class av. %', width: 74, align: 'center' },
  { key: 'action', label: 'Next action', width: 190 },
];

export function StudentActionPlan({ spId }: { spId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['student-action-plan', spId],
    enabled: Boolean(spId),
    queryFn: () => apiGet<StudentActionPlanReport>(`/teacher/student-papers/${spId}/action-plan`),
  });

  if (isLoading) return <ReportSkeleton variant="table" />;
  if (isError || !data) {
    return (
      <p className="p-6 text-center" style={{ color: 'var(--ink-3)' }}>
        This student has no plan for that paper yet.
      </p>
    );
  }

  const { header, topics, footer, binCounts } = data;
  const aheadOfClass = header.percent - header.classAveragePercent;

  return (
    <SheetFrame id="cwy-student-action-plan">
      {/* ── Name strip ── */}
      <div
        className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3"
        style={{
          borderBottom: '1.5px solid var(--border-strong)',
          background: 'var(--paper-sunk)',
        }}
      >
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          <HeaderField label="Student name" value={header.studentName} />
          <HeaderField
            label="Roll · class"
            value={`${header.rollNumber} · ${header.gradeSection}`}
          />
          <HeaderField label="Subject" value={header.subject} />
          <HeaderField label="Paper" value={header.paperTitle} />
          <HeaderField label="Paper code" value={header.paperCode} />
          <HeaderField label="Subject teacher" value={header.subjectTeacher} />
          <HeaderField label="Class teacher" value={header.classTeacher} />
          <HeaderField label="Date · round" value={`${fmtDate(header.date)} · ${header.round}`} />
        </div>

        <div className="flex flex-none items-center gap-3">
          <div className="text-right">
            <div
              data-numeric=""
              className="text-xl font-extrabold leading-none"
              style={{ color: 'var(--text-strong)' }}
            >
              {header.totalEarned}
              <span className="text-sm font-bold" style={{ color: 'var(--ink-3)' }}>
                /{header.totalMarks}
              </span>
            </div>
            <div className="mt-1 w-32">
              <BandRamp counts={binCounts} />
            </div>
            <div
              data-numeric=""
              className="mt-1 text-[10px] font-bold uppercase tracking-wide"
              style={{ color: 'var(--ink-3)' }}
            >
              {header.percent}% · class {header.classAveragePercent}%
            </div>
          </div>
          <span
            className="shrink-0 rounded-full px-3 py-1 text-xs font-bold"
            style={{ background: 'var(--slab)', color: 'var(--text-on-forest)' }}
          >
            Grade {GRADE_LABEL[header.grade] ?? header.grade} · {header.board} ·{' '}
            {MODE_LABEL[header.mode] ?? header.mode}
          </span>
        </div>
      </div>

      {!header.submitted && (
        <p
          className="px-4 py-2 text-xs font-semibold"
          style={{
            borderBottom: '1.5px solid var(--border-strong)',
            background: 'var(--pink-bg)',
            color: 'var(--pink-text)',
          }}
        >
          Still mid-paper — {footer.notAttempted} question
          {footer.notAttempted === 1 ? '' : 's'} were never reached, and nothing below counts them.
        </p>
      )}

      <StartHere title="Work on these first" items={data.focus} />

      {/* ── The ranking ── */}
      <div className="px-4 py-3" style={{ borderBottom: '1.5px solid var(--border-strong)' }}>
        <p
          className="mb-2 text-[10px] font-bold uppercase tracking-[0.08em]"
          style={{ color: 'var(--ink-3)' }}
        >
          Topics, strongest first
        </p>
        <TopicRankBars topics={topics} />
      </div>

      {/* ── One block per topic ── */}
      {topics.map((topic, index) => (
        <div key={topic.topicId} style={{ borderBottom: '1.5px solid var(--border-strong)' }}>
          <TopicHeading
            index={index + 1}
            topicName={topic.topicName}
            averagePercent={topic.averagePercent}
            bin={topic.bin}
            right={
              <span data-numeric="" className="text-[11px] font-bold">
                {topic.earned}/{topic.possible}
              </span>
            }
          />

          {/* Desktop: the ruled grid. */}
          <div className="hidden overflow-x-auto sm:block">
            <table
              className="text-left text-[12.5px]"
              style={{ borderCollapse: 'separate', borderSpacing: 0, minWidth: '100%' }}
            >
              <thead>
                <tr>
                  {COLUMNS.map((c, i) => (
                    <th
                      key={c.key}
                      className="px-2 py-2 align-bottom text-[10px] font-bold uppercase leading-tight tracking-[0.06em]"
                      style={{
                        width: c.width,
                        minWidth: c.width,
                        color: 'var(--ink-2)',
                        background: 'var(--paper-sunk)',
                        textAlign: c.align ?? 'left',
                        borderBottom: '1.5px solid var(--border-strong)',
                        borderRight:
                          i === COLUMNS.length - 1 ? undefined : '1px solid var(--border-subtle)',
                      }}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {topic.rows.map((row) => {
                  const ramp = binRamp(row.bin);
                  const cell = {
                    background: row.attempted ? ramp.bg : 'var(--surface-sunk)',
                    borderBottom: '1px solid var(--border-subtle)',
                    borderRight: '1px solid var(--border-subtle)',
                    opacity: row.attempted ? 1 : 0.7,
                  };
                  return (
                    <tr key={row.questionId}>
                      <td className="px-2 py-2 align-top" style={cell}>
                        {row.attempted ? (
                          <BandTag bin={row.bin} note />
                        ) : (
                          <span className="text-[11px] font-bold" style={{ color: 'var(--ink-3)' }}>
                            Not attempted
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 align-top" style={cell}>
                        <span
                          data-numeric=""
                          className="font-extrabold"
                          style={{ color: 'var(--text-strong)' }}
                        >
                          Q{row.qNumber}
                        </span>
                        <span
                          className="mt-0.5 block text-[10px] font-semibold"
                          style={{ color: 'var(--ink-3)' }}
                        >
                          {TYPE_LABEL[row.type] ?? row.type}
                        </span>
                      </td>
                      <td
                        data-numeric=""
                        className="px-2 py-2 text-center align-top font-semibold"
                        style={{ ...cell, color: 'var(--text-body)' }}
                      >
                        {row.maxMarks}
                      </td>
                      <td
                        data-numeric=""
                        className="px-2 py-2 text-center align-top font-extrabold"
                        style={{ ...cell, color: row.attempted ? ramp.text : 'var(--ink-3)' }}
                      >
                        {row.attempted ? row.marksObtained : '—'}
                      </td>
                      <td className="px-2 py-2 align-top" style={cell}>
                        <span className="block font-semibold" style={{ color: 'var(--text-body)' }}>
                          {row.subtopicName}
                        </span>
                        <span
                          className="mt-0.5 block text-[11.5px]"
                          style={{ color: 'var(--ink-2)' }}
                        >
                          {row.descriptor}
                        </span>
                      </td>
                      <td
                        data-numeric=""
                        className="px-2 py-2 text-center align-top font-semibold"
                        style={{ ...cell, color: 'var(--ink-2)' }}
                      >
                        {row.classAveragePercent || '—'}
                      </td>
                      <td
                        className="px-2 py-2 align-top"
                        style={{ ...cell, borderRight: undefined }}
                      >
                        <span className="flex items-start gap-2">
                          <TickBox label={`Mark ${row.action} as done`} />
                          <span
                            className="text-[11.5px] font-semibold leading-snug"
                            style={{ color: row.attempted ? ramp.text : 'var(--ink-3)' }}
                          >
                            {row.attempted ? row.action : 'Sit this question'}
                          </span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Phone: the same rows, one card each. */}
          <div className="sm:hidden">
            {topic.rows.map((row) => {
              const ramp = binRamp(row.bin);
              return (
                <div
                  key={row.questionId}
                  className="px-3 py-2.5"
                  style={{
                    background: row.attempted ? ramp.bg : 'var(--surface-sunk)',
                    borderTop: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      data-numeric=""
                      className="text-sm font-extrabold"
                      style={{ color: 'var(--text-strong)' }}
                    >
                      Q{row.qNumber}
                      <span
                        className="ml-1.5 text-[10px] font-semibold"
                        style={{ color: 'var(--ink-3)' }}
                      >
                        {TYPE_LABEL[row.type] ?? row.type}
                      </span>
                    </span>
                    <span
                      data-numeric=""
                      className="text-sm font-extrabold"
                      style={{ color: row.attempted ? ramp.text : 'var(--ink-3)' }}
                    >
                      {row.attempted ? row.marksObtained : '—'}
                      <span style={{ color: 'var(--ink-3)' }}>/{row.maxMarks}</span>
                    </span>
                  </div>

                  <p
                    className="mt-0.5 text-[12px] font-semibold"
                    style={{ color: 'var(--text-body)' }}
                  >
                    {row.subtopicName}
                  </p>
                  <p className="text-[11.5px]" style={{ color: 'var(--ink-2)' }}>
                    {row.descriptor}
                  </p>

                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    {row.attempted ? <BandTag bin={row.bin} note size={11} /> : null}
                    <span
                      data-numeric=""
                      className="text-[10px] font-bold uppercase tracking-wide"
                      style={{ color: 'var(--ink-3)' }}
                    >
                      Class {row.classAveragePercent}%
                    </span>
                  </div>

                  <p
                    className="mt-1 text-[11.5px] font-semibold"
                    style={{ color: row.attempted ? ramp.text : 'var(--ink-3)' }}
                  >
                    {row.attempted ? row.action : 'Sit this question'}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {/* ── Totals ── */}
      <div
        className="grid grid-cols-3 sm:grid-cols-5"
        style={{ borderTop: '1.5px solid var(--border-strong)', background: 'var(--paper-sunk)' }}
      >
        <FooterStat label="Average" value={`${header.percent}%`} />
        <FooterStat
          label="Against the class"
          value={`${aheadOfClass > 0 ? '+' : ''}${aheadOfClass}`}
          tone={aheadOfClass < 0 ? 'var(--orange-text)' : 'var(--green-text)'}
        />
        <FooterStat label="Topics mastered" value={String(footer.topicsMastered)} />
        <FooterStat
          label="Topics to re-teach"
          value={String(footer.topicsToReteach)}
          tone={footer.topicsToReteach ? 'var(--orange-text)' : undefined}
        />
        <FooterStat
          label="Not attempted"
          value={String(footer.notAttempted)}
          tone={footer.notAttempted ? 'var(--pink-text)' : undefined}
        />
      </div>

      <div
        className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3"
        style={{
          borderTop: '1.5px solid var(--border-strong)',
          background: 'var(--brand-lime-soft)',
        }}
      >
        <span
          className="text-xs font-bold uppercase tracking-[0.08em]"
          style={{ color: 'var(--brand-ink)' }}
        >
          Marks waiting
        </span>
        <span
          data-numeric=""
          className="text-xl font-extrabold leading-none"
          style={{ color: 'var(--brand-ink)' }}
        >
          {footer.marksWaiting}
        </span>
        <span className="text-xs" style={{ color: 'var(--ink-2)' }}>
          {footer.marksWaitingNote}
        </span>
      </div>

      <BandLegend actions={BAND_ACTION} />
    </SheetFrame>
  );
}
