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
import { buildMasterySheet, sheetOption } from './masterySheet';
import { capItems, bucketItems, homeworkFlags } from './homework';

it('excludes a submitted answer awaiting review from student and class marks', () => {
  const sitting = sittingFrom([['GREEN', null]], [question(1, 'algebra'), question(2, 'algebra')]);
  const own = sitting.sittings.get('s1')!;
  own.submitted = true;
  own.pendingQuestionIds = new Set(['q2']);
  const student = buildStudentActionPlan(sitting, 's1')!;
  expect(student.header).toMatchObject({ totalEarned: 4, totalPossible: 4, percent: 100 });
  expect(student.footer.notAttempted).toBe(0);
  expect(
    student.topics.flatMap((topic) => topic.rows).find((row) => row.questionId === 'q2'),
  ).toMatchObject({ bin: null, awaitingReview: true });
  expect(buildClassActionPlan(sitting).classAveragePercent).toBe(100);
  expect(listStudentPlans(sitting)[0]?.percent).toBe(100);
});

const MARK_FRACTION: Record<BinColor, number> = {
  GREEN: 1,
  PURPLE: 1,
  BLUE: 0.5,
  ORANGE: 0.25,
  PINK: 0,
};

function question(n: number, topic: string, maxMarks = 4, unit = 1): SittingQuestion {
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
    topicOrder: n,
    unitId: `u-${unit}`,
    unitName: `Unit ${unit}`,
    unitOrder: unit,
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

  it('names the unit of every topic block and every topic it lifts to the top', () => {
    for (const topic of plan.topics)
      expect(topic).toMatchObject({ unitId: 'u-1', unitName: 'Unit 1' });
    expect(plan.startHere.every((t) => t.unitName === 'Unit 1')).toBe(true);
  });
});

describe('the class on one question', () => {
  const sitting = sittingFrom(CLASS, QUESTIONS);

  it('reports who reached it, and nothing it cannot observe', () => {
    // Q4 reached by 4; s4 never got there. Marks carry the attempt multiplier
    // — a correct Blue answer earns half — so no step or slip count is read
    // off them.
    expect(classOnQuestion(sitting, 'q4')).toEqual({ reached: 4 });
  });

  it('has nothing for a question that is not on the paper', () => {
    expect(classOnQuestion(sitting, 'not-on-this-paper')).toBeNull();
  });
});

describe('one denominator, everywhere', () => {
  // One right, one never touched, equally weighted, and the paper SUBMITTED.
  const two = [question(1, 'A', 2), question(2, 'A', 2)];
  const sitting = sittingFrom([['GREEN', null]], two);
  sitting.sittings.get('s1')!.submitted = true;

  it('counts a submitted blank as nought, the same on every teacher figure', () => {
    expect(buildClassActionPlan(sitting).classAveragePercent).toBe(50);
    expect(listStudentPlans(sitting)[0]!.percent).toBe(50);
    const own = buildStudentActionPlan(sitting, 's1')!;
    expect(own.header.totalPossible).toBe(4);
    expect(own.header.percent).toBe(50);
    expect(own.topics[0]!.averagePercent).toBe(50);
  });

  it('agrees with the mastery sheet', () => {
    const sheet = buildMasterySheet({
      ...SHEET_BASE,
      submittedAt: '2026-09-01T00:00:00.000Z',
      questions: [1, 2].map(sheetQuestion),
      results: new Map([[`q1`, { ...SHEET_RESULT, bin: 'GREEN' as const, earnedMarks: 2 }]]),
    });
    expect(sheet.footer.average).toBe(listStudentPlans(sitting)[0]!.percent);
  });

  it('withholds pending marks but keeps a grade that completed during the report read', () => {
    const input = {
      ...SHEET_BASE,
      submittedAt: '2026-09-01T00:00:00.000Z',
      questions: [1, 2].map(sheetQuestion),
      results: new Map([['q1', { ...SHEET_RESULT, bin: 'GREEN' as const, earnedMarks: 2 }]]),
      pendingReviews: new Map([
        ['q1', 'grading'],
        ['q2', 'low_scan_confidence'],
      ]),
    };
    const sheet = buildMasterySheet(input);
    expect(sheet.header).toMatchObject({ totalEarned: 2, totalPossible: 2 });
    expect(sheet.footer.average).toBe(100);
    expect(sheet.rows.find((row) => row.questionId === 'q1')).toMatchObject({
      bin: 'GREEN',
      reviewReason: null,
    });
    expect(sheet.rows.find((row) => row.questionId === 'q2')).toMatchObject({
      bin: null,
      reviewReason: 'low_scan_confidence',
    });
    expect(sheetOption({ ...input, paperId: 'paper', date: input.submittedAt }).percentage).toBe(100);
  });

  it('leaves a blank out while the paper is still in progress, on both', () => {
    const open = sittingFrom([['GREEN', null]], two);
    expect(listStudentPlans(open)[0]!.percent).toBe(100);
    const sheet = buildMasterySheet({
      ...SHEET_BASE,
      submittedAt: null,
      questions: [1, 2].map(sheetQuestion),
      results: new Map([[`q1`, { ...SHEET_RESULT, bin: 'GREEN' as const, earnedMarks: 2 }]]),
    });
    expect(sheet.footer.average).toBe(100);
  });

  it('carries into the term report', () => {
    const report = buildTermReport(
      {
        id: 's1',
        name: 'Student 1',
        rollNumber: '01',
        gradeSection: 'Grade 10 · A',
        board: 'CBSE',
        grade: 'TEN',
      },
      [sitting],
      null,
      { totalHours: 0, avgSessionMin: 0, daysPerWeek: 0 },
    );
    expect(report.averagePercent).toBe(50);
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
      expect.objectContaining({ topicId: 't-A', unitName: 'Unit 1', papers: 3, opportunities: 3 }),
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
    expect(report.strengths[0]).toMatchObject({ unitId: 'u-1', unitName: 'Unit 1' });
  });

  it('reads how each topic moved in syllabus order, unit by unit', () => {
    // Asked in paper order B (unit 2), C (unit 1), A (unit 1): the sheet files
    // them by unit, then topic, whatever order the papers met them in.
    const mixed = [question(1, 'B', 4, 2), question(2, 'C', 4, 1), question(3, 'A', 4, 1)];
    mixed[1]!.topicOrder = 5;
    mixed[2]!.topicOrder = 2;
    const sittings = [1, 2].map((n) =>
      sittingFrom([['GREEN', 'PINK', 'BLUE']], mixed, `p${n}`, `2026-0${n}-01T00:00:00.000Z`),
    );
    const report = buildTermReport(
      {
        id: 's1',
        name: 'Student 1',
        rollNumber: '01',
        gradeSection: 'Grade 10 · A',
        board: 'CBSE',
        grade: 'TEN',
      },
      sittings,
      null,
      { totalHours: 0, avgSessionMin: 0, daysPerWeek: 0 },
    );
    expect(report.progress.map((t) => [t.unitName, t.topicName])).toEqual([
      ['Unit 1', 'Topic A'],
      ['Unit 1', 'Topic C'],
      ['Unit 2', 'Topic B'],
    ]);
    expect(report.growth[0]).toMatchObject({ topicName: 'Topic C', unitName: 'Unit 1' });
  });
});

const SHEET_BASE = {
  studentPaperId: 'sp',
  studentId: 's',
  studentName: 'S',
  gradeSection: 'Grade 10',
  subject: 'Mathematics',
  paperTitle: 'P',
  board: 'CBSE' as const,
  grade: 'TEN' as const,
  mode: 'EXAM' as const,
};

const SHEET_RESULT = {
  earnedMarks: 0,
  attemptsUsed: 1,
  overTime: false,
  secondsTaken: 30,
  inReview: false,
};

const sheetQuestion = (n: number) => ({
  id: `q${n}`,
  qNumber: n,
  prompt: '',
  type: 'SHORT_DESC' as const,
  maxMarks: 2,
  allocatedSeconds: 60,
  subtopicId: 'st',
  subtopicName: 'St',
  topicName: 'T',
  unitId: 'u',
  unitName: 'U',
  frequencyCount: 0,
  commonError: 'Sign error',
  videosOnHand: 0,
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
        unitId: 'u',
        unitName: 'U',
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
    expect(sheet.rows[0]).toMatchObject({ topicName: 'T', unitId: 'u', unitName: 'U' });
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
