/**
 * Synchronous access to the signed-in account.
 *
 * This module keeps its old name and its old shape deliberately: about twenty
 * components call `decodeClaims()` synchronously during render to read the user's
 * id, role, board and grade. What changed is where the answer comes from.
 *
 * Before: the access token was pulled out of localStorage and decoded in the
 * browser — unverified, and one refresh behind the database. Board and grade were
 * mirrored onto token claims by the API, which is why a student who had just
 * finished onboarding could be sent straight back into it.
 *
 * Now: `AuthGate` fetches `GET /api/v1/me` and publishes the result here. The
 * cache is a plain module variable, so reads stay synchronous, but the value is
 * the server's answer read from the database. Nothing here is trusted for
 * authorization — every endpoint re-derives the caller from the session.
 */
import type { AccountDTO, Board, Grade } from '@cwy/config/contracts';

/** The shape the components already expect. `sub` is kept as the user id. */
export interface Claims {
  sub: string;
  role: AccountDTO['role'];
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  board: Board | null;
  grade: Grade | null;
  school: string | null;
  subject: string | null;
}

let cached: Claims | null = null;

/** Publish the account. Called by AuthGate whenever `GET /me` resolves. */
export function setAccount(account: AccountDTO | null): void {
  cached = account
    ? {
        sub: account.id,
        role: account.role,
        email: account.email,
        emailVerified: account.emailVerified,
        name: account.name,
        board: account.board,
        grade: account.grade,
        school: account.school,
        subject: account.subject,
      }
    : null;
}

export function clearAccount(): void {
  cached = null;
}

/**
 * The current account, or null.
 *
 * Named `decodeClaims` for continuity with its call sites; it no longer decodes
 * anything.
 */
export function decodeClaims(): Claims | null {
  return cached;
}

const GRADE_LABEL: Record<string, string> = { TEN: '10', TWELVE: '12' };

/** "CBSE · Class 10", or an empty string when the scope is not set yet. */
export function boardGradeLabel(claims: Claims | null): string {
  if (!claims?.board || !claims.grade) return '';
  return `${claims.board} · Class ${GRADE_LABEL[claims.grade] ?? claims.grade}`;
}

/** Where a signed-in user should land, by role. */
export function landingPathFor(role: string | null | undefined): string {
  if (role === 'TEACHER' || role === 'ADMIN') return '/teacher';
  return '/today';
}
