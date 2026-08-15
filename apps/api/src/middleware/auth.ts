import type { NextFunction, Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { logger, subjectFromSlug, type Board, type Grade, type Role } from '@cwy/config';
import { auth } from '../auth';
import { fail } from '../lib/envelope';

/**
 * The authenticated caller.
 *
 * Every field is read from the server-side session row, never from client input.
 * That is the substantive change from the Keycloak era, where these arrived as
 * JWT claims: claims lagged a refresh behind a profile save, which is what made
 * onboarding re-prompt students who had already completed it.
 */
export interface AuthUser {
  id: string;
  role: Role;
  email: string;
  emailVerified: boolean;
  name: string | null;
  /** Present for students; scopes all dashboard and exam data. */
  board?: Board | null;
  grade?: Grade | null;
  /**
   * Canonical subject NAME for teachers. Undefined means an unassigned teacher:
   * blocked from new uploads, and reads stay unscoped.
   */
  subject?: string | null;
  /**
   * School slug. Students self-report it at onboarding; teachers and admins have
   * it assigned. Callers that gate on it must treat absence as "cannot be
   * scoped", never as a wildcard match.
   */
  school?: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/**
 * Resolve the Better Auth session for a request, or null.
 *
 * Accepts both the session cookie (browser) and a bearer token (the bearer
 * plugin, for a future native client) — Better Auth handles both from the
 * forwarded headers.
 */
async function resolveUser(req: Request): Promise<AuthUser | null> {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session?.user) return null;

  const user = session.user as typeof session.user & {
    role?: string | null;
    board?: string | null;
    grade?: string | null;
    school?: string | null;
    teacherSubject?: string | null;
  };

  return {
    id: user.id,
    role: (user.role as Role) ?? 'STUDENT',
    email: user.email,
    emailVerified: user.emailVerified,
    name: user.name ?? null,
    board: (user.board as Board) ?? null,
    grade: (user.grade as Grade) ?? null,
    // Normalize to the canonical Subject.name. A raw slug reaching the teacher
    // scoping lookup fails with "Subject is not available for that board/grade"
    // and locks a teacher out of their own content.
    subject: subjectFromSlug(user.teacherSubject ?? null),
    school: user.school ?? null,
  };
}

/**
 * Session guard — the only auth path.
 *
 * There is deliberately no second path and no development bypass. The old
 * codebase had a break-glass `/auth/dev-session` endpoint that was found enabled
 * in production, where it let anyone mint an admin token.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveUser(req);
    if (!user) {
      fail(res, 401, 'Unauthorized');
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    logger.warn('Session resolution failed', { err: (err as Error).message });
    fail(res, 401, 'Unauthorized');
  }
}

/**
 * Attach the user when a session exists, but never reject.
 *
 * For endpoints that are public yet behave differently when signed in, and for
 * rate limiters that should bucket per user where possible.
 */
export async function attachUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    req.user = (await resolveUser(req)) ?? undefined;
  } catch {
    req.user = undefined;
  }
  next();
}

/** Role guard. Use AFTER requireAuth, e.g. `requireRole('TEACHER', 'ADMIN')`. */
export function requireRole(...allowed: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      fail(res, 401, 'Unauthorized');
      return;
    }
    if (!allowed.includes(user.role)) {
      logger.warn('Role check failed', { userId: user.id, role: user.role, allowed });
      fail(res, 403, 'Forbidden');
      return;
    }
    next();
  };
}

/**
 * Require a verified email address.
 *
 * Applied to the surfaces that cost money or write assessment data, not to
 * profile reads — an unverified user still needs to load enough of the app to
 * find the "resend verification" button.
 */
export function requireVerified(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    fail(res, 401, 'Unauthorized');
    return;
  }
  if (!req.user.emailVerified) {
    fail(res, 403, 'Please confirm your email address to continue.');
    return;
  }
  next();
}

/**
 * The board+grade scope for a request.
 *
 * Students are scoped by their own stored board and grade. Teachers and admins
 * must pass them explicitly, because they legitimately work across cohorts.
 */
export function scopeFor(
  req: Request,
  query: { board?: unknown; grade?: unknown } = {},
): { board: Board; grade: Grade } | null {
  const user = req.user;
  if (!user) return null;

  if (user.role === 'STUDENT') {
    if (!user.board || !user.grade) return null;
    return { board: user.board, grade: user.grade };
  }

  const board = String(query.board ?? '') as Board;
  const grade = String(query.grade ?? '') as Grade;
  if (!['ICSE', 'CBSE'].includes(board) || !['TEN', 'TWELVE'].includes(grade)) return null;
  return { board, grade };
}
