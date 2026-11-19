import { describe, expect, it } from 'vitest';
import {
  capList,
  classWeeklyMail,
  istHourLabel,
  mailFailureMail,
  reviewWaitingMail,
  schoolCreatedMail,
  schoolWeeklyMail,
} from './staffMailContent';

describe('capList', () => {
  it('keeps a short list and caps a long one', () => {
    expect(capList(['a', 'b'], 3)).toEqual(['a', 'b']);
    expect(capList(['a', 'b', 'c', 'd', 'e'], 3)).toEqual(['a', 'b', 'c', 'and 2 more']);
  });
});

describe('istHourLabel', () => {
  it('names the UTC hour in IST', () => {
    // 08:00 UTC is 13:30 IST.
    expect(istHourLabel('2026-11-18T08')).toBe('13:30 IST, 18 Nov');
  });
});

describe('reviewWaitingMail', () => {
  it('counts answers, lists papers, and says how long the oldest has waited', () => {
    const mail = reviewWaitingMail({
      total: 3,
      byPaper: [
        { title: 'Algebra test', count: 2 },
        { title: 'Mock 1', count: 1 },
      ],
      oldestDays: 2,
    });
    expect(mail.subject).toBe('3 answers waiting for your review');
    expect(mail.paragraphs[1]).toBe('The oldest has been waiting 2 days.');
    expect(mail.sections[0]!.items).toEqual(['Algebra test — 2 answers', 'Mock 1 — 1 answer']);
    expect(mail.action.path).toBe('/teacher/reports');
  });

  it('says one answer, not one answers', () => {
    const mail = reviewWaitingMail({ total: 1, byPaper: [], oldestDays: 0 });
    expect(mail.subject).toBe('1 answer waiting for your review');
    expect(mail.paragraphs[1]).toBe('They all came in today.');
  });
});

describe('classWeeklyMail', () => {
  it('reports who sat, who did not, and who has the most Pink answers', () => {
    const mail = classWeeklyMail({
      className: 'CBSE Grade 10 A',
      studentCount: 24,
      satAny: 18,
      papersSet: [{ title: 'Algebra test', submitted: 20 }],
      notSat: ['Asha Rao', 'Ravi Kumar'],
      mostPink: [{ name: 'Meena Iyer', pink: 4 }],
    });
    expect(mail.subject).toBe('CBSE Grade 10 A — your week on CWY');
    expect(mail.paragraphs).toEqual([
      '18 of 24 students sat at least one paper this week.',
      '1 new paper was set for the class.',
    ]);
    expect(mail.sections.map((s) => s.items)).toEqual([
      ['Algebra test — 20 of 24 submitted'],
      ['Asha Rao', 'Ravi Kumar'],
      ['Meena Iyer — 4 Pink answers'],
    ]);
    expect(mail.action.path).toBe('/teacher/class');
  });

  it('says so when nothing new was set', () => {
    const mail = classWeeklyMail({
      className: '10 B',
      studentCount: 1,
      satAny: 1,
      papersSet: [],
      notSat: [],
      mostPink: [],
    });
    expect(mail.paragraphs[0]).toBe('1 of 1 student sat at least one paper this week.');
    expect(mail.paragraphs[1]).toBe('No new papers were set for the class this week.');
  });
});

describe('schoolWeeklyMail', () => {
  it('summarises the school and names the classes falling behind', () => {
    const mail = schoolWeeklyMail({
      schoolName: 'Green Valley School',
      classCount: 6,
      studentCount: 180,
      papersSet: 4,
      sittings: 310,
      activeStudents: 150,
      behind: [{ className: 'CBSE Grade 9 B', active: 5, students: 30 }],
    });
    expect(mail.paragraphs).toEqual([
      '150 of 180 students sat at least one paper this week, across 6 classes.',
      'Teachers set 4 new papers, and students submitted 310 papers in all.',
    ]);
    expect(mail.sections[0]!.items).toEqual(['CBSE Grade 9 B — 5 of 30 students sat a paper']);
    expect(mail.action.path).toBe('/admin');
  });
});

describe('platform alerts', () => {
  it('reports failed mail with the last error and what to check', () => {
    const mail = mailFailureMail({
      failed: 12,
      hourKey: '2026-11-18T08',
      last: {
        subject: 'Reset your password · Compete With Yourself',
        error: 'The geti.educattion domain is not verified.',
        source: 'api',
      },
    });
    expect(mail.subject).toBe('CWY email is failing — 12 emails not sent');
    expect(mail.paragraphs[0]).toBe(
      '12 emails could not be sent in the hour from 13:30 IST, 18 Nov.',
    );
    expect(mail.paragraphs[1]).toContain('The geti.educattion domain is not verified.');
    expect(mail.paragraphs[2]).toContain('EMAIL_FROM');
  });

  it('announces a new school with its boards and first admin', () => {
    const mail = schoolCreatedMail({
      schoolName: 'Green Valley School',
      slug: 'green-valley',
      boards: ['CBSE', 'ICSE'],
      admin: { name: 'Nita Rao', email: 'nita@greenvalley.in' },
    });
    expect(mail.subject).toBe('New school on CWY: Green Valley School');
    expect(mail.paragraphs).toEqual([
      'Green Valley School (green-valley) was created on CWY, teaching CBSE and ICSE.',
      'Its first admin is Nita Rao (nita@greenvalley.in).',
    ]);
    expect(mail.action.path).toBe('/admin/schools/green-valley');
  });
});
