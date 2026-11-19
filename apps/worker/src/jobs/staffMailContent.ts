/**
 * What each staff email says — pure, so the wording is tested without a
 * database or a mail provider. `staffMail.ts` gathers the numbers; these turn
 * them into an email.
 *
 * Indian-English, sentence case, and the bins as proper nouns (Pink), as
 * everywhere else. Lists are capped so a big class does not become a wall of
 * names in someone's inbox.
 */
import type { StaffMail } from '../lib/email';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** At most `max` entries, then "and N more". */
export function capList(items: readonly string[], max = 10): string[] {
  if (items.length <= max) return [...items];
  return [...items.slice(0, max), `and ${items.length - max} more`];
}

/** "14:00 IST, 18 Nov" for a UTC hour key such as "2026-11-18T08". */
export function istHourLabel(hourKey: string): string {
  const at = new Date(`${hourKey}:00:00.000Z`);
  const time = at.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const day = at.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
  });
  return `${time} IST, ${day}`;
}

// ── A teacher: answers waiting for review ──────────────────────────────────

export interface ReviewWaiting {
  total: number;
  byPaper: { title: string; count: number }[];
  /** Whole days the oldest has waited. */
  oldestDays: number;
}

export function reviewWaitingMail(input: ReviewWaiting): StaffMail {
  return {
    subject: `${count(input.total, 'answer')} waiting for your review`,
    heading: 'Answers waiting for you',
    paragraphs: [
      `${count(input.total, 'written answer')} on your papers could not be marked on their own — a scan that was hard to read, or an answer that needs a teacher. Until you review them they carry no marks, and each student's report says so.`,
      input.oldestDays >= 1
        ? `The oldest has been waiting ${count(input.oldestDays, 'day')}.`
        : 'They all came in today.',
    ],
    sections: [
      {
        title: 'By paper',
        items: capList(
          input.byPaper.map((paper) => `${paper.title} — ${count(paper.count, 'answer')}`),
          8,
        ),
      },
    ],
    action: { path: '/teacher/reports', label: 'Open the review queue' },
  };
}

// ── A class teacher: the class's week ──────────────────────────────────────

export interface ClassWeek {
  className: string;
  studentCount: number;
  /** Students who submitted at least one paper this week. */
  satAny: number;
  papersSet: { title: string; submitted: number }[];
  /** Names of students who submitted nothing this week. */
  notSat: string[];
  mostPink: { name: string; pink: number }[];
}

export function classWeeklyMail(week: ClassWeek): StaffMail {
  return {
    subject: `${week.className} — your week on CWY`,
    heading: `${week.className}: the week`,
    paragraphs: [
      `${week.satAny} of ${count(week.studentCount, 'student')} sat at least one paper this week.`,
      week.papersSet.length === 0
        ? 'No new papers were set for the class this week.'
        : `${count(week.papersSet.length, 'new paper was', 'new papers were')} set for the class.`,
    ],
    sections: [
      {
        title: 'Papers set this week',
        items: week.papersSet.map(
          (paper) => `${paper.title} — ${paper.submitted} of ${week.studentCount} submitted`,
        ),
      },
      { title: 'Did not sit a paper this week', items: capList(week.notSat) },
      {
        title: 'Most Pink answers this week',
        items: week.mostPink.map((row) => `${row.name} — ${count(row.pink, 'Pink answer')}`),
      },
    ],
    action: { path: '/teacher/class', label: 'Open My class' },
  };
}

// ── A principal: the school's week ─────────────────────────────────────────

export interface SchoolWeek {
  schoolName: string;
  classCount: number;
  studentCount: number;
  papersSet: number;
  sittings: number;
  /** Students who submitted at least one paper this week. */
  activeStudents: number;
  behind: { className: string; active: number; students: number }[];
}

export function schoolWeeklyMail(week: SchoolWeek): StaffMail {
  return {
    subject: `${week.schoolName} — the week on CWY`,
    heading: `${week.schoolName}: the week`,
    paragraphs: [
      `${week.activeStudents} of ${count(week.studentCount, 'student')} sat at least one paper this week, across ${count(week.classCount, 'class', 'classes')}.`,
      `Teachers set ${count(week.papersSet, 'new paper')}, and students submitted ${count(week.sittings, 'paper')} in all.`,
    ],
    sections: [
      {
        title: 'Classes falling behind',
        items: week.behind.map(
          (row) => `${row.className} — ${row.active} of ${row.students} students sat a paper`,
        ),
      },
    ],
    action: { path: '/admin', label: 'Open the school console' },
  };
}

// ── A super admin: platform alerts ─────────────────────────────────────────

export interface MailFailureAlert {
  failed: number;
  hourKey: string;
  last: { subject: string; error: string; source: string } | null;
}

export function mailFailureMail(alert: MailFailureAlert): StaffMail {
  return {
    subject: `CWY email is failing — ${count(alert.failed, 'email')} not sent`,
    heading: 'Email is failing to send',
    paragraphs: [
      `${count(alert.failed, 'email')} could not be sent in the hour from ${istHourLabel(alert.hourKey)}.`,
      ...(alert.last
        ? [
            `The most recent was “${alert.last.subject}”, sent by the ${alert.last.source}, and Resend answered: ${alert.last.error}`,
          ]
        : []),
      'Check RESEND_API_KEY and EMAIL_FROM: the sender must be on a domain verified in Resend. The API logs whether it is each time it starts.',
    ],
    sections: [],
    action: { path: '/admin', label: 'Open the platform console' },
  };
}

export interface SchoolCreated {
  schoolName: string;
  slug: string;
  boards: string[];
  admin: { name: string | null; email: string } | null;
}

export function schoolCreatedMail(school: SchoolCreated): StaffMail {
  return {
    subject: `New school on CWY: ${school.schoolName}`,
    heading: 'A school was created',
    paragraphs: [
      `${school.schoolName} (${school.slug}) was created on CWY${school.boards.length ? `, teaching ${school.boards.join(' and ')}` : ''}.`,
      school.admin
        ? `Its first admin is ${school.admin.name ?? school.admin.email} (${school.admin.email}).`
        : 'It has no admin yet.',
    ],
    sections: [],
    action: { path: `/admin/schools/${school.slug}`, label: 'Open the school' },
  };
}
