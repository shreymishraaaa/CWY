/**
 * Shadows the Better Auth browser client.
 *
 * Same surface, no server: the "session" is whichever persona is in
 * localStorage. Everything `lib/session.ts` calls resolves successfully and
 * changes nothing, because a prototype has no credentials to get wrong.
 */
import { useEffect, useState } from 'react';
import { PERSONAS, adoptPersona, clearPersona, currentPersona } from '~/mock/personas';

export interface MockUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  image?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MockSession {
  user: MockUser;
  session: { id: string; userId: string; expiresAt: Date };
}

function snapshot(): MockSession | null {
  const p = currentPersona();
  if (!p) return null;
  const now = new Date();
  return {
    user: {
      id: p.account.id,
      // A rostered student has no address; Better Auth still holds a synthetic
      // one, and the product's own `.invalid` convention is what makes the
      // verification rung skip them.
      email: p.account.email ?? `${p.account.id}@student.invalid`,
      name: p.account.name ?? 'Student',
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    },
    session: { id: 'sess_prototype', userId: p.account.id, expiresAt: now },
  };
}

const ok = <T>(data: T) => Promise.resolve({ data, error: null });

export const authClient = {
  useSession() {
    // Read once and hold it: adopting a persona is a full page load, so this
    // never needs to change under a mounted tree.
    const [data] = useState<MockSession | null>(snapshot);
    const [isPending, setPending] = useState(true);
    useEffect(() => {
      // One frame of "pending" keeps AuthSplash on its real code path.
      const id = window.setTimeout(() => setPending(false), 0);
      return () => window.clearTimeout(id);
    }, []);
    return { data, isPending, error: null, refetch: () => undefined };
  },

  signIn: {
    /** Any credentials work; you arrive as the B2C student. */
    email: (_args: { email: string; password: string }) => {
      const student = PERSONAS.find((p) => p.id === 'platform-student')!;
      adoptPersona(student, '/today');
      return ok({ user: snapshot()?.user ?? null });
    },
  },

  signUp: {
    email: (_args: { email: string; password: string; name: string; callbackURL?: string }) => {
      const student = PERSONAS.find((p) => p.id === 'platform-student')!;
      adoptPersona(student, '/onboarding');
      return ok({ user: snapshot()?.user ?? null });
    },
  },

  signOut: () => {
    clearPersona();
    return ok({ success: true });
  },

  sendVerificationEmail: (_args: { email: string; callbackURL?: string }) => ok({ status: true }),
  requestPasswordReset: (_args: { email: string; redirectTo?: string }) => ok({ status: true }),
  resetPassword: (_args: { token: string; newPassword: string }) => ok({ status: true }),
  changePassword: (_args: {
    currentPassword: string;
    newPassword: string;
    revokeOtherSessions?: boolean;
  }) => ok({ user: snapshot()?.user ?? null }),
};
