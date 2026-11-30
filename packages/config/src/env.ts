import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

/**
 * One consolidated `.env` lives at the repo root. Apps run from `apps/api` and
 * `apps/worker`, so walk upwards to find it rather than assuming a cwd. Values
 * already present in the real environment always win (Docker, CI, production
 * secret injection), which is what `override: false` gives us.
 */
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

/** Comma-separated env value → trimmed string array. */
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

  // One gateway for all AI calls; importing or booting the app needs no key.
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_MODEL: z.string().min(1).default('google/gemini-3.6-flash'),
  // A student's answer scan is read by ANSWER_SCAN_MODEL (contracts/grading.ts),
  // pinned in code: there is deliberately no setting for it.
  OPENROUTER_TUTOR_MODEL: z.string().min(1).default('openai/gpt-6-astra'),
  // Draws the new picture a similar question asks about (a different asana to
  // name than the paper's). Must accept an image as input: the row's figure
  // goes with the call, so the new picture is drawn in the same style.
  OPENROUTER_IMAGE_MODEL: z.string().min(1).default('google/gemini-3.1-flash-image'),
  // The platform console's handwriting reader's lighter choice, for the
  // operator to compare against — never used on a student's answer. Its
  // default reader is ANSWER_SCAN_MODEL, so a reading matches a student's scan.
  OPENROUTER_HANDWRITING_MODEL: z.string().min(1).default('google/gemini-3.5-flash-lite'),

  // YouTube Data API v3, for the students' in-app video library. Optional:
  // without it the library says videos are unavailable, and nothing else
  // changes. A search costs 100 of the default 10,000 daily quota units, so
  // results are cached per query for a week.
  YOUTUBE_API_KEY: z.string().optional(),

  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('Compete With Yourself <no-reply@example.com>'),

  TUTOR_DAILY_LIMIT: z.coerce.number().int().positive().default(30),
  TUTOR_TOPIC_DAILY_LIMIT: z.coerce.number().int().positive().default(30),

  NOTIF_CRON: z.string().default('0 18 * * *'),
  PARENT_DIGEST_CRON: z.string().default('0 18 * * 0'),
  WEEKLY_SHEET_CRON: z.string().default('0 6 * * 1'),
  STUDY_PLAN_CRON: z.string().default('0 3 * * *'),
  // 01:30 IST: after the evening's practice, clear of the 03:00 study plan, and
  // the summaries are fresh before anyone opens Practice in the morning.
  COMMON_ERRORS_CRON: z.string().default('30 1 * * *'),
  // Staff mail. The review reminder lands before the school day ends; the
  // weekly summaries are waiting on Monday morning, class before school.
  REVIEW_DIGEST_CRON: z.string().default('0 16 * * 1-6'),
  CLASS_WEEKLY_CRON: z.string().default('0 7 * * 1'),
  SCHOOL_WEEKLY_CRON: z.string().default('30 7 * * 1'),

  // ── Bootstrap platform super admin ──
  //
  // The one identity that is NOT provisioned through the UI. The API reconciles
  // it into Better Auth on every startup, so rotating the password here and
  // restarting is the whole rotation procedure — there is no seed command and
  // no database edit. Optional only so a contributor can run the stack without
  // one; `ensureBootstrapSuperAdmin()` skips reconciliation when unset and logs
  // that it did.
  PLATFORM_SUPER_ADMIN_EMAIL: z.string().email().optional(),
  PLATFORM_SUPER_ADMIN_PASSWORD: z.string().min(12).optional(),

  // ── Development-only universal bypass ──
  //
  // Lets a developer authenticate AS a target account using a shared secret
  // instead of that account's password, to troubleshoot a student's or
  // teacher's exact view. It does not elevate the target, skip membership
  // checks, or apply to anything but login.
  //
  // AGENTS.md records why this is fenced this hard: the pre-migration codebase
  // shipped a `/auth/dev-session` endpoint that was found ENABLED IN
  // PRODUCTION, where it minted admin tokens for anyone who knew the URL. The
  // refinement below makes the same outcome impossible to reach by
  // configuration mistake rather than by review.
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

  // Refuse to boot rather than serve a single request with the bypass live in
  // production. This is the control that makes the old `/auth/dev-session`
  // incident unrepeatable: that endpoint reached production because nothing
  // stopped it, and a flag nobody checks is not a control.
  if (parsed.PLATFORM_BYPASS_ENABLED && parsed.NODE_ENV === 'production') {
    throw new Error(
      'PLATFORM_BYPASS_ENABLED must never be true in production. ' +
        'Refusing to start. Use the audited impersonation flow for support access.',
    );
  }

  // The placeholder in .env.example is long enough to pass the schema, and it
  // is public. A deploy seeded from that file would sign every session cookie
  // with a key anyone can read, and anyone could mint a session for any user.
  if (parsed.NODE_ENV === 'production' && parsed.BETTER_AUTH_SECRET.startsWith('replace-with-')) {
    throw new Error(
      'BETTER_AUTH_SECRET is still the .env.example placeholder. Refusing to start. ' +
        'Generate one with `openssl rand -base64 32`.',
    );
  }

  // An enabled bypass with no secret would otherwise compare against undefined.
  if (parsed.PLATFORM_BYPASS_ENABLED && !parsed.PLATFORM_BYPASS_PASSWORD) {
    throw new Error(
      'PLATFORM_BYPASS_ENABLED is true but PLATFORM_BYPASS_PASSWORD is unset or shorter than 16 characters.',
    );
  }

  // Half a bootstrap configuration is a typo, not an intention — and silently
  // skipping reconciliation would leave an installation with no super admin and
  // no message saying why.
  const hasEmail = !!parsed.PLATFORM_SUPER_ADMIN_EMAIL;
  const hasPassword = !!parsed.PLATFORM_SUPER_ADMIN_PASSWORD;
  if (hasEmail !== hasPassword) {
    throw new Error(
      'PLATFORM_SUPER_ADMIN_EMAIL and PLATFORM_SUPER_ADMIN_PASSWORD must be set together.',
    );
  }

  return parsed;
}

/**
 * Parsed at import time so a misconfigured process dies at boot rather than on
 * the first request. Import this only from `apps/api` and `apps/worker` — the
 * browser bundle must reach for `@cwy/config/contracts`, which has no access to
 * secrets.
 */
export const env: Env = parseEnv();

/**
 * The platform's root hostname — what a school subdomain would hang off.
 *
 * DERIVED, never configured. The web app is served from the platform's root
 * domain by definition, so WEB_ORIGIN already carries this and a second
 * variable saying the same thing could only ever disagree with the first —
 * which takes every root-domain surface down at once. WEB_ORIGIN is a validated
 * URL, so this cannot throw.
 */
export const PRIMARY_HOST = new URL(env.WEB_ORIGIN).hostname.toLowerCase();

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
