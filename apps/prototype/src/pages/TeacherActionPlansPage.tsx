/**
 * Analytics — two action plans, not a wall of charts.
 *
 * Shadows `@/pages/TeacherAnalyticsPage`. The product's version stacks a paper
 * picker, a class stats bar, a marks matrix, a grid of question cards, five
 * bucket tiles, a bucket drill-down and a per-student breakdown on one route —
 * seven ways of saying the same thing, none of which is the sheet the school
 * already prints and works from.
 *
 * Here the same data is two reports, on the same paper, with one toggle between
 * them:
 *
 *   • CLASS — where does this class need me, and who for;
 *   • STUDENT — one child's copy, the one that goes home after a PTM.
 *
 * The picker above them is the Progress tab's, borrowed on purpose: a paper card
 * carrying its average and its five-band ramp reads as a trend when the cards sit
 * in a row, and every point on that trend opens.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { decodeClaims } from '@/lib/auth';
import { BIN_LABEL, BIN_ORDER, binRamp } from '@/lib/bins';
import type { Board, Grade } from '@cwy/config/contracts';
import type { ClassPlanOption, StudentPlanOption } from '~/mock/actionPlans';
import { ClassActionPlan } from '~/components/ClassActionPlan';
import { StudentActionPlan } from '~/components/StudentActionPlan';
import { BandRamp, MODE_LABEL } from '~/components/ActionPlanKit';

type View = 'class' | 'student';

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** The toggle between the two plans. Two views, so two buttons, not a dropdown. */
function ViewToggle({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  return (
    <div
      className="inline-flex rounded-full p-0.5"
      style={{ background: 'var(--paper-sunk)', border: '1px solid var(--border-default)' }}
      role="tablist"
      aria-label="Which plan to read"
    >
      {(
        [
          ['class', 'Whole class'],
          ['student', 'One student'],
        ] as const
      ).map(([key, label]) => {
        const active = view === key;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(key)}
            className="rounded-full px-3.5 py-1.5 text-xs font-bold transition"
            style={{
              background: active ? 'var(--slab)' : 'transparent',
              color: active ? 'var(--text-on-forest)' : 'var(--ink-2)',
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function TeacherAnalyticsPage() {
  const claims = useMemo(() => decodeClaims(), []);
  const board = (claims?.board ?? 'CBSE') as Board;
  const grade = (claims?.grade ?? 'TEN') as Grade;

  const [view, setView] = useState<View>('class');
  const [pickedPaper, setPickedPaper] = useState<string | null>(null);
  const [pickedStudent, setPickedStudent] = useState<string | null>(null);

  const papersQuery = useQuery({
    queryKey: ['class-plans', board, grade],
    queryFn: () => apiGet<ClassPlanOption[]>(`/teacher/class-plans?board=${board}&grade=${grade}`),
  });

  const papers = papersQuery.data ?? [];
  const paperId = papers.find((p) => p.paperId === pickedPaper)?.paperId ?? papers[0]?.paperId;

  const studentsQuery = useQuery({
    queryKey: ['student-plans', paperId],
    enabled: Boolean(paperId) && view === 'student',
    queryFn: () => apiGet<StudentPlanOption[]>(`/teacher/papers/${paperId}/student-plans`),
  });

  const students = studentsQuery.data ?? [];
  const student = students.find((s) => s.studentId === pickedStudent) ?? students[0];

  // A student chosen on one paper is meaningless on the next, and silently
  // keeping the id shows the wrong child's name over the right paper's marks.
  useEffect(() => {
    setPickedStudent(null);
  }, [paperId]);

  return (
    <div className="flex w-full flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold leading-tight text-forest">Action plans</h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--ink-2)' }}>
            One paper, read two ways — where the class needs you, and what goes home with one child.
          </p>
        </div>
        <div className="flex flex-none items-center gap-2">
          <ViewToggle view={view} onChange={setView} />
          {paperId && (
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded-full px-3.5 py-2 text-xs font-bold transition"
              style={{ background: 'var(--paper-sunk)', color: 'var(--ink-2)' }}
            >
              Print plan
            </button>
          )}
        </div>
      </header>

      {papersQuery.isLoading ? (
        <div
          className="h-24 animate-pulse rounded-2xl"
          style={{ background: 'var(--surface-sunk)' }}
        />
      ) : papersQuery.isError ? (
        <p className="p-6 text-center" style={{ color: 'var(--ink-3)' }}>
          Couldn't load your papers.
        </p>
      ) : papers.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed p-10 text-center"
          style={{ borderColor: 'var(--border-strong)', background: 'var(--surface-card)' }}
        >
          <p className="font-bold" style={{ color: 'var(--text-body)' }}>
            No papers yet
          </p>
          <p className="mt-1 text-sm" style={{ color: 'var(--ink-3)' }}>
            Publish a paper and your class's plan appears here.
          </p>
        </div>
      ) : (
        <>
          {/* ── Which paper ── */}
          <section aria-label="Choose a paper">
            <h2 className="mb-2 text-sm font-bold" style={{ color: 'var(--text-body)' }}>
              Papers this class has sat
            </h2>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {papers.map((p) => {
                const active = p.paperId === paperId;
                return (
                  <button
                    key={p.paperId}
                    type="button"
                    onClick={() => setPickedPaper(p.paperId)}
                    aria-pressed={active}
                    className="flex w-48 flex-none flex-col gap-1.5 rounded-xl px-3 py-2.5 text-left transition"
                    style={{
                      background: active ? 'var(--brand-lime-soft)' : 'var(--surface-card)',
                      border: `1px solid ${active ? 'var(--brand-ink)' : 'var(--border-default)'}`,
                      boxShadow: active ? 'var(--shadow-sm)' : undefined,
                    }}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span
                        className="truncate text-[11px] font-bold uppercase tracking-wide"
                        style={{ color: 'var(--ink-3)' }}
                      >
                        {p.subject}
                      </span>
                      <span
                        data-numeric=""
                        className="flex-none text-sm font-extrabold"
                        style={{ color: 'var(--text-strong)' }}
                      >
                        {p.classAveragePercent}%
                      </span>
                    </span>

                    <span
                      className="line-clamp-2 text-[12px] font-semibold leading-snug"
                      style={{ color: 'var(--text-body)' }}
                    >
                      {p.title}
                    </span>

                    <BandRamp counts={p.binCounts} height={6} />

                    <span
                      data-numeric=""
                      className="text-[10px] font-semibold"
                      style={{ color: 'var(--ink-3)' }}
                    >
                      {MODE_LABEL[p.mode] ?? p.mode} · {fmtDate(p.date)} · {p.submitted}/
                      {p.totalStudents} in
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* ── Which child, once the plan is the student one ── */}
          {view === 'student' && paperId && (
            <section aria-label="Choose a student">
              <h2 className="mb-2 text-sm font-bold" style={{ color: 'var(--text-body)' }}>
                The class, weakest first
              </h2>
              {studentsQuery.isLoading ? (
                <div
                  className="h-16 animate-pulse rounded-xl"
                  style={{ background: 'var(--surface-sunk)' }}
                />
              ) : (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {students.map((s) => {
                    const active = s.studentId === student?.studentId;
                    const worst = BIN_ORDER.filter((b) => s.binCounts[b] > 0).at(-1) ?? 'GREEN';
                    return (
                      <button
                        key={s.studentId}
                        type="button"
                        onClick={() => setPickedStudent(s.studentId)}
                        aria-pressed={active}
                        title={BIN_ORDER.map((b) => `${BIN_LABEL[b]} ${s.binCounts[b]}`).join(', ')}
                        className="flex w-40 flex-none flex-col gap-1.5 rounded-xl px-3 py-2 text-left transition"
                        style={{
                          background: active ? 'var(--brand-lime-soft)' : 'var(--surface-card)',
                          border: `1px solid ${active ? 'var(--brand-ink)' : 'var(--border-default)'}`,
                        }}
                      >
                        <span className="flex items-baseline justify-between gap-2">
                          <span
                            className="truncate text-[12px] font-bold"
                            style={{ color: 'var(--text-strong)' }}
                          >
                            {s.studentName}
                          </span>
                          <span
                            data-numeric=""
                            className="flex-none text-[12px] font-extrabold"
                            style={{ color: binRamp(worst).text }}
                          >
                            {s.percent}%
                          </span>
                        </span>
                        <BandRamp counts={s.binCounts} height={5} />
                        <span
                          data-numeric=""
                          className="text-[10px] font-semibold"
                          style={{ color: 'var(--ink-3)' }}
                        >
                          Roll {s.rollNumber}
                          {s.submitted ? '' : ' · mid-paper'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {paperId && view === 'class' && <ClassActionPlan paperId={paperId} />}
          {paperId && view === 'student' && student && (
            <StudentActionPlan spId={student.studentPaperId} />
          )}
        </>
      )}
    </div>
  );
}
