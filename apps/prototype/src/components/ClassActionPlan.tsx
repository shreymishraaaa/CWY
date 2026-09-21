/**
 * The class action plan — one paper, one class, grouped by topic.
 *
 * This is the teacher's half of the report pair. The student's mastery sheet
 * answers "how did I do"; this answers the only two questions a teacher can act
 * on before Monday — WHICH topic do I go back to, and WHO do I go back to it
 * with. So the paper is cut by topic rather than by question order, the topics
 * are ranked, and every row carries the band distribution and the names.
 *
 * It is the schools' printed Teacher Report re-cut to CWY's five bands. The
 * original spends four columns on 90-100 / 60-90 / 0-60 / QNA; those become the
 * five bands plus QNA, because a band already says how the mark was earned and a
 * percentage cannot — 100% on the second attempt is Blue, and the printed report
 * files it next to a first-attempt solve.
 *
 * The bands ARE the reading order, as on the mastery sheet: a topic's heading
 * takes the colour of the middle of the class, and the ranking runs best to
 * worst, with the work lifted back to the top by the "Start here" strip.
 */
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from 'recharts';
import { apiGet } from '@/lib/api';
import { BIN_FILL, BIN_LABEL, BIN_ORDER, binRamp } from '@/lib/bins';
import { ReportSkeleton } from '@/components/reports/ReportSkeleton';
import type { BinColor } from '@cwy/config/contracts';
import {
  BAND_ACTION,
  type ClassActionPlanReport,
  type ClassQuestionRow,
  type ClassTopicSection,
} from '~/mock/actionPlans';
import {
  BandLegend,
  BandRamp,
  BandTag,
  DS_BIN,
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
import { BinGlyph } from '@/components/ds';

/**
 * Pink to Green — the teacher reads this sheet the other way round from a
 * student's own copy. Nothing else on the page is worth reordering for that
 * (a proportional strip has no reading order), but every column list, chart
 * and legend below does, so they all read the weakest band first.
 */
const TEACHER_BIN_ORDER: BinColor[] = [...BIN_ORDER].reverse();

/** The sheet's column order, and the width each one is allowed to take. */
const COLUMNS: { key: string; label: string; width: number; align?: 'center' }[] = [
  { key: 'band', label: 'Band', width: 96 },
  { key: 'q', label: 'Q#', width: 58 },
  { key: 'mm', label: 'MM', width: 44, align: 'center' },
  { key: 'avg', label: 'Av. %', width: 58, align: 'center' },
  { key: 'descriptor', label: 'Sub-topic & descriptor', width: 230 },
];

const TAIL: { key: string; label: string; width: number; align?: 'center' }[] = [
  { key: 'qna', label: 'QNA', width: 46, align: 'center' },
  { key: 'names', label: 'Re-teach to these students', width: 260 },
  { key: 'action', label: 'Next action', width: 150 },
];

/** One band's count on a question. A zero is a dash — see the mastery sheet. */
function Count({ value, bin }: { value: number; bin: BinColor }) {
  if (!value) {
    return (
      <span className="text-xs" style={{ color: 'var(--ink-3)' }}>
        —
      </span>
    );
  }
  const ramp = binRamp(bin);
  return (
    <span
      data-numeric=""
      className="inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1.5 text-xs font-bold"
      style={{
        background: 'var(--surface-card)',
        color: ramp.border,
        border: `1px solid ${ramp.border}`,
      }}
    >
      {value}
    </span>
  );
}

/**
 * Who the re-teach is for.
 *
 * Named, not counted: "8 students" sends a teacher back to the matrix to find
 * out which eight, and that round trip is the reason the printed report lists
 * them. Past half the class the list stops being useful and the instruction
 * changes — that is the original's ORANGE legend, made explicit.
 */
function ReteachList({ row }: { row: ClassQuestionRow }) {
  if (row.reteachStudents.length === 0) {
    return (
      <span className="text-[11.5px]" style={{ color: 'var(--ink-3)' }}>
        Clean — nobody needs this one again
      </span>
    );
  }
  return (
    <>
      {row.wholeClass && (
        <span
          className="mb-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
          style={{ background: 'var(--orange-fill)', color: 'var(--orange-deep)' }}
        >
          Re-teach the whole class
        </span>
      )}
      <span className="block text-[11px] leading-snug" style={{ color: 'var(--ink-2)' }}>
        {row.reteachStudents.join(' · ')}
      </span>
    </>
  );
}

interface TopicBandDatum {
  topicId: string;
  topicName: string;
  GREEN: number;
  PURPLE: number;
  BLUE: number;
  ORANGE: number;
  PINK: number;
}

function BandTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as TopicBandDatum;
  const total = BIN_ORDER.reduce((s, b) => s + d[b], 0);
  return (
    <div
      className="rounded-lg px-3 py-2 text-xs text-white"
      style={{ background: 'var(--brand-forest)', boxShadow: 'var(--shadow-lg)' }}
    >
      <p className="mb-1 font-bold">{d.topicName}</p>
      {TEACHER_BIN_ORDER.filter((b) => d[b] > 0).map((b) => (
        <p key={b}>
          {BIN_LABEL[b]}: {d[b]} of {total}
        </p>
      ))}
    </div>
  );
}

/**
 * How the class split across the five bands, topic by topic.
 *
 * Every row already carries a `BandRamp` proportional strip, but a strip has
 * no axis and no per-band count on hover — this is the one place on the sheet
 * a teacher can read "6 of 22 in Pink on Trigonometry" without doing the sum
 * by eye. Stacked Pink nearest the axis, Green furthest — the teacher's own
 * reading order, same as the rest of this sheet.
 */
function TopicBandChart({ topics }: { topics: ClassTopicSection[] }) {
  const data: TopicBandDatum[] = topics.map((t) => ({
    topicId: t.topicId,
    topicName: t.topicName,
    GREEN: t.binCounts.GREEN,
    PURPLE: t.binCounts.PURPLE,
    BLUE: t.binCounts.BLUE,
    ORANGE: t.binCounts.ORANGE,
    PINK: t.binCounts.PINK,
  }));
  const height = Math.max(160, data.length * 40);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        {TEACHER_BIN_ORDER.map((bin) => (
          <span
            key={bin}
            className="flex items-center gap-1.5 text-[11px] font-bold"
            style={{ color: binRamp(bin).text }}
          >
            <BinGlyph bin={DS_BIN[bin]} size={9} color="currentColor" title={null} />
            {BIN_LABEL[bin]}
          </span>
        ))}
      </div>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16 }}>
            <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} stroke="var(--ink-3)" />
            <YAxis
              type="category"
              dataKey="topicName"
              width={140}
              tick={{ fontSize: 11 }}
              stroke="var(--ink-3)"
            />
            <Tooltip content={<BandTooltip />} cursor={{ fill: 'var(--paper-sunk)' }} />
            {TEACHER_BIN_ORDER.map((bin, i) => (
              <Bar
                key={bin}
                dataKey={bin}
                stackId="bands"
                fill={BIN_FILL[bin]}
                stroke="var(--surface-card)"
                strokeWidth={2}
                radius={i === TEACHER_BIN_ORDER.length - 1 ? [0, 4, 4, 0] : undefined}
                isAnimationActive
                animationDuration={300}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function ClassActionPlan({ paperId }: { paperId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['class-action-plan', paperId],
    enabled: Boolean(paperId),
    queryFn: () => apiGet<ClassActionPlanReport>(`/teacher/papers/${paperId}/class-action-plan`),
  });

  if (isLoading) return <ReportSkeleton variant="table" />;
  if (isError || !data) {
    return (
      <p className="p-6 text-center" style={{ color: 'var(--ink-3)' }}>
        This paper has no class plan yet — nobody has sat it.
      </p>
    );
  }

  const { header, topics, footer, binCounts } = data;

  return (
    <>
      <SheetFrame id="cwy-class-action-plan">
      {/* ── Name strip ── */}
      <div
        className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3"
        style={{
          borderBottom: '1.5px solid var(--border-strong)',
          background: 'var(--paper-sunk)',
        }}
      >
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          <HeaderField label="Class / Section" value={header.gradeSection} />
          <HeaderField label="Subject" value={header.subject} />
          <HeaderField label="Paper" value={header.paperTitle} />
          <HeaderField label="Paper code" value={header.paperCode} />
          <HeaderField label="Subject teacher" value={header.subjectTeacher} />
          <HeaderField label="Class teacher" value={header.classTeacher} />
          <HeaderField label="Principal" value={header.principal} />
          <HeaderField label="Date · round" value={`${fmtDate(header.date)} · ${header.round}`} />
        </div>

        <div className="flex flex-none items-center gap-3">
          <div className="text-right">
            <div
              data-numeric=""
              className="text-xl font-extrabold leading-none"
              style={{ color: 'var(--text-strong)' }}
            >
              {data.classAveragePercent}
              <span className="text-sm font-bold" style={{ color: 'var(--ink-3)' }}>
                % class average
              </span>
            </div>
            <div className="mt-1 w-40">
              <BandRamp counts={binCounts} />
            </div>
            <div
              data-numeric=""
              className="mt-1 text-[10px] font-bold uppercase tracking-wide"
              style={{ color: 'var(--ink-3)' }}
            >
              {data.submitted} of {data.totalStudents} uploaded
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

      <StartHere title="Start here — the weakest topics on this paper" items={data.startHere} />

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
              <span className="hidden w-32 sm:block">
                <BandRamp counts={topic.binCounts} height={8} />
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
                  {COLUMNS.map((c) => (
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
                        borderRight: '1px solid var(--border-subtle)',
                      }}
                    >
                      {c.label}
                    </th>
                  ))}
                  {TEACHER_BIN_ORDER.map((bin) => (
                    <th
                      key={bin}
                      title={`${BIN_LABEL[bin]} — how many of the class landed here`}
                      className="px-1 py-2 align-bottom"
                      style={{
                        width: 46,
                        minWidth: 46,
                        background: 'var(--paper-sunk)',
                        borderBottom: '1.5px solid var(--border-strong)',
                        borderRight: '1px solid var(--border-subtle)',
                      }}
                    >
                      <span className="flex flex-col items-center gap-0.5">
                        <BinGlyph bin={DS_BIN[bin]} size={9} title={null} />
                        <span
                          className="text-[9px] font-bold uppercase tracking-tight"
                          style={{ color: binRamp(bin).text }}
                        >
                          {BIN_LABEL[bin]}
                        </span>
                      </span>
                    </th>
                  ))}
                  {TAIL.map((c, i) => (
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
                          i === TAIL.length - 1 ? undefined : '1px solid var(--border-subtle)',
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
                    background: ramp.bg,
                    borderBottom: '1px solid var(--border-subtle)',
                    borderRight: '1px solid var(--border-subtle)',
                  };
                  return (
                    <tr key={row.questionId}>
                      <td className="px-2 py-2 align-top" style={cell}>
                        <BandTag bin={row.bin} />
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
                        style={{ ...cell, color: ramp.text }}
                      >
                        {row.averagePercent}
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
                        <span
                          className="mt-1 block text-[10.5px]"
                          style={{ color: 'var(--ink-3)' }}
                        >
                          Common slip: {row.commonError.toLowerCase()}
                        </span>
                      </td>

                      {TEACHER_BIN_ORDER.map((bin) => (
                        <td key={bin} className="px-1 py-2 text-center align-top" style={cell}>
                          <Count value={row.binCounts[bin]} bin={bin} />
                        </td>
                      ))}

                      <td
                        data-numeric=""
                        className="px-1 py-2 text-center align-top font-semibold"
                        style={{
                          ...cell,
                          color: row.notAttempted ? 'var(--ink-2)' : 'var(--ink-3)',
                        }}
                      >
                        {row.notAttempted || '—'}
                      </td>

                      <td className="px-2 py-2 align-top" style={cell}>
                        <ReteachList row={row} />
                      </td>

                      <td
                        className="px-2 py-2 align-top"
                        style={{ ...cell, borderRight: undefined }}
                      >
                        <span className="flex items-start gap-2">
                          <TickBox label={`Mark ${row.action} as done`} />
                          <span
                            className="text-[11.5px] font-semibold leading-snug"
                            style={{ color: ramp.text }}
                          >
                            {row.action}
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
                  style={{ background: ramp.bg, borderTop: '1px solid var(--border-subtle)' }}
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
                        {TYPE_LABEL[row.type] ?? row.type} · {row.maxMarks} marks
                      </span>
                    </span>
                    <span
                      data-numeric=""
                      className="text-sm font-extrabold"
                      style={{ color: ramp.text }}
                    >
                      {row.averagePercent}%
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
                    {TEACHER_BIN_ORDER.filter((bin) => row.binCounts[bin] > 0).map((bin) => (
                      <span
                        key={bin}
                        className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide"
                        style={{ color: 'var(--ink-3)' }}
                      >
                        {BIN_LABEL[bin]} <Count value={row.binCounts[bin]} bin={bin} />
                      </span>
                    ))}
                    {row.notAttempted > 0 && (
                      <span
                        className="text-[10px] font-bold uppercase tracking-wide"
                        style={{ color: 'var(--ink-3)' }}
                      >
                        QNA {row.notAttempted}
                      </span>
                    )}
                  </div>

                  <p className="mt-1.5 text-[11.5px] font-semibold" style={{ color: ramp.text }}>
                    {row.action}
                  </p>
                  <div className="mt-0.5">
                    <ReteachList row={row} />
                  </div>
                </div>
              );
            })}
          </div>

          {/* ── This chapter's own totals ── */}
          <div
            className="grid grid-cols-2 sm:grid-cols-4"
            style={{
              borderTop: '1.5px solid var(--border-strong)',
              background: 'var(--paper-sunk)',
            }}
          >
            <FooterStat label="Chapter average" value={`${topic.averagePercent}%`} />
            <FooterStat
              label="Questions to re-teach"
              value={String(topic.footer.questionsToReteach)}
              tone={topic.footer.questionsToReteach ? 'var(--orange-text)' : undefined}
            />
            <FooterStat label="Peer-ready" value={String(topic.footer.peerReady)} />
            <FooterStat
              label="Not attempted"
              value={String(topic.footer.notAttempted)}
              tone={topic.footer.notAttempted ? 'var(--pink-text)' : undefined}
            />
          </div>
          <div
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5"
            style={{ borderTop: '1px solid var(--border-subtle)', background: 'var(--brand-lime-soft)' }}
          >
            <span
              className="text-[11px] font-bold uppercase tracking-[0.06em]"
              style={{ color: 'var(--brand-ink)' }}
            >
              Marks waiting for this chapter
            </span>
            <span
              data-numeric=""
              className="text-base font-extrabold leading-none"
              style={{ color: 'var(--brand-ink)' }}
            >
              {topic.footer.marksLost}
            </span>
            <span className="text-xs" style={{ color: 'var(--ink-2)' }}>
              {topic.footer.marksLostNote}
            </span>
          </div>
        </div>
      ))}

      {/* ── Overall: the whole paper, after every chapter's own report ── */}
      <div
        className="px-4 py-2.5"
        style={{
          borderTop: '1.5px solid var(--border-strong)',
          borderBottom: '1.5px solid var(--border-strong)',
          background: 'var(--slab)',
        }}
      >
        <h3
          className="text-xs font-bold uppercase tracking-[0.08em]"
          style={{ color: 'var(--text-on-forest)' }}
        >
          Overall — the whole paper
        </h3>
      </div>

      <div
        className="grid grid-cols-3 sm:grid-cols-6"
        style={{ borderTop: '1.5px solid var(--border-strong)', background: 'var(--paper-sunk)' }}
      >
        <FooterStat label="Class average" value={`${data.classAveragePercent}%`} />
        <FooterStat label="Uploaded" value={`${data.submitted}/${data.totalStudents}`} />
        <FooterStat
          label="Topics to re-teach"
          value={String(footer.topicsToReteach)}
          tone={footer.topicsToReteach ? 'var(--orange-text)' : undefined}
        />
        <FooterStat
          label="Questions to re-teach"
          value={String(footer.questionsToReteach)}
          tone={footer.questionsToReteach ? 'var(--orange-text)' : undefined}
        />
        <FooterStat label="Peer-ready" value={String(footer.peerReady)} />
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
          Marks waiting for this class
        </span>
        <span
          data-numeric=""
          className="text-xl font-extrabold leading-none"
          style={{ color: 'var(--brand-ink)' }}
        >
          {footer.marksLost}
        </span>
        <span className="text-xs" style={{ color: 'var(--ink-2)' }}>
          {footer.marksLostNote}
        </span>
      </div>

      <BandLegend actions={BAND_ACTION} order={TEACHER_BIN_ORDER} />
      </SheetFrame>

      {/* ── Graphical analysis ── */}
      <SheetFrame id="cwy-class-action-plan-chart">
        <div className="px-4 py-3" style={{ borderBottom: '1.5px solid var(--border-strong)' }}>
          <h3 className="text-sm font-bold" style={{ color: 'var(--text-strong)' }}>
            Graphical analysis
          </h3>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-3)' }}>
            How the class split across the five bands, topic by topic.
          </p>
        </div>
        <div className="px-4 py-4">
          <TopicBandChart topics={topics} />
        </div>
      </SheetFrame>
    </>
  );
}
