import { Resend } from 'resend';
import { env, isProduction, logger } from '@cwy/config';

/**
 * Notification email.
 *
 * Separate from the API's `lib/email.ts` on purpose: that one serves Better Auth's
 * verification and reset mail, this one serves batched notifications. They share a
 * provider and nothing else, and coupling them would mean the worker importing the
 * auth configuration.
 *
 * Without a `RESEND_API_KEY` outside production the message is logged instead of
 * sent, so a batch job is fully exercisable locally.
 */

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;

/** PII hygiene for log lines. */
function maskEmail(email: string): string {
  return email.replace(/^(.).*?(@.*)$/, '$1***$2');
}

const WEB_ORIGIN = env.WEB_ORIGIN;

function layout(heading: string, bodyHtml: string): string {
  return `
    <div style="font-family:system-ui,-apple-system,Arial,sans-serif;max-width:480px;margin:auto;color:#1a1a1a">
      <h2 style="color:#2E4A1C;margin-bottom:16px">${heading}</h2>
      ${bodyHtml}
      <p style="color:#667;font-size:13px;margin-top:28px">
        Compete With Yourself — you are only ever competing with your own last attempt.
      </p>
    </div>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function send({
  to,
  subject,
  html,
  idempotencyKey,
}: {
  to: string;
  subject: string;
  html: string;
  idempotencyKey?: string;
}): Promise<void> {
  if (!resend) {
    if (isProduction) throw new Error('RESEND_API_KEY is required in production.');
    logger.info('Mocking notification email (no RESEND_API_KEY)', { to, subject });
    return;
  }

  const { error } = await resend.emails.send(
    { from: env.EMAIL_FROM, to, subject, html },
    idempotencyKey ? { idempotencyKey } : undefined,
  );
  if (error) throw error;

  logger.info('Notification email sent', { to: maskEmail(to), subject });
}

/** A student-facing notification: due cards, brush-up, weekly sheet. */
export async function sendNotificationEmail({
  to,
  firstName,
  subject,
  body,
  deepLink,
}: {
  to: string;
  firstName: string | null;
  subject: string;
  body: string;
  deepLink: string;
}): Promise<void> {
  const greeting = firstName ? `Hi ${escapeHtml(firstName)},` : 'Hi,';
  const url = `${WEB_ORIGIN}${deepLink}`;

  await send({
    to,
    subject,
    // The dedupe key is the notification's own identity, so a retried job cannot
    // deliver twice even if the Notification row was already claimed.
    idempotencyKey: `notif:${to}:${deepLink}:${subject}`,
    html: layout(
      escapeHtml(subject),
      `<p>${greeting}</p>
       <p>${escapeHtml(body)}</p>
       <p style="margin:24px 0">
         <a href="${url}"
            style="background:#2E4A1C;color:#F7F6F2;text-decoration:none;padding:12px 20px;border-radius:10px;display:inline-block;font-weight:600">
           Open CWY
         </a>
       </p>`,
    ),
  });
}

/**
 * The parent weekly digest.
 *
 * Growth-framed and deliberately free of marks or scores — that is what separates
 * it from the teacher-only PTM report.
 */
export async function sendParentDigestEmail({
  to,
  studentFirstName,
  lines,
}: {
  to: string;
  studentFirstName: string;
  lines: string[];
}): Promise<void> {
  const items = lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('');

  await send({
    to,
    subject: `${studentFirstName}'s week on CWY`,
    idempotencyKey: `digest:${to}:${new Date().toISOString().slice(0, 10)}`,
    html: layout(
      `${escapeHtml(studentFirstName)}'s week of learning`,
      `<ul style="line-height:1.9;padding-left:20px">${items}</ul>
       <p style="margin:24px 0">
         <a href="${WEB_ORIGIN}/progress"
            style="background:#2E4A1C;color:#F7F6F2;text-decoration:none;padding:12px 20px;border-radius:10px;display:inline-block;font-weight:600">
           See their progress
         </a>
       </p>`,
    ),
  });
}
