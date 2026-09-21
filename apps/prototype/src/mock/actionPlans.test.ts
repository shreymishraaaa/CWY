/**
 * The two action plans have to agree with each other and with the sheet.
 *
 * That is the whole reason they are derived rather than rolled: a teacher who
 * adds up twenty printed student sheets and gets a different number from the one
 * on the class plan stops trusting both. The invariants below are the ones a
 * viewer checks by hand — the class average is the sum of its students, a band
 * distribution counts every child who sat the question, and the topic ranking is
 * actually ranked.
 */
import { describe, expect, it } from 'vitest';
import {
  buildClassActionPlan,
  buildStudentActionPlan,
  listClassPlans,
  listStudentPlans,
  medianBin,
  type BinCounts,
} from '~/mock/actionPlans';
import { buildMasterySheet } from '~/mock/masterySheet';
import { BIN_ORDER, REFERENCE_PAPER, studentPaperId } from '~/mock/data';

const paperId = REFERENCE_PAPER.id;
const sum = (counts: BinCounts) => BIN_ORDER.reduce((s, b) => s + counts[b], 0);

describe('medianBin', () => {
  it('names the band the middle of the group sits in', () => {
    expect(medianBin({ GREEN: 5, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 })).toBe('GREEN');
    expect(medianBin({ GREEN: 1, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 4 })).toBe('PINK');
    expect(medianBin({ GREEN: 2, PURPLE: 0, BLUE: 1, ORANGE: 0, PINK: 2 })).toBe('BLUE');
  });

  it('calls an empty group Pink rather than Green', () => {
    // Nobody reaching a question is the worst reading of it, not the best — and
    // a zero-count group defaulting to Green is how a blank row turns up at the
    // top of the ranking.
    expect(medianBin({ GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 })).toBe('PINK');
  });
});

describe('buildClassActionPlan', () => {
  const plan = buildClassActionPlan(paperId)!;

  it('names the paper, the class and the staff on it', () => {
    expect(plan.header.paperTitle).toBe(REFERENCE_PAPER.title);
    expect(plan.header.subject).toBe('Mathematics');
    expect(plan.header.gradeSection).toBe('Grade 10 · A');
    expect(plan.header.paperCode).toHaveLength(6);
    expect(plan.header.subjectTeacher).toBeTruthy();
    expect(plan.header.principal).toBeTruthy();
  });

  it('counts one band per child per question they reached', () => {
    for (const topic of plan.topics) {
      for (const row of topic.rows) {
        expect(sum(row.binCounts) + row.notAttempted).toBe(plan.totalStudents);
      }
    }
  });

  it('covers every question of the paper exactly once', () => {
    const ids = plan.topics.flatMap((t) => t.rows.map((r) => r.questionId));
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual([...REFERENCE_PAPER.questionIds].sort());
  });

  it('ranks topics strongest first', () => {
    const averages = plan.topics.map((t) => t.averagePercent);
    expect([...averages].sort((a, b) => b - a)).toEqual(averages);
  });

  it('totals the same bands the rows draw', () => {
    const rolled = plan.topics.reduce(
      (into, topic) => {
        for (const bin of BIN_ORDER) into[bin] += topic.binCounts[bin];
        return into;
      },
      { GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 } as BinCounts,
    );
    expect(rolled).toEqual(plan.binCounts);
  });

  it('names every child it asks the teacher to re-teach to', () => {
    for (const topic of plan.topics) {
      for (const row of topic.rows) {
        expect(row.reteachStudents).toHaveLength(row.binCounts.ORANGE + row.binCounts.PINK);
        expect(row.wholeClass).toBe(
          (row.binCounts.ORANGE + row.binCounts.PINK) * 2 >= sum(row.binCounts),
        );
      }
    }
  });

  it('is the sum of the student plans under it', () => {
    // The invariant the whole module exists for.
    const students = listStudentPlans(paperId);
    let earned = 0;
    let possible = 0;
    const counts: BinCounts = { GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 };

    for (const option of students) {
      const sheet = buildStudentActionPlan(option.studentPaperId)!;
      earned += sheet.header.totalEarned;
      possible += sheet.header.totalPossible;
      for (const bin of BIN_ORDER) counts[bin] += sheet.binCounts[bin];
    }

    expect(counts).toEqual(plan.binCounts);
    expect(plan.classAveragePercent).toBe(Math.round((earned / possible) * 100));
  });

  it('has no plan for a paper nobody wrote', () => {
    expect(buildClassActionPlan('paper_nope')).toBeNull();
  });

  it("each chapter's own footer totals the same rows the paper footer does", () => {
    // Every chapter carries its own re-teach/peer/QNA counts now, so the sum of
    // those across chapters has to agree with the one paper-wide footer below
    // them — same rule as the band counts above, just for the new field.
    const rolled = plan.topics.reduce(
      (into, topic) => ({
        questionsToReteach: into.questionsToReteach + topic.footer.questionsToReteach,
        peerReady: into.peerReady + topic.footer.peerReady,
        notAttempted: into.notAttempted + topic.footer.notAttempted,
      }),
      { questionsToReteach: 0, peerReady: 0, notAttempted: 0 },
    );
    expect(rolled.questionsToReteach).toBe(plan.footer.questionsToReteach);
    expect(rolled.peerReady).toBe(plan.footer.peerReady);
    expect(rolled.notAttempted).toBe(plan.footer.notAttempted);

    for (const topic of plan.topics) {
      expect(topic.footer.marksLost).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('buildStudentActionPlan', () => {
  const spId = studentPaperId('user_school_student', paperId);
  const plan = buildStudentActionPlan(spId)!;

  it('names the child from the roster, with their roll and section', () => {
    expect(plan.header.studentName).toBe('Ishaan Nair');
    expect(plan.header.rollNumber).toBe('03');
    expect(plan.header.gradeSection).toBe('Grade 10 · A');
  });

  it('marks the same questions the mastery sheet does', () => {
    // Two surfaces, one child, one paper: if these disagree the teacher's copy
    // contradicts the copy the student is holding.
    const sheet = buildMasterySheet(spId)!;
    const byQuestion = new Map(sheet.rows.map((r) => [r.questionId, r]));

    for (const topic of plan.topics) {
      for (const row of topic.rows) {
        const sheetRow = byQuestion.get(row.questionId)!;
        expect(row.bin).toBe(sheetRow.bin);
        expect(row.marksObtained).toBe(sheetRow.marksObtained);
        expect(row.maxMarks).toBe(sheetRow.maxMarks);
        expect(row.qNumber).toBe(sheetRow.qNumber);
      }
    }
    expect(plan.header.totalEarned).toBe(sheet.header.totalEarned);
    expect(plan.binCounts).toEqual(sheet.binCounts);
  });

  it('totals the rows it prints', () => {
    const rows = plan.topics.flatMap((t) => t.rows);
    expect(plan.header.totalEarned).toBe(rows.reduce((s, r) => s + r.marksObtained, 0));
    expect(plan.header.percent).toBe(
      Math.round((plan.header.totalEarned / plan.header.totalPossible) * 100),
    );
    expect(plan.footer.marksWaiting).toBe(plan.header.totalMarks - plan.header.totalEarned);
  });

  it('ranks topics strongest first', () => {
    const averages = plan.topics.map((t) => t.averagePercent);
    expect([...averages].sort((a, b) => b - a)).toEqual(averages);
  });

  it('carries the class column the student sheet deliberately does not', () => {
    const classPlan = buildClassActionPlan(paperId)!;
    const classAverages = new Map(
      classPlan.topics.flatMap((t) => t.rows.map((r) => [r.questionId, r.averagePercent])),
    );
    for (const topic of plan.topics) {
      for (const row of topic.rows) {
        expect(row.classAveragePercent).toBe(classAverages.get(row.questionId));
      }
    }
  });

  it('counts the questions a mid-paper child never reached', () => {
    // Roll 07 stops five questions in; every surface has to say so the same way.
    const midPaper = listStudentPlans(paperId).find((s) => s.rollNumber === '07')!;
    const sheet = buildStudentActionPlan(midPaper.studentPaperId)!;

    expect(sheet.header.submitted).toBe(false);
    expect(sheet.footer.notAttempted).toBe(REFERENCE_PAPER.questionIds.length - 5);
    expect(sum(sheet.binCounts)).toBe(5);
    for (const topic of sheet.topics) {
      const unattempted = topic.rows.filter((r) => !r.attempted);
      for (const row of unattempted) expect(row.marksObtained).toBe(0);
    }
  });

  it('has no plan for a session nobody sat', () => {
    expect(buildStudentActionPlan('sp_live_nobody__paper_nope')).toBeNull();
  });
});

describe('the pickers', () => {
  it('lists papers newest first, so the page opens on the latest', () => {
    const dates = listClassPlans('CBSE', 'TEN').map((p) => p.date);
    expect([...dates].sort((a, b) => b.localeCompare(a))).toEqual(dates);
  });

  it('agrees with the class plan each paper card opens', () => {
    for (const option of listClassPlans('CBSE', 'TEN').slice(0, 5)) {
      const plan = buildClassActionPlan(option.paperId)!;
      expect(option.title).toBe(plan.header.paperTitle);
      expect(option.classAveragePercent).toBe(plan.classAveragePercent);
      expect(option.binCounts).toEqual(plan.binCounts);
      expect(option.submitted).toBe(plan.submitted);
      expect(option.totalStudents).toBe(plan.totalStudents);
    }
  });

  it('lists the class weakest first — the order a teacher works in', () => {
    const percents = listStudentPlans(paperId).map((s) => s.percent);
    expect([...percents].sort((a, b) => a - b)).toEqual(percents);
  });

  it('agrees with the student plan each card opens', () => {
    for (const option of listStudentPlans(paperId).slice(0, 5)) {
      const plan = buildStudentActionPlan(option.studentPaperId)!;
      expect(option.studentName).toBe(plan.header.studentName);
      expect(option.percent).toBe(plan.header.percent);
      expect(option.binCounts).toEqual(plan.binCounts);
      expect(option.submitted).toBe(plan.header.submitted);
    }
  });
});
