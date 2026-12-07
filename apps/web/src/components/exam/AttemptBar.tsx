import type { AttemptJourney } from '@/types';

interface AttemptBarProps {
  attemptIndex: number;
  scaffold?: boolean;
  helping?: boolean;
  journey?: AttemptJourney;
}

const SUBTITLE: Record<AttemptJourney, Record<number, string>> = {
  SAME_QUESTION: {
    1: 'Give it your best shot',
    2: 'Hints unlocked',
    3: 'Video and theory unlocked',
  },
  SIMILAR_QUESTIONS: {
    1: 'Give it your best shot',
    2: 'A similar question — use the tip above',
    3: 'One more similar question — use the theory above',
  },
};

const HELP_SUBTITLE: Record<number, string> = {
  1: 'Tips unlocked',
  2: 'Theory, examples and explanation unlocked',
};

export function AttemptBar({
  attemptIndex,
  scaffold = false,
  helping = false,
  journey = 'SAME_QUESTION',
}: AttemptBarProps) {
  const subtitle = scaffold
    ? 'Scaffolding unlocked'
    : helping
      ? (HELP_SUBTITLE[attemptIndex] ?? '')
      : (SUBTITLE[journey][attemptIndex] ?? '');
  return (
    <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
      <span className="text-sm font-semibold text-ink">
        Attempt {attemptIndex} of 3
        <span className="ml-2 font-normal text-slate-500">— {subtitle}</span>
      </span>
      <div className="flex gap-1" aria-hidden>
        {[1, 2, 3].map((n) => (
          <span
            key={n}
            className={`h-1.5 w-6 rounded-full ${n <= attemptIndex ? 'bg-slate-800' : 'bg-slate-200'}`}
          />
        ))}
      </div>
    </div>
  );
}
