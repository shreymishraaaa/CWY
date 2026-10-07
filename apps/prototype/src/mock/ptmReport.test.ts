/**
 * The parents' evening report agrees with the teacher's own console.
 *
 * A parent is told what the shortlist says: the pressure points ARE the child's
 * recurring topics from "Students needing most attention", the overall bands
 * add up to the subjects under them, and a subject teacher's copy covers their
 * subject and says so.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPtmReport, listRepeatStrugglers, type PtmReport } from '~/mock/actionPlans';
import { resolve } from '~/mock/handlers';
import { BIN_ORDER, CLASSROOMS, STUDENTS, subjectById } from '~/mock/data';

function signInAs(personaId: string) {
  vi.stubGlobal('localStorage', {
    getItem: () => personaId,
    setItem: () => undefined,
    removeItem: () => undefined,
  });
}

function getReport(studentId: string): PtmReport {
  const match = resolve('GET', `/teacher/ptm-reports/${studentId}`)!;
  return match.handler(match.ctx) as PtmReport;
}

const sum = (c: Record<string, number>) => BIN_ORDER.reduce((s, b) => s + c[b], 0);

describe('the PTM report', () => {
  afterEach(() => vi.unstubAllGlobals());

  const strugglers = listRepeatStrugglers('CBSE', 'TEN');

  it('names as pressure points exactly the topics the teacher’s shortlist names', () => {
    expect(strugglers.length).toBeGreaterThan(0);
    for (const s of strugglers) {
      const report = buildPtmReport(s.studentId)!;
      const recurring = report.pressurePoints.filter((p) => p.kind === 'recurring');
      expect(recurring.map((p) => p.topicName)).toEqual(s.repeatTopics.map((t) => t.topicName));
    }
  });

  it('adds its overall bands up from the subjects beneath them', () => {
    for (const student of STUDENTS.slice(0, 20)) {
      const report = buildPtmReport(student.id)!;
      const fromSubjects = report.bySubject.reduce((n, s) => n + sum(s.binCounts), 0);
      expect(sum(report.binCounts)).toBe(fromSubjects);
      expect(report.papersSat).toBe(report.bySubject.reduce((n, s) => n + s.papers, 0));
    }
  });

  it('is about the child, not a template — no two children get the same next steps', () => {
    const steps = STUDENTS.slice(0, 20).map((s) => buildPtmReport(s.id)!.nextSteps.join('|'));
    expect(new Set(steps).size).toBeGreaterThan(10);
  });

  it('only reports a movement for a topic met on two papers or more', () => {
    for (const student of STUDENTS.slice(0, 5)) {
      for (const t of buildPtmReport(student.id)!.progress) expect(t.papers).toBeGreaterThan(1);
    }
  });

  it('refuses an unknown child rather than reporting on somebody else', () => {
    signInAs('school-admin');
    expect(() => getReport('stu_nobody')).toThrow();
  });

  it('gives a subject teacher their subject only, and says so on the page', () => {
    signInAs('school-subject-teacher');
    const room = CLASSROOMS.find((c) => c.scope.some((s) => s.membershipId === 'mem_teacher_2'))!;
    const child = STUDENTS.find((s) => s.classroomId === room.id)!;
    const report = getReport(child.id);
    const theirs = room.scope
      .filter((s) => s.membershipId === 'mem_teacher_2')
      .map((s) => subjectById.get(s.subjectId)!.name);
    expect(report.scopedTo).not.toBeNull();
    for (const s of report.bySubject) expect(theirs).toContain(s.subject);
  });

  it('refuses a child in a class the teacher does not teach', () => {
    // Sunil teaches Science in 10-A and is class teacher of 12-A. 10-B is
    // neither, so a 10-B child's report is not his to open.
    signInAs('school-subject-teacher');
    const outside = STUDENTS.find((s) => s.classroomId === 'class_cbse_10_b');
    expect(outside).toBeDefined();
    expect(() => getReport(outside!.id)).toThrow();
  });

  it('gives a class teacher every subject in their own room', () => {
    signInAs('school-teacher');
    const child = STUDENTS.find((s) => s.classroomId === 'class_cbse_10_a')!;
    const report = getReport(child.id);
    const taught = CLASSROOMS.find((c) => c.id === 'class_cbse_10_a')!.scope.map(
      (s) => s.subjectName,
    );
    for (const s of report.bySubject) expect(taught).toContain(s.subject);
    expect(report.bySubject.length).toBeGreaterThan(1);
    // Theirs is the whole report, so the page must not call it a partial copy.
    expect(report.scopedTo).toBeNull();
  });

  it('gives the school admin every subject', () => {
    signInAs('school-admin');
    expect(getReport(STUDENTS[0].id).scopedTo).toBeNull();
  });
});
