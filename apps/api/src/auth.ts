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

const ac = createAccessControl(defaultStatements);

const PLATFORM_SUPER_ADMIN_AC = ac.newRole({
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
    minPasswordLength: 1,
    maxPasswordLength: 128,
    requireEmailVerification: false,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendPasswordResetEmail({ to: user.email, url });
    },
  },

  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await sendVerificationEmail({ to: user.email, url });
    },
  },

  user: {
    additionalFields: {
      platformRole: { type: 'string', required: false, defaultValue: 'USER', input: false },
      firstName: { type: 'string', required: false },
      lastName: { type: 'string', required: false },
      phone: { type: 'string', required: false, input: false },
      parentEmail: { type: 'string', required: false, input: false },
      onboardedAt: { type: 'date', required: false, input: false },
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
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.request && ctx.path?.startsWith('/admin/')) {
        throw new APIError('NOT_FOUND');
      }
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
    admin({
      ac,
      roles: {
        USER: userAc,
        PLATFORM_ADMIN: PLATFORM_ADMIN_AC,
        PLATFORM_SUPER_ADMIN: PLATFORM_SUPER_ADMIN_AC,
      },
      defaultRole: 'USER',
      adminRoles: ['PLATFORM_ADMIN', 'PLATFORM_SUPER_ADMIN'],
      schema: {
        user: {
          fields: { role: 'platformRole' },
        },
      },
    }),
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
