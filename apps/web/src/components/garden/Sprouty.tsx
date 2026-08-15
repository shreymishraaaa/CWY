// Sprouty — the CWY garden mascot plant. Four growth stages (0–3) mapped from
// the student's momentum. Ported from the Daily Garden wireframe; uses the
// real mastery-bin / brand CSS variables so it matches the design system.

export type PlantStage = 0 | 1 | 2 | 3;

export function Sprouty({ stage = 1, size = 122 }: { stage?: PlantStage; size?: number }) {
  const stemTopY = stage < 2 ? 64 : 50;
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" aria-label={`Sprouty, growth stage ${stage}`} role="img">
      {/* shadow + pot */}
      <ellipse cx="48" cy="84" rx="26" ry="7" fill="var(--paper-sunk)" />
      <path d="M34 84 L38 70 H58 L62 84 Z" fill="var(--orange-bg)" stroke="var(--orange-border)" strokeWidth="2" />
      {/* stem */}
      <line x1="48" y1="70" x2="48" y2={stemTopY} stroke="var(--green-border)" strokeWidth="3" strokeLinecap="round" />

      {/* leaves grow with the stage */}
      {stage >= 1 && (
        <path d="M48 64 C40 56 30 58 30 50 C40 50 46 56 48 62 Z" fill="var(--green-fill)" stroke="var(--green-border)" strokeWidth="2" />
      )}
      {stage >= 2 && (
        <>
          <path d="M48 60 C40 52 30 54 30 46 C40 46 46 52 48 58 Z" fill="var(--green-fill)" stroke="var(--green-border)" strokeWidth="2" />
          <path d="M48 56 C56 48 66 50 66 42 C56 42 50 48 48 54 Z" fill="var(--green-fill)" stroke="var(--green-border)" strokeWidth="2" />
        </>
      )}
      {stage >= 3 && (
        <>
          <circle cx="48" cy="30" r="11" fill="var(--brand-lime)" stroke="var(--green-border)" strokeWidth="2" />
          <circle cx="44" cy="28" r="2" fill="var(--green-deep)" />
          <circle cx="52" cy="28" r="2" fill="var(--green-deep)" />
          <path d="M44 34 Q48 38 52 34" stroke="var(--green-deep)" strokeWidth="2" fill="none" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

/** Map momentum (streak days) to a plant growth stage. */
export function stageFromStreak(streak: number): PlantStage {
  if (streak >= 8) return 3;
  if (streak >= 4) return 2;
  if (streak >= 1) return 1;
  return 0;
}
