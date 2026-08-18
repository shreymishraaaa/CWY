import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { admin, bearer } from 'better-auth/plugins';
import { prisma } from '@cwy/db';
import { FIRST_PARTY_TENANT_SLUG } from '@cwy/config';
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
 * What Better Auth owns here is IDENTITY ONLY. Authorization does not live on
 * the session: role, board, grade and subject scope are properties of a
 * TenantMembership, resolved per request against the tenant the URL selected.
 * Putting them back on the user row would recreate the bug tenancy exists to
 * fix — one person, one role, one school, forever.
 *
 * `platformRole` is the exception and belongs here, because it genuinely is a
 * property of the person rather than of any workspace.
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
      // `input: false` on every privileged field. Without it these are settable
      // from the sign-up payload, and `platformRole` in particular would let
      // anyone register themselves as a platform operator.
      platformRole: { type: 'string', required: false, defaultValue: 'USER', input: false },
      firstName: { type: 'string', required: false },
      lastName: { type: 'string', required: false },
      phone: { type: 'string', required: false, input: false },
      parentEmail: { type: 'string', required: false, input: false },
      onboardedAt: { type: 'date', required: false, input: false },
      // Credential ownership. Decides who may reset this password; a
      // self-settable value here would let a school claim reset authority over
      // an account it does not manage.
      credentialMode: {
        type: 'string',
        required: false,
        defaultValue: 'SELF_MANAGED',
        input: false,
      },
      credentialManagerTenantId: { type: 'string', required: false, input: false },
      mustChangePassword: { type: 'boolean', required: false, defaultValue: false, input: false },
      isBootstrapAdmin: { type: 'boolean', required: false, defaultValue: false, input: false },
    },
  },

  databaseHooks: {
    user: {
      create: {
        /**
         * Give every self-serve sign-up a membership in the first-party tenant.
         *
         * Public sign-up is B2C by definition — it happens at the root domain,
         * which resolves to CWY's own workspace. Creating the membership HERE,
         * rather than in the onboarding route, means there is no window in which
         * a signed-in person has no membership and every tenant-scoped route
         * 403s at them with nothing they can do about it.
         *
         * School students are never created this way: staff provision them
         * through the roster service, which builds the membership, profile and
         * login identifier in one transaction.
         *
         * Deliberately non-fatal. If the first-party tenant is missing (a fresh
         * database that has not been seeded), sign-up still succeeds and the
         * person is told to finish onboarding — failing the sign-up instead
         * would present as "registration is broken" for a seeding mistake.
         */
        after: async (user) => {
          try {
            const tenant = await prisma.tenant.findUnique({
              where: { slug: FIRST_PARTY_TENANT_SLUG },
              select: { id: true, status: true },
            });
            if (!tenant || tenant.status !== 'ACTIVE') {
              logger.error('First-party tenant missing; sign-up has no membership', {
                userId: user.id,
              });
              return;
            }
            await prisma.tenantMembership.upsert({
              where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
              create: {
                tenantId: tenant.id,
                userId: user.id,
                role: 'STUDENT',
                status: 'ACTIVE',
              },
              update: {},
            });
          } catch (err) {
            logger.error('Failed to create first-party membership on sign-up', {
              userId: user.id,
              err: (err as Error).message,
            });
          }
        },
      },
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
    // Better Auth's own admin plugin, used for its user-management and session
    // -revocation server APIs (and, later, impersonation).
    //
    // `adminRoles` deliberately lists ONLY the platform roles. A SCHOOL_ADMIN
    // must never appear here: Better Auth's admin role is global, so granting it
    // to a school administrator would hand them authority over every user in
    // every tenant — precisely the all-data bypass this migration removes.
    admin({
      defaultRole: 'USER',
      adminRoles: ['PLATFORM_ADMIN', 'PLATFORM_SUPER_ADMIN'],
      // The plugin calls its column `role`; ours is `platformRole`. Remapped
      // rather than adding a second column, because two role columns is exactly
      // the "one rule, two copies" failure AGENTS.md warns about — they would
      // drift, and the one the plugin read would not be the one the capability
      // module read.
      schema: {
        user: {
          fields: { role: 'platformRole' },
        },
      },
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
