/**
 * A school student's sign-in ID — generated, never typed by the school.
 *
 *   aarav.sharma@dps-rkp_01          the usual form
 *   aarav.sharma@dps-rkp_10a01       a second Aarav Sharma, roll 01, elsewhere in the school
 *   aarav.sharma@dps-rkp_10a01-2     and a third, if even that is taken
 *
 * Defined ONCE, here, because three callers have to agree on it exactly: the
 * API's provisioning, the roster import, and the prototype's mock of both. A
 * second copy would drift the first time someone "fixed" an accent in one of
 * them, and the symptom would be a printed slip whose ID does not sign in.
 *
 * Pure and browser-safe (it imports only `constants`), so the web app can show
 * the shape of an ID before the server has issued one.
 *
 * Why roll numbers alone stopped being the ID: a roll number is unique per
 * CLASS, not per school — 10-A and 10-B both have a roll 01 — so "01" can name
 * nobody. The name and the school carry the rest, and the class form is the
 * tie-breaker for the case a name and a roll together still do not settle.
 *
 * Everything this produces is already what `normalizeLoginIdentifier` would
 * make of it (lower-case ASCII), so the generated ID IS the normalized key and
 * the uniqueness rule stays the one in `constants.ts`.
 */
import { gradeLabel, type Grade } from './constants';

/** The longest an ID may be — `normalizeLoginIdentifier` truncates past this. */
const MAX_ID_LENGTH = 128;
/** Per name part, so one very long surname cannot crowd out the school. */
const MAX_NAME_PART = 24;
/** A roll number is short in every school that has one. */
export const ROLL_NUMBER_MAX = 16;
/** Letters and digits only — the ID keeps it verbatim, leading zeros included. */
export const ROLL_NUMBER_RE = /^[A-Za-z0-9]+$/;

/**
 * Lower-case ASCII letters and digits, with accents folded away first.
 *
 * NFKD splits "é" into "e" plus a combining mark, and the marks are what is
 * dropped — so "Zoë" is "zoe", not "zo". Anything left that is not a–z or 0–9
 * (an apostrophe, a hyphen, a script with no ASCII fold) is removed rather than
 * replaced, so "D'Souza" is "dsouza".
 */
function fold(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * The name half of an ID: first token, a dot, last token.
 *
 * Middle names are dropped — "Aarav Kumar Sharma" is `aarav.sharma`, which is
 * what a child writes on their own exercise book. A single-word name stands
 * alone. A name with nothing foldable at all (written entirely in a script with
 * no ASCII equivalent) falls back to `student`, and the roll number carries it.
 */
export function studentLoginName(fullName: string): string {
  const parts = fullName
    .split(/\s+/)
    .map((part) => fold(part).slice(0, MAX_NAME_PART))
    .filter(Boolean);
  if (parts.length === 0) return 'student';
  if (parts.length === 1) return parts[0]!;
  return `${parts[0]}.${parts[parts.length - 1]}`;
}

export interface StudentLoginIdInput {
  /** The student's full name as the school wrote it. */
  name: string;
  /** The tenant slug — already lower-case letters, digits and hyphens. */
  schoolSlug: string;
  /** As given, leading zeros kept: roll 01 is `_01`, never `_1`. */
  rollNumber: string;
  /** The classroom's grade code — `TEN`, `G9` — read through `gradeLabel`. */
  grade: Grade;
  /** The classroom's section, if it has one. */
  section?: string | null;
}

/**
 * Everything before the roll: `aarav.sharma@dps-rkp_`. Every ID one student
 * could be issued starts with it, which is what lets provisioning load the
 * taken ones in a single prefix query rather than one round trip per candidate.
 */
export function studentLoginIdPrefix(name: string, schoolSlug: string): string {
  return `${studentLoginName(name)}@${schoolSlug.toLowerCase()}_`;
}

/** Trim the name half, never the school or the roll, if an ID would overrun. */
function fit(name: string, rest: string): string {
  const room = MAX_ID_LENGTH - rest.length;
  return `${name.slice(0, Math.max(1, room))}${rest}`;
}

/**
 * Every ID this student could be given, best first.
 *
 *   1. `<name>@<slug>_<roll>`
 *   2. `<name>@<slug>_<grade><section><roll>` — the class form
 *   3. the class form with `-2`, `-3`, … appended, without end
 *
 * Lazy and unbounded on purpose: the caller stops at the first one not taken,
 * and only it knows what is taken.
 */
export function* studentLoginIdCandidates(input: StudentLoginIdInput): Generator<string> {
  const name = studentLoginName(input.name);
  const school = `@${input.schoolSlug.toLowerCase()}_`;
  const roll = input.rollNumber.trim().toLowerCase();
  const section = fold(input.section ?? '');
  const classForm = `${gradeLabel(input.grade)}${section}${roll}`;

  yield fit(name, `${school}${roll}`);
  yield fit(name, `${school}${classForm}`);
  for (let n = 2; ; n += 1) yield fit(name, `${school}${classForm}-${n}`);
}

/**
 * The first candidate nobody holds.
 *
 * `isTaken` receives a NORMALIZED identifier — which every candidate already
 * is — so a set of `TenantLoginIdentifier.identifierNormalized` values can be
 * passed straight in.
 */
export function pickStudentLoginId(
  input: StudentLoginIdInput,
  isTaken: (loginId: string) => boolean,
): string {
  let tries = 0;
  for (const candidate of studentLoginIdCandidates(input)) {
    if (!isTaken(candidate)) return candidate;
    // A school with ten thousand identically named children in one class is a
    // bug upstream, not a roster; stop rather than spin.
    tries += 1;
    if (tries > 10_000) break;
  }
  throw new Error('Could not find a free sign-in ID for this student.');
}
