// Garden hero — the CWY Design System Home banner: a sky-to-grass scene with
// the daily greeting, the watering ring, and five sack-colored plants growing
// out of the soil. The plants are illustrative (not 1:1 with bin counts) —
// real counts live in MasterySackGrid, rendered just below this.
import { Ring } from './Ring';

const PLANT_COLORS = [
  'var(--green-border)',
  'var(--purple-border)',
  'var(--blue-border)',
  'var(--orange-border)',
  'var(--pink-border)',
];

function greetingWord(): string {
  const h = new Date().getHours();
  if (h < 12) return 'morning';
  if (h < 17) return 'afternoon';
  return 'evening';
}

function Plant({ x, color, height, fruit }: { x: number; color: string; height: number; fruit: boolean }) {
  return (
    <g transform={`translate(${x},96)`}>
      <path d={`M0 0 L0 ${-height}`} stroke="var(--green-border)" strokeWidth={3} strokeLinecap="round" />
      <path d={`M0 ${-height * 0.55} q -12 -4 -16 -14 q 12 0 16 10 Z`} fill={color} fillOpacity={0.85} />
      <path d={`M0 ${-height * 0.8} q 12 -4 16 -14 q -12 0 -16 10 Z`} fill={color} fillOpacity={0.85} />
      {fruit ? (
        <circle cx={0} cy={-height - 4} r={6} fill={color} />
      ) : (
        <circle cx={0} cy={-height} r={3.4} fill={color} fillOpacity={0.5} />
      )}
    </g>
  );
}

export interface GardenHeroProps {
  /** First name (or a safe fallback) to greet the student by. */
  name: string;
  /** 0–100, overall garden growth (e.g. mastered / total cards). */
  pctGrown: number;
  masteredCount: number;
  totalCount: number;
  wateredToday: number;
  wateredGoal: number;
}

export function GardenHero({ name, pctGrown, masteredCount, totalCount, wateredToday, wateredGoal }: GardenHeroProps) {
  const wateredPct = wateredGoal > 0 ? Math.min(100, Math.round((wateredToday / wateredGoal) * 100)) : 0;
  const toGo = Math.max(0, wateredGoal - wateredToday);

  return (
    <div
      className="relative overflow-hidden rounded-[24px]"
      style={{ height: 240, background: 'linear-gradient(#a9d4e8,#cfe9d6 58%,#bfe0a8 58%)' }}
    >
      {/* Greeting panel */}
      <div
        className="absolute left-5 top-5 z-10 max-w-[420px] rounded-2xl px-5 py-4"
        style={{ background: 'rgba(247,246,242,.76)', backdropFilter: 'blur(7px)' }}
      >
        <div className="text-[13px] font-bold tracking-wide" style={{ color: 'var(--green-text)' }}>
          YOUR GARDEN
        </div>
        <div className="mt-0.5 text-[26px] font-extrabold tracking-tight sm:text-[30px]" style={{ color: 'var(--brand-forest-900)' }}>
          Good {greetingWord()}, {name}
        </div>
        <div className="mt-1 text-sm font-semibold" style={{ color: 'var(--green-text)' }}>
          {pctGrown}% grown · {masteredCount} of {totalCount} cards fully mastered
        </div>
      </div>

      {/* Watering ring chip */}
      <div
        className="absolute right-5 top-5 z-10 hidden items-center gap-3 rounded-2xl px-4 py-3 sm:flex"
        style={{ background: 'rgba(255,255,255,.84)', backdropFilter: 'blur(5px)' }}
      >
        <Ring pct={wateredPct} big={String(wateredToday)} sm={`of ${wateredGoal}`} tone="good" size={54} />
        <div>
          <div className="text-[15px] font-extrabold text-ink">
            Watered {wateredToday}/{wateredGoal}
          </div>
          <div className="text-[12.5px] font-semibold" style={{ color: 'var(--ink-2)' }}>
            {toGo > 0 ? `${toGo} to go today` : 'All watered today 🎉'}
          </div>
        </div>
      </div>

      {/* Garden scene */}
      <svg
        viewBox="0 0 430 160"
        preserveAspectRatio="xMidYMax slice"
        className="absolute inset-x-0 bottom-0"
        style={{ width: '100%', height: '68%' }}
        aria-hidden="true"
      >
        <circle cx={40} cy={30} r={20} fill="#f7d774" fillOpacity={0.8} />
        <path d="M0 118 Q160 96 320 118 L320 150 L0 150 Z" fill="#8a6440" />
        <path d="M0 122 Q160 104 320 122 L320 150 L0 150 Z" fill="#6f4e30" />
        <Plant x={55} color={PLANT_COLORS[0]} height={58} fruit />
        <Plant x={110} color={PLANT_COLORS[1]} height={44} fruit />
        <Plant x={165} color={PLANT_COLORS[2]} height={34} fruit={false} />
        <Plant x={218} color={PLANT_COLORS[3]} height={24} fruit={false} />
        <Plant x={268} color={PLANT_COLORS[4]} height={14} fruit={false} />
      </svg>
    </div>
  );
}
