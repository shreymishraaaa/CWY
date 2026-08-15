/**
 * MVP scope constants and label dictionaries.
 *
 * These deliberately avoid importing `@prisma/client` so that `@cwy/config`
 * stays at the very bottom of the dependency graph and can be consumed by the
 * browser bundle through the `./contracts` entry point.
 */

export const BOARDS = ['ICSE', 'CBSE'] as const;
export const GRADES = ['TEN', 'TWELVE'] as const;

export type Board = (typeof BOARDS)[number];
export type Grade = (typeof GRADES)[number];

export const BIN_COLORS = ['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK'] as const;
export type BinColor = (typeof BIN_COLORS)[number];

export const ROLES = ['STUDENT', 'TEACHER', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];

/** Human-readable grade label, used in prompts and report headings. */
export const GRADE_LABEL: Record<Grade, string> = {
  TEN: '10',
  TWELVE: '12',
};

// ── Teacher subject binding ──────────────────────────────────────────────────
//
// A teacher account is bound to exactly one subject. Under Keycloak this was a
// user attribute; it is now a column on the Better Auth `user` table. The value
// resolves to a canonical `Subject.name` rather than an id, because Subject rows
// are unique per (name, board, grade) and the concrete row is looked up at
// use-time from the name plus the board/grade in play.

/** Slug → canonical `Subject.name`. Accepts common variants by convention. */
export const SUBJECT_SLUGS: Record<string, string> = {
  maths: 'Mathematics',
  math: 'Mathematics',
  mathematics: 'Mathematics',
  physics: 'Physics',
  chemistry: 'Chemistry',
  biology: 'Biology',
  bio: 'Biology',
  ai: 'AI',
  cs: 'Computer Science',
  'computer-science': 'Computer Science',
  computerscience: 'Computer Science',
  science: 'Science',
};

/** Every canonical subject name the platform supports. */
export const SUBJECT_NAMES: string[] = [...new Set(Object.values(SUBJECT_SLUGS))];

/**
 * Resolve a stored teacher subject to the canonical subject name
 * (e.g. "maths" → "Mathematics").
 *
 * Load-bearing, not cosmetic: teacher scoping looks the value up as
 * `Subject.name`, so a raw slug fails with "Subject is not available for that
 * board/grade" and locks the teacher out of their own content. Accepts either a
 * slug or an already-canonical name, since whoever provisions the account will
 * reasonably type either.
 */
export function subjectFromSlug(value: string | undefined | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const bySlug = SUBJECT_SLUGS[trimmed.toLowerCase()];
  if (bySlug) return bySlug;

  const canonical = SUBJECT_NAMES.find((name) => name.toLowerCase() === trimmed.toLowerCase());
  return canonical ?? null;
}

/**
 * Normalize free-text school names into a stable, comparable slug.
 *
 * Schools are not a bounded catalogue like subjects — any school can sign up —
 * so there is no dictionary to validate against, only normalization. A
 * teacher's school controls who can discover their uploaded content, so it is
 * set administratively; a student's school only narrows what that student
 * themselves sees, so it is self-reported at onboarding.
 */
export function slugifySchool(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug.slice(0, 80) : null;
}

// ── Timezone helpers ────────────────────────────────────────────────────────
//
// The product is India-only, and streaks, daily study plans and notification
// dedupe keys all pivot on the IST calendar day. The old codebase had two
// divergent implementations of this (Intl-based in routes/garden.ts, offset
// arithmetic in jobs/studyPlan.ts); this is the single canonical one.

export const IST_TIMEZONE = 'Asia/Kolkata';

/** `YYYY-MM-DD` for the IST calendar day containing `at`. */
export function istDayKey(at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** Days since the epoch in IST — cheap adjacency test for streak arithmetic. */
export function istDayNumber(at: Date = new Date()): number {
  const [year, month, day] = istDayKey(at).split('-').map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

/** ISO-8601 week key (`2026-W33`) for weekly revision sheets. */
export function isoWeekKey(at: Date = new Date()): string {
  const date = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  // ISO weeks run Monday–Sunday and are numbered by the Thursday they contain.
  const dayOfWeek = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayOfWeek);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
