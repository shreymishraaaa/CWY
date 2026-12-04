import { QUOTES, type Quote, type QuoteTone } from '@/content/quotes';

export interface QuoteProgress {
  streak: number;
  dueCount: number;
  greenCount: number;
}

const RECENT_KEY = 'cwy_recent_quotes';
const RECENT_MAX = 24;

function readRecent(): number[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'number') : [];
  } catch {
    return [];
  }
}

function pushRecent(idx: number): void {
  const r = readRecent().filter((i) => i !== idx);
  r.push(idx);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(r.slice(-RECENT_MAX)));
  } catch {}
}

function preferredTones(p: QuoteProgress): QuoteTone[] {
  if (p.streak === 0) return ['start', 'growth', 'consistency'];
  if (p.dueCount >= 12) return ['practice', 'consistency', 'resilience', 'exam'];
  if (p.greenCount >= 5) return ['confidence', 'improvement', 'exam'];
  if (p.streak >= 7) return ['confidence', 'consistency', 'growth'];
  return ['growth', 'improvement', 'exam', 'resilience', 'practice'];
}

export function pickQuoteIndex(p: QuoteProgress): number {
  const tones = preferredTones(p);
  const recent = new Set(readRecent());
  const indexed = QUOTES.map((q, i) => ({ q, i }));
  const toneMatched = indexed.filter(({ q }) => q.tones.some((t) => tones.includes(t)));
  const base = toneMatched.length ? toneMatched : indexed;
  const fresh = base.filter(({ i }) => !recent.has(i));
  const pool = fresh.length ? fresh : base;
  const chosen = pool[Math.floor(Math.random() * pool.length)].i;
  pushRecent(chosen);
  return chosen;
}

export function quoteAt(index: number): Quote {
  return QUOTES[index] ?? QUOTES[0];
}
