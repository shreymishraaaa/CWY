import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { admin, bearer } from 'better-auth/plugins';
import { prisma } from '@cwy/db';
import { env, isProduction, logger } from '@cwy/config';
import { sendPasswordResetEmail, sendVerificationEmail } from './lib/email';

/**
 * Better Auth owns users, credentials, verification, resets and sessions, all in
 * PostgreSQL. It replaces Keycloak entirely, along with the hand-rolled 6-digit
 * Redis OTP the old codebase used for email verification.
 *
 * Two user-visible consequences, both deliberate:
 *   - Email verification is a link, not a 6-digit code.
 *   - There is now a working "Forgot password?" flow. The old app had none; the
 *     only recovery path was the Keycloak account console.
 *
 * The application's own columns (role, board, grade, school, teacherSubject, …)
 * live on the same `User` row rather than in a separate profile table, so
 * authorization reads them from the session lookup with no second query. See the
 * schema header in packages/db/prisma/schema.prisma.
 */
export const auth = betterAuth({
  appName: 'Compete With Yourself',
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: env.BETTER_AUTH_TRUSTED_ORIGINS,

  database: prismaAdapter(prisma, { provider: 'postgresql' }),

  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    // Students cannot reach the app until they verify (the web AuthGate holds
    // them at /verify-email), but sign-in itself must succeed so the client has
    // a session to resend the verification mail with.
    requireEmailVerification: false,
    sendResetPassword: async ({ user, url }) => {
      await sendPasswordResetEmail({ to: user.email, url });
    },
  },

  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    // A fresh link on every request; the old OTP had a 30s request cooldown,
    // which the API's rate limiter now provides instead.
    sendVerificationEmail: async ({ user, url }) => {
      await sendVerificationEmail({ to: user.email, url });
    },
  },

  user: {
    additionalFields: {
      role: { type: 'string', required: false, defaultValue: 'STUDENT', input: false },
      firstName: { type: 'string', required: false },
      lastName: { type: 'string', required: false },
      // Self-reported by students at onboarding. `input: false` keeps them out
      // of the sign-up payload — they are written through PUT /me/profile, which
      // slugifies the school and stamps onboardedAt.
      board: { type: 'string', required: false, input: false },
      grade: { type: 'string', required: false, input: false },
      school: { type: 'string', required: false, input: false },
      // Assigned administratively. A teacher's subject and school decide who can
      // discover their uploaded content, so they must never be self-settable.
      teacherSubject: { type: 'string', required: false, input: false },
      phone: { type: 'string', required: false, input: false },
      parentEmail: { type: 'string', required: false, input: false },
      onboardedAt: { type: 'date', required: false, input: false },
    },
  },

  session: {
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60,
    },
  },

  advanced: {
    useSecureCookies: isProduction,
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: 'lax',
    },
  },

  plugins: [
    // Role management. `adminRoles` is what may administer others; the app's own
    // route guards still enforce STUDENT/TEACHER/ADMIN per endpoint.
    admin({
      defaultRole: 'STUDENT',
      adminRoles: ['ADMIN'],
    }),
    // Bearer tokens alongside cookies, so a future native client can
    // authenticate without a cookie jar.
    bearer(),
  ],

  onAPIError: {
    onError: (error) => {
      logger.warn('Better Auth error', {
        message: error instanceof Error ? error.message : String(error),
      });
    },
  },
});

export type Auth = typeof auth;
