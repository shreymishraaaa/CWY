import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

function loadDotenv(): void {
  let dir = process.cwd();
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = resolve(dir, '.env');
    if (existsSync(candidate)) {
      dotenv.config({ path: candidate, override: false, quiet: true });
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

const csv = z.string().transform((value) =>
  value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean),
);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DIRECT_URL: z.string().optional(),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),

  BETTER_AUTH_URL: z.string().url().default('http://localhost:4000'),
  BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
  BETTER_AUTH_TRUSTED_ORIGINS: csv.default(['http://localhost:3000']),

  AWS_REGION: z.string().default('ap-south-1'),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  S3_BUCKET: z.string().min(1, 'S3_BUCKET is required'),
  S3_ENV: z.enum(['local', 'development', 'test', 'staging', 'production']),
  S3_PRESIGN_TTL_SECONDS: z.coerce.number().int().positive().default(900),

  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_MODEL: z.string().min(1).default('google/gemini-3.6-flash'),
  OPENROUTER_TUTOR_MODEL: z.string().min(1).default('openai/gpt-6-astra'),
  OPENROUTER_IMAGE_MODEL: z.string().min(1).default('google/gemini-3.1-flash-image'),
  OPENROUTER_HANDWRITING_MODEL: z.string().min(1).default('google/gemini-3.5-flash-lite'),

  YOUTUBE_API_KEY: z.string().optional(),

  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('Compete With Yourself <no-reply@example.com>'),

  TUTOR_DAILY_LIMIT: z.coerce.number().int().positive().default(30),
  TUTOR_TOPIC_DAILY_LIMIT: z.coerce.number().int().positive().default(30),

  NOTIF_CRON: z.string().default('0 18 * * *'),
  PARENT_DIGEST_CRON: z.string().default('0 18 * * 0'),
  WEEKLY_SHEET_CRON: z.string().default('0 6 * * 1'),
  STUDY_PLAN_CRON: z.string().default('0 3 * * *'),
  COMMON_ERRORS_CRON: z.string().default('30 1 * * *'),
  REVIEW_DIGEST_CRON: z.string().default('0 16 * * 1-6'),
  CLASS_WEEKLY_CRON: z.string().default('0 7 * * 1'),
  SCHOOL_WEEKLY_CRON: z.string().default('30 7 * * 1'),

  PLATFORM_SUPER_ADMIN_EMAIL: z.string().email().optional(),
  PLATFORM_SUPER_ADMIN_PASSWORD: z.string().min(12).optional(),

  PLATFORM_BYPASS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  PLATFORM_BYPASS_PASSWORD: z.string().min(16).optional(),
});

export type Env = z.infer<typeof schema>;

function parseEnv(): Env {
  loadDotenv();
  const result = schema.safeParse(process.env);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const parsed = result.data;

  if (parsed.PLATFORM_BYPASS_ENABLED && parsed.NODE_ENV === 'production') {
    throw new Error(
      'PLATFORM_BYPASS_ENABLED must never be true in production. ' +
        'Refusing to start. Use the audited impersonation flow for support access.',
    );
  }

  if (parsed.NODE_ENV === 'production' && parsed.BETTER_AUTH_SECRET.startsWith('replace-with-')) {
    throw new Error(
      'BETTER_AUTH_SECRET is still the .env.example placeholder. Refusing to start. ' +
        'Generate one with `openssl rand -base64 32`.',
    );
  }

  if (parsed.PLATFORM_BYPASS_ENABLED && !parsed.PLATFORM_BYPASS_PASSWORD) {
    throw new Error(
      'PLATFORM_BYPASS_ENABLED is true but PLATFORM_BYPASS_PASSWORD is unset or shorter than 16 characters.',
    );
  }

  const hasEmail = !!parsed.PLATFORM_SUPER_ADMIN_EMAIL;
  const hasPassword = !!parsed.PLATFORM_SUPER_ADMIN_PASSWORD;
  if (hasEmail !== hasPassword) {
    throw new Error(
      'PLATFORM_SUPER_ADMIN_EMAIL and PLATFORM_SUPER_ADMIN_PASSWORD must be set together.',
    );
  }

  return parsed;
}

export const env: Env = parseEnv();

export const PRIMARY_HOST = new URL(env.WEB_ORIGIN).hostname.toLowerCase();

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
