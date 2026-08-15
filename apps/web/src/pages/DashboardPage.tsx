// (4) Student home — the "Daily Garden": streak + garden hero, one clear daily
// set, the five mastery bins as a growing harvest (sacks), and a rail with the
// daily watering goal, a Go-Green nudge and this week's best. Below the fold,
// the full concepts board + confidence timeline. Scoped to the JWT board+grade.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { decodeClaims } from '@/lib/auth';
import type { BinColor, DailyStudyPlanDTO, SubjectDTO, TaskCardDTO, TimelineTopic } from '@/types';
import { useTaskCards, studentId } from '@/hooks/useTaskCards';
import { useGarden, weekActivity, DAILY_GOAL } from '@/hooks/useGarden';
import { SubjectSwitcher } from '@/components/dashboard/SubjectSwitcher';
import { ConfidenceBandTimeline } from '@/components/dashboard/ConfidenceBandTimeline';
import { Card, Button } from '@/components/ds';
import { GardenHero, MasterySackGrid, Ring, WeekStrip, Icon } from '@/components/garden';
import { StickyQuote } from '@/components/StickyQuote';
import { MasteryBoard } from '@/components/dashboard/MasteryBoard';
import { TeacherPapersCard } from '@/components/dashboard/TeacherPapersCard';

const REFERENCE_PAPER_ID = 'paper_cbse10_mock1';


export function DashboardPage() {
  const claims = useMemo(() => decodeClaims(), []);
  const sid = studentId();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [activeSubject, setActiveSubject] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const { state: garden } = useGarden();

  const subjectsQuery = useQuery({
    queryKey: ['subjects', claims?.board, claims?.grade],
    enabled: Boolean(claims?.board && claims?.grade),
    queryFn: () => apiGet<SubjectDTO[]>(`/subjects?board=${claims!.board}&grade=${claims!.grade}`),
  });

  useEffect(() => {
    if (activeSubject) return;
    const deepLinked = searchParams.get('subject');
    const first = subjectsQuery.data?.[0]?.id ?? null;
    setActiveSubject(deepLinked ?? first);
  }, [subjectsQuery.data, searchParams, activeSubject]);

  const { data: cards, isLoading, moveToGreen, review, moveToBin, reattempt } = useTaskCards({ subjectId: activeSubject ?? undefined });

  const timelineQuery = useQuery({
    queryKey: ['timeline', sid, claims?.board, claims?.grade],
    enabled: Boolean(sid),
    queryFn: () => apiGet<TimelineTopic[]>(`/dashboard/${sid}/progress-timeline`),
  });

  const studyPlanQuery = useQuery({
    queryKey: ['study-plan', sid, claims?.board, claims?.grade],
    enabled: Boolean(sid && claims?.board && claims?.grade),
    queryFn: () => apiGet<DailyStudyPlanDTO>(`/dashboard/${sid}/study-plan?board=${claims!.board}&grade=${claims!.grade}`),
  });

  const byBin = useMemo(() => {
    const map: Record<BinColor, TaskCardDTO[]> = { GREEN: [], PURPLE: [], BLUE: [], ORANGE: [], PINK: [] };
    for (const c of cards ?? []) map[c.currentBin].push(c);
    return map;
  }, [cards]);

  const dueCount = useMemo(() => {
    const horizon = Date.now() + 24 * 3.6e6;
    return (cards ?? []).filter((c) => new Date(c.dueDate).getTime() <= horizon).length;
  }, [cards]);

  // Garden-derived display values.
  const wateredPct = Math.min(100, Math.round((garden.todayXP / DAILY_GOAL) * 100));
  const week = weekActivity(garden);
  const greenCount = byBin.GREEN.length;
  const blueReady = byBin.BLUE.length;
  const totalCards = (cards ?? []).length;
  const pctGrown = totalCards > 0 ? Math.round((greenCount / totalCards) * 100) : 0;
  const firstName = claims?.name?.split(' ')[0] || claims?.email?.split('@')[0] || 'there';
  // Today's set = the real personalized study plan (src/jobs/studyPlan.ts)
  // when it's loaded; a sane placeholder while it's still fetching/missing so
  // the card never looks broken.
  const studyPlan = studyPlanQuery.data;
  const setSize = studyPlan ? studyPlan.items.length : Math.max(dueCount, 8);
  const setMinutes = studyPlan ? Math.round(studyPlan.estTotalSeconds / 60) : Math.round(setSize * 1.5);

  const startExam = useMutation({
    mutationFn: () => apiPost<{ id: string }>('/student-papers', { paperId: REFERENCE_PAPER_ID }),
    onSuccess: (sp) => navigate(`/exam/${sp.id}`),
  });

  return (
    <div className="flex flex-col gap-5">
      {/* ── Context strip ── */}
      {/* Streak + notifications now live in GardenShell's persistent top strip;
          this keeps only page-specific context. */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-forest">Today</h1>
          <p className="text-sm text-ink-soft">Water your garden — clear today’s set to grow.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold"
          style={{ background: 'var(--blue-bg)', color: 'var(--blue-text)', border: '1px solid var(--blue-fill)' }}>
          <Icon name="droplet" size={14} /> <span data-numeric="">{dueCount}</span> due
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        {/* ── Main column ── */}
        <div className="flex flex-col gap-5">
          {/* Garden hero */}
          <GardenHero
            name={firstName}
            pctGrown={pctGrown}
            masteredCount={greenCount}
            totalCount={totalCards}
            wateredToday={garden.todayXP}
            wateredGoal={DAILY_GOAL}
          />

          {/* Today's set (the real personalized study plan from
              src/jobs/studyPlan.ts when loaded, ranked reviews-due-today
              first, then weakest topics) + a "What's growing" summary of the
              five mastery sacks. */}
          <div className="flex flex-col gap-4 lg:flex-row">
            <div className="relative flex-1 overflow-hidden rounded-[22px] p-6" style={{ background: 'var(--brand-forest)' }}>
              <div className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--brand-lime)' }}>
                Today's set
              </div>
              <div className="mt-2 text-[24px] font-extrabold leading-tight text-white">Water {setSize} cards</div>
              <div className="mt-1 text-[13.5px] font-medium" style={{ color: '#b9d197' }} data-numeric="">
                {studyPlan && studyPlan.focusTopics.length > 0 ? studyPlan.focusTopics.join(' · ') : 'Mixed review'} · ~{setMinutes} min
              </div>
              <div className="mt-5">
                <Button
                  variant="accent"
                  onClick={() => startExam.mutate()}
                  disabled={startExam.isPending}
                  iconLeft={<Icon name="droplet" size={15} />}
                >
                  {startExam.isPending ? 'Starting…' : 'Start watering'}
                </Button>
                {startExam.isError && (
                  <p className="mt-2 text-xs" style={{ color: 'var(--pink-fill)' }}>Couldn’t start. Please try again.</p>
                )}
              </div>
            </div>
            <Card style={{ flex: 1.4 }} title="What's growing">
              <MasterySackGrid byBin={byBin} />
            </Card>
          </div>

          {/* Past papers shortcut */}
          <Card style={{ padding: '14px' }}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[14px] font-bold text-ink">Past board papers</div>
                <div className="text-xs text-ink-soft">Sit a full year's paper (2005–2024) under real conditions.</div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => navigate('/papers')}
                iconLeft={<Icon name="file-text" size={13} />}>Browse years</Button>
            </div>
          </Card>

          {/* Papers published by teachers for this board+grade (by subject). */}
          <TeacherPapersCard />

          {/* The five sacks — the one bucket UI: bifurcated around the Blue
              line, each expandable to Practice/Theory/Scaffold/Video/AI Tutor
              tabs, drag a card onto another sack to move it (dropping on a
              BETTER sack opens the one-click reattempt instead of a free
              self-report — see TaskCard.tsx). */}
          <Card title="Your 5 sacks" hint="drag a card to a better sack once you've proven it" info="fiveSacks">
            <SubjectSwitcher
              subjects={subjectsQuery.data ?? []}
              activeId={activeSubject}
              onSelect={setActiveSubject}
              loading={subjectsQuery.isLoading}
            />
            <div className="mt-3">
              <MasteryBoard
                byBin={byBin}
                loading={isLoading}
                dragging={dragging}
                onMoveToGreen={(cardId) => moveToGreen.mutateAsync(cardId)}
                onMoveToBin={(cardId, targetBin) => moveToBin.mutateAsync({ cardId, targetBin })}
                onReview={(cardId, recalled) => review.mutate({ cardId, recalled })}
                onReattempt={(cardId, selectedIdx) => reattempt.mutateAsync({ cardId, selectedIdx })}
                onDragActive={setDragging}
              />
            </div>
          </Card>
        </div>

        {/* ── Rail ── */}
        <div className="flex flex-col gap-4">
          <Card>
            <div className="flex flex-col items-center text-center">
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-faint">Daily watering goal</div>
              <div className="mt-2"><Ring pct={wateredPct} big={String(garden.todayXP)} sm={`of ${DAILY_GOAL}`} tone="amber" /></div>
              <div className="mt-1.5 text-xs text-ink-faint" data-numeric="">{garden.todayXP} of {DAILY_GOAL} XP today</div>
            </div>
          </Card>

          <Card title="This week">
            <WeekStrip active={week} />
          </Card>

          {/* Today's nudge — square tile, right under the watering goal, next
              to the Garden hero card in the grid's first row. */}
          <StickyQuote progress={{ streak: garden.streak, dueCount, greenCount }} />

          <Card title="Go-Green nudge" info="goGreen">
            <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-paper px-3 py-2">
              <span className="text-sm text-ink-soft">
                {blueReady > 0 ? `${blueReady} Blue card${blueReady > 1 ? 's are' : ' is'} one step from Green` : 'No cards waiting — nice and tidy'}
              </span>
              {blueReady > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold"
                  style={{ background: 'var(--blue-bg)', color: 'var(--blue-text)' }}>
                  <Icon name="arrow-up" size={12} /> <span data-numeric="">{blueReady}</span>
                </span>
              )}
            </div>
          </Card>

          <Card title="This week’s best" info="weeksBest">
            <div className="flex items-center justify-between">
              <span className="text-sm text-ink-soft">Concepts grown to Green</span>
              <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold"
                style={{ background: 'var(--green-bg)', color: 'var(--green-text)' }}>
                <Icon name="sprout" size={12} /> <span data-numeric="">{greenCount}</span>
              </span>
            </div>
          </Card>
        </div>
      </div>

      <Card title="Confidence timeline" info="confidenceTimeline">
        {timelineQuery.isLoading ? (
          <div className="h-44 animate-pulse rounded-lg bg-slate-100" />
        ) : (
          <ConfidenceBandTimeline topics={timelineQuery.data ?? []} />
        )}
      </Card>
    </div>
  );
}
