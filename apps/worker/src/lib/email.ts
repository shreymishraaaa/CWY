import { Resend } from 'resend';
import { env, isInternalEmail, isProduction, logger } from '@cwy/config';
import { recordMailFailure } from '@cwy/utilities';

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;

function maskEmail(email: string): string {
  return email.replace(/^(.).*?(@.*)$/, '$1***$2');
}

const WEB_ORIGIN = env.WEB_ORIGIN;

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
  idempotencyKey: string;
  recordFailure?: boolean;
}): Promise<void> {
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

export async function sendNotificationEmail({
  claimId,
  to,
  firstName,
  subject,
  body,
  deepLink,
}: {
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

export async function sendParentDigestEmail({
  claimId,
  to,
  studentFirstName,
  lines,
}: {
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

export interface StaffMail {
  subject: string;
  heading: string;
  paragraphs: string[];
  sections: { title: string; items: string[] }[];
  action: { path: string; label: string };
}

export async function sendStaffEmail({
  claimId,
  to,
  firstName,
  mail,
  recordFailure,
}: {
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
