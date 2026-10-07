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
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { decodeClaims } from '@/lib/auth';
import { BIN_LABEL, BIN_ORDER, binRamp } from '@/lib/bins';
import type { Board, Grade } from '@cwy/config/contracts';
import type { HomeworkDraft } from '~/mock/homework';
import type { ClassPlanOption, StudentPlanOption } from '~/mock/actionPlans';
import { ClassActionPlan } from '~/components/ClassActionPlan';
import { StudentProgress } from '~/components/StudentProgress';
import { BandRamp, MODE_LABEL } from '~/components/ActionPlanKit';
import { HomeworkPanel } from '~/components/HomeworkPanel';
import { PeerPairs } from '~/components/PeerPairs';
import { RepeatStrugglers } from '~/components/RepeatStrugglers';

type View = 'class' | 'student';

interface ReadingScope {
  isClassTeacher: boolean;
  classroomNames: string[];
  subjectNames: string[];
  /** A class teacher, a school admin, or a workspace with no classrooms to scope by. */
  readsEverySubject: boolean;
}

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
  // "View analytics" on a paper lands here as `?paperId=` — open that one.
  const [searchParams] = useSearchParams();
  const [pickedPaper, setPickedPaper] = useState<string | null>(() => searchParams.get('paperId'));
  const [pickedStudent, setPickedStudent] = useState<string | null>(null);
  const [previews, setPreviews] = useState<HomeworkDraft[] | null>(null);

  // What this teacher may open. A class teacher answers for the whole class, so
  // they read every subject taught in their room; everyone else reads the
  // subjects they actually hold there.
  const scopeQuery = useQuery({
    queryKey: ['reading-scope', board, grade],
    queryFn: () => apiGet<ReadingScope>(`/teacher/reading-scope?board=${board}&grade=${grade}`),
  });
  const scope = scopeQuery.data;

  const papersQuery = useQuery({
    queryKey: ['class-plans', board, grade],
    queryFn: () => apiGet<ClassPlanOption[]>(`/teacher/class-plans?board=${board}&grade=${grade}`),
  });

  const papers = papersQuery.data ?? [];
  const paperId = papers.find((p) => p.paperId === pickedPaper)?.paperId ?? papers[0]?.paperId;

  // Loaded for both views: the student picker needs it, and so does the homework
  // panel on the class view, which is handed student ids and nothing else.
  const studentsQuery = useQuery({
    queryKey: ['student-plans', paperId],
    enabled: Boolean(paperId),
    queryFn: () => apiGet<StudentPlanOption[]>(`/teacher/papers/${paperId}/student-plans`),
  });

  const students = studentsQuery.data ?? [];
  const student = students.find((s) => s.studentId === pickedStudent) ?? students[0];

  const nameById = useMemo(
    () => new Map(students.map((s) => [s.studentId, s.studentName])),
    [students],
  );

  const studentViewRef = useRef<HTMLDivElement>(null);
  const activeCardRef = useRef<HTMLButtonElement>(null);
  /** Set only by a name click, so using the tabs never yanks the page about. */
  const scrollToStudent = useRef(false);

  /** Every name on this page opens that child's own report. */
  const openStudent = (studentId: string) => {
    setPickedStudent(studentId);
    setView('student');
    scrollToStudent.current = true;
  };

  // The names being clicked sit a long way down — the re-teach column, the
  // strugglers panel, the pair list. Switching the tab at the top of the page
  // without moving left the teacher looking at whatever had taken the place of
  // the thing they just clicked.
  useEffect(() => {
    if (view !== 'student' || !scrollToStudent.current) return;
    scrollToStudent.current = false;
    studentViewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // `nearest` vertically, so bringing the card into the strip does not fight
    // the page scroll above.
    activeCardRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'center',
    });
  }, [view, pickedStudent]);

  const homework = useMutation({
    mutationFn: () => apiPost<HomeworkDraft[]>('/teacher/homework/generate', { paperId }),
    onSuccess: (data) => setPreviews(data),
  });

  // A student chosen on one paper is meaningless on the next, and silently
  // keeping the id shows the wrong child's name over the right paper's marks.
  // Homework is per paper for the same reason.
  useEffect(() => {
    setPickedStudent(null);
    setPreviews(null);
  }, [paperId]);

  return (
    <div className="flex w-full flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold leading-tight text-forest">Action plans</h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--ink-2)' }}>
            Assessment for learning — one paper, read two ways: where the class needs you, and what
            goes home with one child.
          </p>
          {/* Say the scope out loud. A subject teacher who cannot find Science
              needs to know it is not theirs to read, rather than wondering why
              the papers are missing. */}
          {scope && (
            <p className="mt-1.5 text-xs font-semibold" style={{ color: 'var(--ink-3)' }}>
              {scope.isClassTeacher
                ? `Class teacher · ${scope.classroomNames.join(', ')} — every subject in your class`
                : scope.readsEverySubject
                  ? 'Reading every subject in this cohort'
                  : `Reading ${scope.subjectNames.join(', ')} only — your subject${scope.subjectNames.length === 1 ? '' : 's'} in this class`}
            </p>
          )}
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
            <section aria-label="Choose a student" ref={studentViewRef}>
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
                        // The strip is weakest-first and scrolls sideways, so a
                        // child opened by name from the sheet is usually off the
                        // right-hand edge — leaving the teacher unable to see
                        // whose report they are now reading.
                        ref={active ? activeCardRef : undefined}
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

          {paperId && view === 'class' && (
            <>
              <ClassActionPlan paperId={paperId} onOpenStudent={openStudent} />

              {/* What the teacher DOES with the sheet above: who teaches whom, and
                  what goes home tonight. Screen-only — the print rules show the
                  sheet and nothing else, which is right; these are working tools,
                  not part of the report a school files. */}
              <section aria-label="Plan the follow-up" className="flex flex-col gap-3">
                <div>
                  <h2 className="text-sm font-bold" style={{ color: 'var(--text-body)' }}>
                    Plan the follow-up
                  </h2>
                  <p className="text-xs" style={{ color: 'var(--ink-3)' }}>
                    Reflective practice — what the sheet above changes about next week: who is
                    stuck, who can teach whom, and what goes home tonight.
                  </p>
                </div>

                <RepeatStrugglers board={board} grade={grade} onOpenStudent={openStudent} />

                <PeerPairs paperId={paperId} onOpenStudent={openStudent} />

                {previews ? (
                  <HomeworkPanel
                    previews={previews}
                    nameFor={(id) => nameById.get(id) ?? 'Unknown student'}
                  />
                ) : (
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4"
                    style={{
                      background: 'var(--surface-card)',
                      border: '1px solid var(--border-default)',
                    }}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold" style={{ color: 'var(--text-body)' }}>
                        Bucket homework
                      </p>
                      <p className="text-xs" style={{ color: 'var(--ink-3)' }}>
                        One list per student, built from the band each question landed in.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => homework.mutate()}
                      disabled={homework.isPending}
                      className="flex-none rounded-full px-4 py-2 text-xs font-bold text-white transition disabled:opacity-40"
                      style={{ background: 'var(--brand-forest)' }}
                    >
                      {homework.isPending ? 'Building…' : 'Generate homework'}
                    </button>
                  </div>
                )}

                {homework.isError && (
                  <p className="text-sm" style={{ color: 'var(--danger)' }}>
                    Couldn't build the homework for this paper.
                  </p>
                )}
              </section>
            </>
          )}
          {paperId && view === 'student' && student && (
            // The term report was direct-URL only — the closest thing to the
            // cumulative student report the client asked for, and nothing
            // linked to it. It belongs beside the child it describes.
            <Link
              to={`/teacher/ptm/${student.studentId}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 no-underline"
              style={{ background: 'var(--paper-sunk)', border: '1px solid var(--border-default)' }}
            >
              <span className="text-sm font-bold" style={{ color: 'var(--text-body)' }}>
                {student.studentName}’s term report
                <span className="ml-2 text-xs font-normal" style={{ color: 'var(--ink-3)' }}>
                  every paper this term, pressure points, for the parents’ evening
                </span>
              </span>
              <span className="text-xs font-bold" style={{ color: 'var(--brand-ink)' }}>
                Open →
              </span>
            </Link>
          )}
          {paperId && view === 'student' && student && (
            <StudentProgress
              // Deliberately the child's whole progress, not just this paper:
              // the sheet a teacher discusses at a PTM is the one the child is
              // already reading, down to the band order. Scoped to the subjects
              // this teacher may open — a class teacher gets all of them.
              key={student.studentId}
              studentId={student.studentId}
              possessive={`${student.studentName.split(' ')[0]}’s`}
              onlySubjects={scope?.readsEverySubject ? undefined : scope?.subjectNames}
              emptyNote="Nothing submitted yet."
            />
          )}
        </>
      )}
    </div>
  );
}
