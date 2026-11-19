import { Resend } from 'resend';
import { env, isInternalEmail, isProduction, logger } from '@cwy/config';
import { recordMailFailure } from '@cwy/utilities';

/**
 * Notification and staff email.
 *
 * Separate from the API's `lib/email.ts` on purpose: that one serves Better Auth's
 * verification and reset mail, this one serves batched notifications and staff
 * mail. They share a provider and nothing else, and coupling them would mean the
 * worker importing the auth configuration. What they do share is where failures
 * are counted (`recordMailFailure`), which the super admins' alert reads.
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

/**
 * The gap between two sends from this process. Resend's default limit is two
 * requests a second; a Monday batch of summaries sent back to back would trip
 * it and fail the tail of the batch. Paced here, once, for every kind of mail.
 */
const SEND_GAP_MS = 550;
let nextSendAt = 0;
async function paced(): Promise<void> {
  const now = Date.now();
  const wait = Math.max(0, nextSendAt - now);
  nextSendAt = Math.max(now, nextSendAt) + SEND_GAP_MS;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

function layout(heading: string, bodyHtml: string): string {
  return `
    <div style="font-family:system-ui,-apple-system,Arial,sans-serif;max-width:520px;margin:auto;color:#1a1a1a">
      <h2 style="color:#2E4A1C;margin-bottom:16px">${heading}</h2>
      ${bodyHtml}
      <p style="color:#667;font-size:13px;margin-top:28px">
        Compete With Yourself — you are only ever competing with your own last attempt.
      </p>
    </div>`;
}

function button(path: string, label: string): string {
  return `
    <p style="margin:24px 0">
      <a href="${WEB_ORIGIN}${path}"
         style="background:#2E4A1C;color:#F7F6F2;text-decoration:none;padding:12px 20px;border-radius:10px;display:inline-block;font-weight:600">
        ${escapeHtml(label)}
      </a>
    </p>`;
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
  recordFailure = true,
}: {
  to: string;
  subject: string;
  html: string;
  /** The claimed row's id, so a retried job delivers exactly once. */
  idempotencyKey: string;
  /**
   * False for the mail-failure alert itself: counting its own failure would
   * raise the next hour's alert about the alert, every hour, for ever.
   */
  recordFailure?: boolean;
}): Promise<void> {
  // A school-issued account's address is a reserved `.invalid` placeholder no
  // mail can reach. Callers filter too; this is the line nothing gets past.
  if (isInternalEmail(to)) return;

  if (!resend) {
    if (isProduction) throw new Error('RESEND_API_KEY is required in production.');
    logger.info('Mocking email (no RESEND_API_KEY)', { to: maskEmail(to), subject });
    return;
  }

  await paced();
  const { error } = await resend.emails.send(
    { from: env.EMAIL_FROM, to, subject, html },
    { idempotencyKey },
  );
  if (error) {
    if (recordFailure) await recordMailFailure({ subject, error: error.message, source: 'worker' });
    throw error;
  }

  logger.info('Email sent', { to: maskEmail(to), subject });
}

/** A student-facing notification: due cards, brush-up, weekly sheet. */
export async function sendNotificationEmail({
  claimId,
  to,
  firstName,
  subject,
  body,
  deepLink,
}: {
  /** The claimed `Notification` row: one notification, one delivery. */
  claimId: string;
  to: string;
  firstName: string | null;
  subject: string;
  body: string;
  deepLink: string;
}): Promise<void> {
  const greeting = firstName ? `Hi ${escapeHtml(firstName)},` : 'Hi,';

  await send({
    to,
    subject,
    idempotencyKey: `notif:${claimId}`,
    html: layout(
      escapeHtml(subject),
      `<p>${greeting}</p>
       <p>${escapeHtml(body)}</p>
       ${button(deepLink, 'Open CWY')}`,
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
  claimId,
  to,
  studentFirstName,
  lines,
}: {
  /**
   * The claimed `Notification` row. Keyed on it rather than the address: two
   * children with one parent are two digests, not one sent twice.
   */
  claimId: string;
  to: string;
  studentFirstName: string;
  lines: string[];
}): Promise<void> {
  const items = lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('');

  await send({
    to,
    subject: `${studentFirstName}'s week on CWY`,
    idempotencyKey: `digest:${claimId}`,
    html: layout(
      `${escapeHtml(studentFirstName)}'s week of learning`,
      `<ul style="line-height:1.9;padding-left:20px">${items}</ul>
       ${button('/progress', 'See their progress')}`,
    ),
  });
}

/** What a staff email says, built by `jobs/staffMailContent.ts`. */
export interface StaffMail {
  subject: string;
  heading: string;
  /** Plain sentences, one paragraph each. */
  paragraphs: string[];
  /** Titled lists — "Not yet submitted", "Most Pink answers". Empty ones are left out. */
  sections: { title: string; items: string[] }[];
  action: { path: string; label: string };
}

/** A teacher's, class teacher's, principal's or super admin's email. */
export async function sendStaffEmail({
  claimId,
  to,
  firstName,
  mail,
  recordFailure,
}: {
  /** The claimed `StaffEmail` row: one email, one delivery. */
  claimId: string;
  to: string;
  firstName: string | null;
  mail: StaffMail;
  recordFailure?: boolean;
}): Promise<void> {
  const greeting = firstName ? `Hi ${escapeHtml(firstName)},` : 'Hi,';
  const paragraphs = mail.paragraphs.map((text) => `<p>${escapeHtml(text)}</p>`).join('');
  const sections = mail.sections
    .filter((section) => section.items.length > 0)
    .map(
      (section) => `
        <p style="margin:20px 0 6px;font-weight:600">${escapeHtml(section.title)}</p>
        <ul style="margin:0;line-height:1.8;padding-left:20px">
          ${section.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
        </ul>`,
    )
    .join('');

  await send({
    to,
    subject: mail.subject,
    idempotencyKey: `staff:${claimId}`,
    recordFailure,
    html: layout(
      escapeHtml(mail.heading),
      `<p>${greeting}</p>${paragraphs}${sections}${button(mail.action.path, mail.action.label)}`,
    ),
  });
}
