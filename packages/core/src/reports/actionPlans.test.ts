import { describe, expect, it } from 'vitest';
import type { BinColor } from '@cwy/config/contracts';
import { REPORT_BIN_ORDER, binTotal } from '@cwy/config/contracts';
import {
  RETEACH_SHARE,
  buildClassActionPlan,
  buildPeerPairing,
  buildStudentActionPlan,
  buildTermReport,
  classOnQuestion,
  listRepeatStrugglers,
  listStudentPlans,
  type PaperSitting,
  type SittingQuestion,
  type SittingResult,
} from './actionPlans';
import { buildMasterySheet } from './masterySheet';
import { capItems, bucketItems, homeworkFlags } from './homework';

const MARK_FRACTION: Record<BinColor, number> = {
  GREEN: 1,
  PURPLE: 1,
  BLUE: 0.5,
  ORANGE: 0.25,
  PINK: 0,
};

function question(n: number, topic: string, maxMarks = 4): SittingQuestion {
  return {
    id: `q${n}`,
    qNumber: n,
    type: 'SHORT_DESC',
    maxMarks,
    allocatedSeconds: 120,
    subtopicId: `st-${topic}`,
    subtopicName: `Sub-topic ${topic}`,
    topicId: `t-${topic}`,
    topicName: `Topic ${topic}`,
    commonErrors: [
      { description: 'Sign error', weight: 3 },
      { description: 'Dropped units', weight: 1 },
    ],
    markingScheme: 'M1: method. A1: working. A1: working. A1: answer.',
  };
}

/**
 * A class from a band grid: `bands[s][q]` is student s's band on question q,
 * null for a question they did not reach, and an `undefined` row for a child
 * who never started.
 */
function sittingFrom(
  bands: ((BinColor | null)[] | undefined)[],
  questions: SittingQuestion[],
  paperId = 'p1',
  date = '2026-09-01T00:00:00.000Z',
): PaperSitting {
  const roster = bands.map((_, i) => ({
    id: `s${i + 1}`,
    name: `Student ${i + 1}`,
    rollNumber: String(i + 1).padStart(2, '0'),
  }));
  const sittings = new Map<
    string,
    PaperSitting['sittings'] extends Map<string, infer V> ? V : never
  >();
  bands.forEach((row, i) => {
    if (!row) return;
    const results = new Map<string, SittingResult>();
    row.forEach((bin, q) => {
      if (!bin) return;
      const question = questions[q]!;
      results.set(question.id, {
        bin,
        earnedMarks: question.maxMarks * MARK_FRACTION[bin],
        secondsTaken: bin === 'PURPLE' ? 200 : 100,
        overTime: bin === 'PURPLE',
      });
    });
    sittings.set(`s${i + 1}`, {
      studentPaperId: `sp-${paperId}-${i + 1}`,
      submitted: row.every(Boolean),
      results,
    });
  });
  return {
    header: {
      paperId,
      paperCode: '000001',
      paperTitle: `Paper ${paperId}`,
      subject: 'Mathematics',
      board: 'CBSE',
      grade: 'TEN',
      mode: 'EXAM',
      classroomId: 'c1',
      gradeSection: 'Grade 10 · A',
      className: '10-A',
      principal: 'Principal',
      subjectTeacher: 'Teacher',
      date,
      totalMarks: questions.reduce((s, q) => s + q.maxMarks, 0),
    },
    subjectId: 'math',
    subjectName: 'Mathematics',
    questions,
    roster,
    sittings,
  };
}

const QUESTIONS = [question(1, 'A'), question(2, 'A'), question(3, 'B'), question(4, 'B')];

const CLASS: ((BinColor | null)[] | undefined)[] = [
  ['GREEN', 'GREEN', 'BLUE', 'PINK'],
  ['GREEN', 'PURPLE', 'ORANGE', 'ORANGE'],
  ['BLUE', 'GREEN', 'GREEN', 'BLUE'],
  ['ORANGE', 'BLUE', 'PINK', null], // mid-paper: never reached Q4
  ['GREEN', 'GREEN', 'GREEN', 'GREEN'],
  undefined, // never started
];

describe('class action plan', () => {
  const sitting = sittingFrom(CLASS, QUESTIONS);
  const plan = buildClassActionPlan(sitting);

  it('counts who started, who submitted and who is on the roster separately', () => {
    expect(plan.totalStudents).toBe(6);
    expect(plan.submitted).toBe(4);
  });

  it('files an unreached question as QNA, never as a band', () => {
    const q4 = plan.topics.flatMap((t) => t.rows).find((r) => r.qNumber === 4)!;
    expect(q4.notAttempted).toBe(1);
    expect(binTotal(q4.binCounts)).toBe(4);
  });

  it('is the sum of the student plans under it', () => {
    const students = listStudentPlans(sitting);
    let earned = 0;
    let possible = 0;
    for (const option of students) {
      const own = buildStudentActionPlan(sitting, option.studentId);
      if (!own) continue;
      earned += own.header.totalEarned;
      possible += own.header.totalPossible;
    }
    expect(plan.classAveragePercent).toBe(Math.round((earned / possible) * 100));
  });

  it('names each child once in the Pink/Orange split, under the worse band', () => {
    const pink = plan.bandStudents.PINK.map((s) => s.studentId);
    const orange = plan.bandStudents.ORANGE.map((s) => s.studentId);
    expect(pink).toEqual(expect.arrayContaining(['s1', 's4']));
    expect(orange).toEqual(['s2']);
    expect(pink.filter((id) => orange.includes(id))).toEqual([]);
    expect(plan.clearOfReteach).toBe(2);
  });

  it('averages time over the children who reached the question', () => {
    const q4 = plan.topics.flatMap((t) => t.rows).find((r) => r.qNumber === 4)!;
    expect(q4.averageSeconds).toBe(100);
  });

  it('ranks topics strongest first', () => {
    const averages = plan.topics.map((t) => t.averagePercent);
    expect([...averages].sort((a, b) => b - a)).toEqual(averages);
  });
});

describe('where the marks went, step by step', () => {
  const sitting = sittingFrom(CLASS, QUESTIONS);

  it('loses the last step for exactly the children below full marks', () => {
    const cls = classOnQuestion(sitting, 'q4')!;
    // Q4 reached by 4: PINK 0, ORANGE 1, BLUE 2, GREEN 4.
    expect(cls.reached).toBe(4);
    expect(cls.steps.map((s) => s.lostBy)).toEqual([1, 2, 3, 3]);
  });

  it('never counts more slips than children who dropped marks', () => {
    const cls = classOnQuestion(sitting, 'q4')!;
    expect(cls.mistakes.reduce((s, m) => s + m.frequency, 0)).toBe(3);
  });
});

describe('student plan', () => {
  it('has no plan for a child who never started', () => {
    expect(buildStudentActionPlan(sittingFrom(CLASS, QUESTIONS), 's6')).toBeNull();
  });

  it('leaves an unreached question unbanded and out of the possible marks', () => {
    const plan = buildStudentActionPlan(sittingFrom(CLASS, QUESTIONS), 's4')!;
    const row = plan.topics.flatMap((t) => t.rows).find((r) => r.qNumber === 4)!;
    expect(row.attempted).toBe(false);
    expect(row.bin).toBeNull();
    expect(plan.header.totalPossible).toBe(12);
    expect(plan.footer.notAttempted).toBe(1);
  });
});

describe('peer pairing', () => {
  it('never pairs Pink, and gives each learner one mentor', () => {
    const plan = buildPeerPairing(sittingFrom(CLASS, QUESTIONS));
    const learners = plan.pairs.map((p) => p.learnerId);
    expect(new Set(learners).size).toBe(learners.length);
    for (const pair of plan.pairs) {
      expect(pair.mentorId).not.toBe(pair.learnerId);
    }
    // s1's only owed questions are Blue Q3 and Pink Q4 — Q4 must not be paired.
    const s1 = plan.pairs.find((p) => p.learnerId === 's1');
    expect(s1?.questions.map((q) => q.qNumber)).not.toContain(4);
  });

  it('pulls a question out of pairing once enough of the class is Orange', () => {
    const many: (BinColor | null)[][] = [['ORANGE'], ['ORANGE'], ['GREEN'], ['GREEN'], ['BLUE']];
    const plan = buildPeerPairing(sittingFrom(many, [question(1, 'A')]));
    expect(2 / 5).toBeGreaterThanOrEqual(RETEACH_SHARE);
    expect(plan.reteachQuestions.map((q) => q.qNumber)).toEqual([1]);
    expect(plan.pairs).toEqual([]);
  });
});

describe('repeat strugglers and the term report', () => {
  const q = [question(1, 'A'), question(2, 'B')];
  const papers = [1, 2, 3].map((n) =>
    sittingFrom(
      [
        ['PINK', 'GREEN'],
        ['GREEN', 'GREEN'],
      ],
      q,
      `p${n}`,
      `2026-0${n}-01T00:00:00.000Z`,
    ),
  );

  it('lists a child whose topic keeps coming back, and nobody else', () => {
    const rows = listRepeatStrugglers(papers);
    expect(rows.map((r) => r.studentId)).toEqual(['s1']);
    expect(rows[0]!.repeatTopics).toEqual([
      expect.objectContaining({ topicId: 't-A', papers: 3, opportunities: 3 }),
    ]);
  });

  it('tells the parent what the shortlist says', () => {
    const report = buildTermReport(
      {
        id: 's1',
        name: 'Student 1',
        rollNumber: '01',
        gradeSection: 'Grade 10 · A',
        board: 'CBSE',
        grade: 'TEN',
      },
      papers,
      null,
      { totalHours: 1, avgSessionMin: 20, daysPerWeek: 2 },
    );
    expect(report.papersSat).toBe(3);
    expect(
      report.pressurePoints.filter((p) => p.kind === 'recurring').map((p) => p.topicName),
    ).toEqual(['Topic A']);
    expect(report.strengths.map((s) => s.topicName)).toEqual(['Topic B']);
  });
});

describe('mastery sheet', () => {
  it('lists an unreached question after the bands, unbanded', () => {
    const sheet = buildMasterySheet({
      studentPaperId: 'sp',
      studentId: 's',
      studentName: 'S',
      gradeSection: 'Grade 10',
      subject: 'Mathematics',
      paperTitle: 'P',
      board: 'CBSE',
      grade: 'TEN',
      mode: 'EXAM',
      submittedAt: null,
      questions: [1, 2].map((n) => ({
        id: `q${n}`,
        qNumber: n,
        prompt: '',
        type: 'SHORT_DESC' as const,
        maxMarks: 2,
        allocatedSeconds: 60,
        subtopicId: 'st',
        subtopicName: 'St',
        topicName: 'T',
        frequencyCount: 0,
        commonError: 'Sign error',
        videosOnHand: 0,
      })),
      results: new Map([
        [
          'q2',
          {
            bin: 'BLUE' as const,
            earnedMarks: 1,
            attemptsUsed: 2,
            overTime: false,
            secondsTaken: 30,
            inReview: true,
          },
        ],
      ]),
    });
    expect(sheet.rows.map((r) => [r.qNumber, r.bin])).toEqual([
      [2, 'BLUE'],
      [1, null],
    ]);
    expect(sheet.rows[0]!.hints).toBe(1);
    expect(sheet.footer.marksWaiting).toBe(1);
    expect(sheet.footer.notAttempted).toBe(1);
    expect(sheet.rows[1]!.commonError).toBeNull();
  });
});

describe('bucket homework', () => {
  it('sends nothing home for an unreached question or a Green one', () => {
    const items = bucketItems([
      { questionId: 'a', subtopicId: 'x', bin: null, videoRef: null },
      { questionId: 'b', subtopicId: 'x', bin: 'GREEN', videoRef: null },
    ]);
    expect(items).toEqual([]);
  });

  it('works Blue before Pink and holds back what does not fit', () => {
    const generated = bucketItems(
      REPORT_BIN_ORDER.map((bin, i) => ({
        questionId: `q${i}`,
        subtopicId: `st${i}`,
        bin,
        videoRef: 'https://youtu.be/abcdefghijk',
      })),
    );
    const { items, heldBack } = capItems([], generated, 1000);
    expect(items[0]!.type).toBe('PRACTICE');
    expect(heldBack).toBeGreaterThan(0);
    expect(items.reduce((s, i) => s + i.estSeconds, 0)).toBeLessThanOrEqual(1000);
  });

  it('flags only when a band is a real share of the paper', () => {
    expect(homeworkFlags({ GREEN: 7, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 1 })).toEqual([]);
    expect(homeworkFlags({ GREEN: 2, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 2 })).toEqual([
      'pink_needs_teacher',
    ]);
  });
});
