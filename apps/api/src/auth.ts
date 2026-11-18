import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { admin, bearer } from 'better-auth/plugins';
import { createAccessControl } from 'better-auth/plugins/access';
import { defaultStatements, userAc } from 'better-auth/plugins/admin/access';
import { prisma } from '@cwy/db';
import { env, isProduction, logger } from '@cwy/config';
import { passwordProblem } from '@cwy/config/contracts';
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
/**
 * Access control for Better Auth's admin plugin.
 *
 * The plugin needs every role named in `adminRoles` to be defined here, and
 * defining them is a chance to say exactly what each one may do rather than
 * accepting a blanket "admin".
 *
 * Both roles below are PLATFORM roles. Nothing a school administrator does goes
 * through this plugin — school administration is the app's own capability
 * module, scoped to one tenant. Adding SCHOOL_ADMIN here would grant it
 * authority over every user on the platform.
 */
const ac = createAccessControl(defaultStatements);

const PLATFORM_SUPER_ADMIN_AC = ac.newRole({
  // Everything, including setting passwords — this is the identity that runs
  // the platform and the one that has to be able to fix a broken account.
  user: [
    'create',
    'list',
    'set-role',
    'ban',
    'impersonate',
    'impersonate-admins',
    'delete',
    'set-password',
    'set-email',
    'get',
    'update',
  ],
  session: ['list', 'revoke', 'delete'],
});

const PLATFORM_ADMIN_AC = ac.newRole({
  // Deliberately narrower than super admin: no `set-role` (so a platform admin
  // cannot promote themselves or anyone else), no `delete`, and no
  // `impersonate-admins` (so support access cannot be turned on another
  // operator).
  user: ['create', 'list', 'ban', 'impersonate', 'set-password', 'get', 'update'],
  session: ['list', 'revoke'],
});

export const auth = betterAuth({
  appName: 'Compete With Yourself',
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: env.BETTER_AUTH_TRUSTED_ORIGINS,

  database: prismaAdapter(prisma, { provider: 'postgresql' }),

  emailAndPassword: {
    enabled: true,
    // Better Auth's own floor is only that a password exists. The rule for one
    // a person CHOOSES (`PASSWORD_RULES`) is enforced for every HTTP request
    // that sets one by the before-hook below, and by `zPassword` on our own
    // routes. It cannot live here: a school student's temporary password is
    // their admission number, set in-process at creation and often a few digits.
    minPasswordLength: 1,
    maxPasswordLength: 128,
    // Students cannot reach the app until they verify (the web AuthGate holds
    // them at /verify-email), but sign-in itself must succeed so the client has
    // a session to resend the verification mail with.
    requireEmailVerification: false,
    // Reclaiming an account has to evict whoever else is signed into it; the
    // default leaves their 30-day session alive through the reset.
    revokeSessionsOnPasswordReset: true,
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

  hooks: {
    // The admin plugin's endpoints answer in-process `auth.api.*` calls only.
    // app.ts already refuses `/api/auth/admin/*`; this is the same rule at
    // Better Auth's own router, so a path the Express pattern does not match
    // (a doubled slash, an encoded one) still cannot reach them. `ctx.request`
    // is present only when the call arrived over HTTP.
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.request && ctx.path?.startsWith('/admin/')) {
        throw new APIError('NOT_FOUND');
      }
      // A password someone chooses over HTTP — at sign-up, from a reset link,
      // or changing their own — meets the rule every form shows. `newPassword`
      // wherever it appears; `password` only where it is new, because sign-in
      // and account deletion send the CURRENT one, which is not ours to judge.
      // A school student's name is their school's record of them, fixed once
      // entered — the roster refuses to change it, and so does their own
      // account. Read fresh: the session's cached copy can be five minutes old.
      if (
        ctx.request &&
        ctx.path === '/update-user' &&
        (ctx.body as { name?: unknown } | undefined)?.name !== undefined
      ) {
        const session = await getSessionFromCtx(ctx);
        const owner = session
          ? await prisma.user.findUnique({
              where: { id: session.user.id },
              select: { credentialMode: true },
            })
          : null;
        if (owner?.credentialMode === 'TENANT_MANAGED') {
          throw new APIError('FORBIDDEN', {
            message: 'Your name is kept by your school and cannot be changed here.',
          });
        }
      }
      if (ctx.request) {
        const body = (ctx.body ?? {}) as { password?: unknown; newPassword?: unknown };
        const chosen = body.newPassword ?? (ctx.path === '/sign-up/email' ? body.password : null);
        if (typeof chosen === 'string') {
          const problem = passwordProblem(chosen);
          if (problem) throw new APIError('BAD_REQUEST', { message: problem });
        }
      }
    }),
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
      ac,
      roles: {
        USER: userAc,
        PLATFORM_ADMIN: PLATFORM_ADMIN_AC,
        PLATFORM_SUPER_ADMIN: PLATFORM_SUPER_ADMIN_AC,
      },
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
