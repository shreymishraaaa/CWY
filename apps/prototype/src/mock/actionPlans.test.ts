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
  RETEACH_SHARE,
  buildClassActionPlan,
  buildPeerPairing,
  buildStudentActionPlan,
  classOnQuestion,
  largestRemainder,
  listClassPlans,
  listRepeatStrugglers,
  MOST_ATTENTION_LIMIT,
  NEEDS_TEACHER_SHARE,
  bandShare,
  RECUR_SHARE,
  listStudentPlans,
  medianBin,
  type BinCounts,
} from '~/mock/actionPlans';
import { buildMasterySheet } from '~/mock/masterySheet';
import { resolve } from '~/mock/handlers';
import {
  BIN_MARK_FRACTION,
  BIN_ORDER,
  REFERENCE_PAPER,
  answeredQuestion,
  classTeacherRooms,
  readableSubjectIds,
  studentById,
  studentPaperId,
  subjectById,
} from '~/mock/data';
import { HOMEWORK_CAP_SECONDS, type HomeworkDraft } from '~/mock/homework';

const paperId = REFERENCE_PAPER.id;
const sum = (counts: BinCounts) => BIN_ORDER.reduce((s, b) => s + counts[b], 0);

/** Call a mock endpoint the way `mock/api.ts` does. */
function post<T>(url: string, body: Record<string, unknown>): T {
  const match = resolve('POST', url)!;
  return match.handler({ ...match.ctx, body }) as T;
}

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

describe('largestRemainder', () => {
  it('always adds back up to the whole', () => {
    expect(largestRemainder([1, 1, 1], 100)).toEqual([34, 33, 33]);
    expect(largestRemainder([19, 7], 5).reduce((s, n) => s + n, 0)).toBe(5);
    expect(largestRemainder([0, 0], 4)).toEqual([0, 0]);
  });
});

describe('where one class lost the marks on a question', () => {
  const rows = buildClassActionPlan(paperId)!.topics.flatMap((t) => t.rows);
  const read = rows.map((row) => ({ row, cls: classOnQuestion(paperId, row.questionId)! }));

  it('never counts a child who did not reach the question', () => {
    for (const { row, cls } of read) {
      expect(cls.reached).toBe(sum(row.binCounts));
      for (const step of cls.steps) expect(step.lostBy).toBeLessThanOrEqual(cls.reached);
    }
  });

  it('takes the steps in order, so a later step is never lost by fewer', () => {
    for (const { cls } of read) {
      const lost = cls.steps.map((s) => s.lostBy);
      expect([...lost].sort((a, b) => a - b)).toEqual(lost);
    }
  });

  it('has the last step lost by exactly the children below full marks', () => {
    for (const { row, cls } of read) {
      const full = BIN_ORDER.filter(
        (bin) => Math.round(row.maxMarks * BIN_MARK_FRACTION[bin]) === row.maxMarks,
      ).reduce((n, bin) => n + row.binCounts[bin], 0);
      expect(cls.steps.at(-1)!.lostBy).toBe(cls.reached - full);
    }
  });

  it('never names more children in a mistake than dropped marks on it', () => {
    for (const { cls } of read) {
      const named = cls.mistakes.reduce((n, m) => n + m.frequency, 0);
      expect(named).toBe(cls.droppedMarks);
    }
  });

  it('actually finds somewhere the class lost marks — the reading discriminates', () => {
    expect(read.some(({ cls }) => cls.steps.some((s) => s.lostBy > 0))).toBe(true);
    // Steps can only be told apart on a question worth more than one mark.
    // Papers are MCQ only for now, and a one-mark MCQ is lost whole or not at
    // all — so this half holds only while some paper still carries one.
    if (read.some(({ row }) => row.maxMarks > 1)) {
      expect(read.some(({ cls }) => cls.steps[0].lostBy < cls.steps.at(-1)!.lostBy)).toBe(true);
    }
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

  it('bifurcates the class into Pink and Orange, each child once', () => {
    const { PINK, ORANGE } = plan.bandStudents;
    const rows = plan.topics.flatMap((t) => t.rows);
    // Every Pink and Orange answer on the sheet is accounted for, in its own band.
    expect(PINK.concat(ORANGE).reduce((n, s) => n + s.pink.length, 0)).toBe(
      rows.reduce((n, r) => n + r.binCounts.PINK, 0),
    );
    expect(PINK.concat(ORANGE).reduce((n, s) => n + s.orange.length, 0)).toBe(
      rows.reduce((n, r) => n + r.binCounts.ORANGE, 0),
    );
    // A child is in the group of the worse band they reached — never both.
    expect(PINK.every((s) => s.pink.length > 0)).toBe(true);
    expect(ORANGE.every((s) => s.pink.length === 0 && s.orange.length > 0)).toBe(true);
    const ids = PINK.concat(ORANGE).map((s) => s.studentId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length + plan.clearOfReteach).toBe(plan.totalStudents);
    // Most to chase first.
    const counts = PINK.map((s) => s.pink.length);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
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

  it('averages the time off the same sheets the teacher would add up by hand', () => {
    // The class report has no attempt list of its own, so its time column is a
    // second reading of the student sheets. If the two ever disagree, the number
    // a teacher checks first is the one that is wrong.
    const options = listStudentPlans(paperId);

    for (const topic of plan.topics) {
      for (const row of topic.rows) {
        // Only the children who REACHED it. One student is deliberately
        // mid-paper, and averaging their nought seconds in would report the
        // question they ran out of time on as the quickest on the sheet.
        const taken = options
          .filter((o) => answeredQuestion(studentById.get(o.studentId)!, row.qNumber - 1))
          .map(
            (o) =>
              buildMasterySheet(o.studentPaperId)!.rows.find(
                (r) => r.questionId === row.questionId,
              )!.secondsTaken,
          );

        expect(row.allocatedSeconds).toBeGreaterThan(0);
        expect(taken).toHaveLength(sum(row.binCounts));
        expect(row.averageSeconds).toBe(
          Math.round(taken.reduce((a, b) => a + b, 0) / taken.length),
        );
      }
    }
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

describe('what a teacher may read', () => {
  const subjectName = (id: string) => subjectById.get(id)?.name ?? id;
  const names = (membershipId: string) =>
    [...readableSubjectIds(membershipId, 'CBSE', 'TEN')].map(subjectName).sort();

  it('gives a class teacher every subject taught in their room', () => {
    // Priya Nair teaches only Mathematics, but she is the class teacher of 10-A
    // and is asked about the whole child at a PTM.
    expect(classTeacherRooms('mem_school_teacher', 'CBSE', 'TEN')).toHaveLength(1);
    expect(names('mem_school_teacher')).toEqual([
      'English',
      'Mathematics',
      'Science',
      'Social Science',
    ]);
  });

  it('gives a subject teacher their own subject and nothing else', () => {
    expect(classTeacherRooms('mem_teacher_2', 'CBSE', 'TEN')).toHaveLength(0);
    expect(names('mem_teacher_2')).toEqual(['Science']);
  });

  it('does not leak a class teacher’s reach into another room', () => {
    // Harpreet is the class teacher of 10-B, where he also holds Social Science,
    // and a plain subject teacher in 10-A. Being class teacher somewhere must not
    // hand him every subject everywhere — 10-A's English is still not his.
    expect(classTeacherRooms('mem_teacher_4', 'CBSE', 'TEN')).toHaveLength(1);
    expect(names('mem_teacher_4')).toEqual(['Mathematics', 'Social Science']);
  });

  it('shows a teacher only the papers in the subjects they may read', () => {
    const scoped = listClassPlans(
      'CBSE',
      'TEN',
      readableSubjectIds('mem_teacher_2', 'CBSE', 'TEN'),
    );
    expect(scoped.length).toBeGreaterThan(0);
    expect([...new Set(scoped.map((p) => p.subject))]).toEqual(['Science']);
    // ...and that it really is a subset, not the whole list relabelled.
    expect(scoped.length).toBeLessThan(listClassPlans('CBSE', 'TEN').length);
  });

  it('names the actual class teacher on the sheet, not whoever is listed first', () => {
    expect(buildClassActionPlan(paperId)!.header.classTeacher).toBe('Priya Nair');
  });
});

describe('peer pairing', () => {
  const plan = buildPeerPairing(paperId)!;
  const sheetOf = (studentId: string) =>
    buildStudentActionPlan(studentPaperId(studentId, paperId))!.topics.flatMap((t) => t.rows);
  const binOn = (studentId: string, questionId: string) =>
    sheetOf(studentId).find((r) => r.questionId === questionId)!.bin;

  it('never pairs a Pink question — that one is the teacher’s', () => {
    // Handing a peer to a child who never started is how a struggling child
    // gets quietly parked.
    for (const pair of plan.pairs) {
      for (const q of [...pair.questions, ...pair.uncovered]) {
        expect(binOn(pair.learnerId, q.questionId)).not.toBe('PINK');
      }
    }
  });

  it('only pairs a learner with someone who actually solved it', () => {
    for (const pair of plan.pairs) {
      for (const q of pair.questions) {
        expect(['GREEN', 'PURPLE']).toContain(binOn(pair.mentorId, q.questionId));
        expect(['BLUE', 'ORANGE']).toContain(binOn(pair.learnerId, q.questionId));
      }
    }
  });

  it('pulls a question out of pairing once 40% of the class is Orange', () => {
    const pairedIds = new Set(
      plan.pairs.flatMap((p) => [...p.questions, ...p.uncovered].map((q) => q.questionId)),
    );
    for (const q of plan.reteachQuestions) {
      expect(q.orangePercent).toBeGreaterThanOrEqual(RETEACH_SHARE * 100);
      // Re-teach instead of pairing — never both.
      expect(pairedIds.has(q.questionId)).toBe(false);
    }
  });

  it('gives each learner exactly one mentor', () => {
    // Two mentors for three questions is two conversations to arrange, and the
    // five minutes this fits into has room for one.
    const learners = plan.pairs.map((p) => p.learnerId);
    expect(new Set(learners).size).toBe(learners.length);
    for (const pair of plan.pairs) expect(pair.mentorId).not.toBe(pair.learnerId);
  });

  it('picks the mentor who covers the most of what the learner owes', () => {
    for (const pair of plan.pairs.slice(0, 5)) {
      const covered = pair.questions.length;
      for (const q of pair.uncovered) {
        // Anything left uncovered is something this mentor genuinely could not
        // teach, not something a better mentor was passed over for.
        expect(['GREEN', 'PURPLE']).not.toContain(binOn(pair.mentorId, q.questionId));
      }
      expect(covered).toBeGreaterThan(0);
    }
  });

  it('spreads the load instead of handing one child the whole class', () => {
    const load = new Map<string, number>();
    for (const pair of plan.pairs) load.set(pair.mentorId, (load.get(pair.mentorId) ?? 0) + 1);
    expect(load.size).toBeGreaterThan(1);
  });

  it('is derived per paper, so nobody carries a label between papers', () => {
    const other = listClassPlans('CBSE', 'TEN').find((p) => p.paperId !== paperId)!;
    const otherPlan = buildPeerPairing(other.paperId)!;
    const mentorsHere = plan.pairs.map((p) => p.mentorId).join();
    const mentorsThere = otherPlan.pairs.map((p) => p.mentorId).join();
    expect(mentorsThere).not.toBe(mentorsHere);
  });
});

describe('repeat strugglers', () => {
  const rows = listRepeatStrugglers('CBSE', 'TEN');

  it('only counts a topic that came back in a second paper', () => {
    // One bad chapter in one paper is a question, not a pattern. Four Orange
    // questions on the same topic in the same paper must still count as one.
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      for (const topic of row.repeatTopics) {
        expect(topic.papers).toBeGreaterThan(1);
        expect(topic.papers).toBeLessThanOrEqual(row.papersSat);
        expect(topic.questions).toBeGreaterThanOrEqual(topic.papers);
      }
    }
  });

  it('stays a shortlist a teacher can act on', () => {
    // The bar used to be a raw count of two, which against twenty papers named
    // eight children with eleven topics each — everything, and so nothing.
    // Now a topic has to go wrong in half or more of the papers that ASKED it,
    // and the list is capped, so it always reads as a plan.
    expect(rows.length).toBeLessThanOrEqual(MOST_ATTENTION_LIMIT);
    for (const row of rows) {
      for (const topic of row.repeatTopics) {
        expect(topic.opportunities).toBeGreaterThanOrEqual(topic.papers);
        expect(topic.papers).toBeGreaterThanOrEqual(topic.opportunities * RECUR_SHARE);
      }
    }
  });

  it('ranks the child with the most recurring topics first', () => {
    const counts = rows.map((r) => r.repeatTopics.length);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
  });

  it('leaves out anyone with nothing recurring', () => {
    for (const row of rows) expect(row.repeatTopics.length).toBeGreaterThan(0);
  });

  it('honours the reading scope, so a subject teacher sees only their own', () => {
    const science = readableSubjectIds('mem_teacher_2', 'CBSE', 'TEN');
    const scoped = listRepeatStrugglers('CBSE', 'TEN', science);
    const scienceTopics = new Set(
      listClassPlans('CBSE', 'TEN', science).flatMap(
        (p) => buildClassActionPlan(p.paperId)?.topics.map((t) => t.topicId) ?? [],
      ),
    );
    for (const row of scoped) {
      for (const topic of row.repeatTopics) expect(scienceTopics.has(topic.topicId)).toBe(true);
    }
    // Fewer papers to draw on, so it can never out-count the unscoped read.
    expect(scoped.length).toBeLessThanOrEqual(rows.length);
  });

  it('agrees with the per-paper plans it is summed from', () => {
    // The average here has to be the child's own marks across the same papers —
    // a ranking that disagrees with the sheet under it is the first thing a
    // teacher notices.
    const row = rows[0];
    let earned = 0;
    let possible = 0;
    for (const option of listClassPlans('CBSE', 'TEN')) {
      const plan = buildStudentActionPlan(studentPaperId(row.studentId, option.paperId));
      if (!plan) continue;
      earned += plan.header.totalEarned;
      possible += plan.header.totalPossible;
    }
    expect(row.averagePercent).toBe(Math.round((earned / possible) * 100));
  });
});

describe('bucket homework', () => {
  const previews = post<HomeworkDraft[]>('/teacher/homework/generate', { paperId });

  it('is built for the paper’s own roster', () => {
    // The teacher reads this beside the class plan, and the page resolves names
    // from the student plans. A student here who is not on that list renders as
    // "Unknown student" — which is what a global slice of the school did.
    const roster = new Set(listStudentPlans(paperId).map((s) => s.studentId));
    expect(previews.length).toBe(roster.size);
    for (const preview of previews) expect(roster.has(preview.studentId)).toBe(true);
  });

  it('gives a child work only where they actually lost the mark', () => {
    for (const preview of previews.slice(0, 5)) {
      const plan = buildStudentActionPlan(
        listStudentPlans(paperId).find((s) => s.studentId === preview.studentId)!.studentPaperId,
      )!;
      const needsWork = sum(plan.binCounts) - plan.binCounts.GREEN;
      // What fits under the cap goes tonight; the rest is counted, not lost.
      expect(preview.items.length + preview.heldBack).toBe(needsWork);
      expect(preview.estTotalSeconds).toBe(
        preview.items.reduce((s, item) => s + item.estSeconds, 0),
      );
    }
  });

  it('keeps every child under the cap — one long item excepted', () => {
    for (const preview of previews) {
      if (preview.items.length > 1) {
        expect(preview.estTotalSeconds).toBeLessThanOrEqual(HOMEWORK_CAP_SECONDS);
      }
    }
    // …and the cap actually bites on this paper, or the test proves nothing.
    expect(previews.some((p) => p.heldBack > 0)).toBe(true);
  });

  it('orders the list the way the report tells students to work: Blue, Orange, Pink', () => {
    const rank = { PRACTICE: 0, VIDEO: 1, SCAFFOLD: 2, SPEED_DRILL: 3, PEER_PAIR: 0 } as const;
    for (const preview of previews) {
      const order = preview.items.map((i) => rank[i.type]);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    }
  });

  it('names the topic of every item, so nothing reads "this topic"', () => {
    for (const preview of previews) {
      for (const item of preview.items) expect(item.subtopicId, item.type).toBeTruthy();
      expect(preview.message).not.toContain('this topic');
    }
  });

  it('drafts a note that names the child and says how long', () => {
    for (const preview of previews.filter((p) => p.items.length > 0).slice(0, 5)) {
      const first = studentById.get(preview.studentId)!.name.split(' ')[0];
      expect(preview.message.startsWith(first)).toBe(true);
      expect(preview.message).toContain(`${Math.round(preview.estTotalSeconds / 60)} minutes`);
    }
  });

  it('flags the bands that need the teacher before the work goes home', () => {
    for (const preview of previews) {
      const plan = buildStudentActionPlan(
        listStudentPlans(paperId).find((s) => s.studentId === preview.studentId)!.studentPaperId,
      )!;
      // A share of the child's paper, not a single question — see
      // NEEDS_TEACHER_SHARE. On one question these fired on 18 of 20 children.
      expect(preview.flags.includes('pink_needs_teacher')).toBe(
        bandShare(plan.binCounts, 'PINK') >= NEEDS_TEACHER_SHARE,
      );
      expect(preview.flags.includes('orange_pending_reteach')).toBe(
        bandShare(plan.binCounts, 'ORANGE') >= NEEDS_TEACHER_SHARE,
      );
    }
  });
});
