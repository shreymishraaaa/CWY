import { Resend } from 'resend';
import { env, isProduction, logger } from '@cwy/config';

/**
 * Transactional email through Resend.
 *
 * Better Auth calls into here for verification and password-reset mail; the
 * worker uses the same helpers for notification digests.
 *
 * Without a `RESEND_API_KEY` outside production, the message is logged instead
 * of sent — including the action URL — so the whole signup/verify/reset flow is
 * testable locally before a key exists. In production a missing key throws,
 * because silently dropping a verification email locks a real user out.
 */

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;

// The resend.dev sandbox sender only delivers to the Resend account owner's own
// address, so a real key plus that sender silently drops mail to real users.
// Warn loudly at boot so the misconfiguration is diagnosable, not mysterious.
if (env.RESEND_API_KEY && /@resend\.dev>?\s*$/i.test(env.EMAIL_FROM)) {
  logger.warn(
    'EMAIL_FROM uses the resend.dev sandbox sender — Resend will ONLY deliver to your own ' +
      'account email. Set EMAIL_FROM to an address on a verified domain.',
    { emailFrom: env.EMAIL_FROM },
  );
}

/** PII hygiene: "student@example.com" → "s***@example.com" for log lines. */
export function maskEmail(email: string): string {
  return email.replace(/^(.).*?(@.*)$/, '$1***$2');
}

export interface SendEmailArgs {
  to: string;
  subject: string;
  html: string;
  /** Same logical message → same key, so a retry delivers exactly once. */
  idempotencyKey?: string;
  /**
   * The action link, when the message has one. Only used by the no-key dev
   * fallback, which logs it so the flow is followable without a mail provider.
   */
  actionUrl?: string;
}

export async function sendEmail({
  to,
  subject,
  html,
  idempotencyKey,
  actionUrl,
}: SendEmailArgs): Promise<void> {
  if (!resend) {
    if (isProduction) {
      throw new Error('RESEND_API_KEY is required in production.');
    }
    // Log the link, not the rendered HTML — the whole point is that it is
    // clickable from the terminal.
    logger.info('Mocking Resend delivery (no RESEND_API_KEY)', { to, subject, actionUrl });
    return;
  }

  const { data, error } = await resend.emails.send(
    { from: env.EMAIL_FROM, to, subject, html },
    idempotencyKey ? { idempotencyKey } : undefined,
  );

  if (error) {
    logger.error('Resend delivery failed', { to: maskEmail(to), subject, error });
    throw error;
  }

  logger.info('Email sent', { to: maskEmail(to), subject, id: data?.id });
}

// ── Templates ───────────────────────────────────────────────────────────────
//
// Deliberately plain inline-styled HTML: email clients strip stylesheets, and
// the brand here is carried by the forest green and the wording, not layout.

function layout(heading: string, body: string): string {
  return `
    <div style="font-family:system-ui,-apple-system,Arial,sans-serif;max-width:480px;margin:auto;color:#1a1a1a">
      <h2 style="color:#2E4A1C;margin-bottom:16px">${heading}</h2>
      ${body}
      <p style="color:#667;font-size:13px;margin-top:28px">
        Compete With Yourself — you are only ever competing with your own last attempt.
      </p>
    </div>`;
}

function button(url: string, label: string): string {
  return `
    <p style="margin:24px 0">
      <a href="${url}"
         style="background:#2E4A1C;color:#F7F6F2;text-decoration:none;padding:12px 20px;border-radius:10px;display:inline-block;font-weight:600">
        ${label}
      </a>
    </p>
    <p style="color:#667;font-size:13px">
      If the button does not work, paste this link into your browser:<br />
      <span style="word-break:break-all">${url}</span>
    </p>`;
}

export async function sendVerificationEmail({ to, url }: { to: string; url: string }): Promise<void> {
  await sendEmail({
    to,
    actionUrl: url,
    subject: 'Confirm your email · Compete With Yourself',
    html: layout(
      'Confirm your email',
      `<p>Welcome! Confirm this address to finish setting up your account.</p>
       ${button(url, 'Confirm email')}
       <p style="color:#667;font-size:13px">
         This link expires in an hour. If you did not sign up, you can ignore this email.
       </p>`,
    ),
  });
}

export async function sendPasswordResetEmail({
  to,
  url,
}: {
  to: string;
  url: string;
}): Promise<void> {
  await sendEmail({
    to,
    actionUrl: url,
    subject: 'Reset your password · Compete With Yourself',
    html: layout(
      'Reset your password',
      `<p>Use the link below to choose a new password.</p>
       ${button(url, 'Reset password')}
       <p style="color:#667;font-size:13px">
         This link expires in an hour. If you did not ask for a reset, nothing has changed —
         you can ignore this email.
       </p>`,
    ),
  });
}
