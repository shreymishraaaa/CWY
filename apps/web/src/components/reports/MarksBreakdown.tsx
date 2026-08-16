// (5) Tab 1 — Marks Breakdown: a Daily-Garden "set complete" celebration
// (streak kept + a new leaf), a score hero, the 5-sack mastery distribution
// (clickable into a bucket drill-down), lost-marks, and an improvement note.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { apiGet } from '@/lib/api';
import { BIN_FILL } from '@/lib/bins';
import { recordWatering, readGarden, DAILY_GOAL } from '@/hooks/useGarden';
import type { BinColor, MarksBreakdownReport } from '@/types';
import { ReportHeaderBar } from '@/components/reports/ReportHeaderBar';
import { ReportSkeleton } from '@/components/reports/ReportSkeleton';
import { MasteryDistribution, useQuestionWiseReport } from '@/components/reports/MasteryDistribution';
import { BucketDrillDown } from '@/components/reports/BucketDrillDown';
import { Card, MetricCard, Button } from '@/components/ds';
import { Sprouty, Icon } from '@/components/garden';

export function MarksBreakdown({ spId }: { spId: string }) {
  const navigate = useNavigate();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['report', spId, 'marks-breakdown'],
    queryFn: () => apiGet<MarksBreakdownReport>(`/reports/${spId}/marks-breakdown`),
  });
  const questionWise = useQuestionWiseReport(spId);
  const [selectedBin, setSelectedBin] = useState<BinColor | null>(null);

  // Completing a set waters the garden once (advances streak + daily XP).
  const [streak, setStreak] = useState<number | null>(null);
  const [xpEarned, setXpEarned] = useState<number | null>(null);
  useEffect(() => {
    if (!data) return;
    const flag = `cwy_watered_${spId}`;
    const xp = Math.round((data.percentage / 100) * DAILY_GOAL);
    if (sessionStorage.getItem(flag)) { setStreak(readGarden().streak); setXpEarned(0); return; }
    sessionStorage.setItem(flag, '1');
    setStreak(recordWatering(xp).streak);
    setXpEarned(xp);
  }, [data, spId]);

  if (isLoading) return <ReportSkeleton variant="marks" />;
  if (isError || !data) return <p className="p-6 text-center text-ink-soft">Couldn't load this report.</p>;

  const maxLost = Math.max(1, ...data.lostMarksBreakdown.topLostTopics.map((t) => t.lost));
  const scoreTone = data.percentage >= 75 ? 'good' : data.percentage >= 40 ? 'warn' : 'danger';
  const scoreLabel = data.percentage >= 75 ? 'GREAT TEST' : data.percentage >= 40 ? 'GOOD TEST' : 'KEEP GOING';
  const shownStreak = streak ?? readGarden().streak;

  // Score ring geometry (same r=52/circumference math as the DS Ring component).
  const r = 52;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - Math.max(0, Math.min(100, data.percentage)) / 100);

  return (
    <div className="flex flex-col gap-4">
      <ReportHeaderBar header={data.header} />

      {/* Daily-Garden "set complete" — streak kept + a new leaf grew. */}
      <div className="flex items-center gap-3 rounded-lg p-4" style={{ background: 'var(--green-bg)', border: '1.5px solid var(--green-border)' }}>
        <Sprouty stage={3} size={56} />
        <div className="flex-1">
          <h3 className="text-base font-extrabold" style={{ color: 'var(--green-text)' }}>
            {shownStreak > 0 ? `Streak kept — ${shownStreak} day${shownStreak > 1 ? 's' : ''} · a new leaf grew!` : 'Set complete · a new leaf grew!'}
          </h3>
          <p className="text-sm" style={{ color: 'var(--green-text)' }}>Daily goal watered · your garden is thriving</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold"
          style={{ background: 'var(--orange-bg)', color: '#BA5A17' }}>
          <Icon name="flame" size={15} /> <span data-numeric="">{shownStreak}</span>
        </span>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row">
        {/* Score hero */}
        <div
          className="relative flex flex-1 flex-col items-center justify-center overflow-hidden rounded-[22px] p-7 text-white"
          style={{ background: 'var(--brand-forest)' }}
        >
          <div className="relative" style={{ width: 160, height: 160 }}>
            <svg viewBox="0 0 120 120" style={{ width: 160, height: 160, transform: 'rotate(-90deg)' }}>
              <circle cx={60} cy={60} r={r} fill="none" stroke="rgba(255,255,255,.14)" strokeWidth={10} />
              <circle
                cx={60} cy={60} r={r} fill="none" stroke="var(--brand-lime)" strokeWidth={10} strokeLinecap="round"
                style={{ strokeDasharray: c, strokeDashoffset: offset }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-[36px] font-extrabold leading-none" data-numeric="">
                {data.totalEarned}
                <span className="text-lg" style={{ color: '#7fa557' }}>/{data.totalPossible}</span>
              </span>
              <span className="mt-1 text-[11px] font-bold tracking-wide" style={{ color: '#b9d197' }} data-numeric="">
                {data.percentage}% · {scoreLabel}
              </span>
            </div>
          </div>
        </div>

        {/* Stats + mastery distribution */}
        <div className="flex flex-col gap-4" style={{ flex: 1.6 }}>
          <div className="grid grid-cols-2 gap-3">
            <MetricCard label="Final marks" value={`${data.totalEarned} / ${data.totalPossible}`} />
            <MetricCard label="Score" value={`${data.percentage}%`} tone={scoreTone} />
          </div>
          <Card title="How you knew them" hint="click any sack to see its questions">
            {selectedBin ? (
              <BucketDrillDown bin={selectedBin} rows={questionWise.data?.rows ?? []} onBack={() => setSelectedBin(null)} />
            ) : (
              <MasteryDistribution spId={spId} onSelectBin={setSelectedBin} />
            )}
          </Card>
        </div>
      </div>

      {/* Lost marks per topic. */}
      <Card title="Where you lost marks">
        {data.lostMarksBreakdown.topLostTopics.length === 0 ? (
          <p className="text-sm text-ink-soft">No marks lost — outstanding!</p>
        ) : (
          <div className="space-y-2">
            {data.lostMarksBreakdown.topLostTopics.map((t) => (
              <div key={t.topicId}>
                <div className="mb-0.5 flex justify-between text-xs text-ink-soft">
                  <span className="truncate">{t.name}</span>
                  <span data-numeric="" className="font-semibold text-danger">−{t.lost}</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-paper-sunk">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${(t.lost / maxLost) * 100}%`, backgroundColor: BIN_FILL.ORANGE }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Improvement note. */}
      <div
        className="rounded-lg p-4"
        style={{ background: 'var(--orange-bg)', border: '1px solid var(--orange-border)' }}
      >
        <p className="text-sm font-semibold" style={{ color: 'var(--orange-text)' }}>💡 {data.improvementNote}</p>
      </div>

      {xpEarned ? (
        <p className="text-center text-xs font-semibold" style={{ color: 'var(--ink-3)' }} data-numeric="">
          +{xpEarned} Garden XP
        </p>
      ) : null}

      <Button onClick={() => navigate('/practice/cards')} style={{ width: '100%' }}>
        Review your task cards →
      </Button>
    </div>
  );
}
