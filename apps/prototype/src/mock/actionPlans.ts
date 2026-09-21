/**
 * The teacher's two action plans.
 *
 * `/reports/:spId/mastery-sheet` is the student's own sheet — one paper, one
 * child, fifteen columns. A teacher reads the same paper two other ways, and
 * both are built here:
 *
 *   • the CLASS action plan — one paper across a class, grouped by topic, with
 *     the band distribution per question and the names the re-teach is for;
 *   • the STUDENT action plan — one paper, one child, grouped by topic, as the
 *     sheet a teacher prints and hands over at a PTM.
 *
 * Both are the paper report the schools already use (`Teacher Report` and
 * `Student Action Plan`) re-cut to CWY's five bands. The originals carry three
 * colours and a percentage cut-off; CWY already owns a five-band vocabulary that
 * says something a percentage cannot — Purple is a correct answer that took too
 * long, and no marks column can show that. So the bands stay, and the four
 * distribution columns the original spends on 90-100 / 60-90 / 0-60 / QNA become
 * Green · Purple · Blue · Orange · Pink, plus the QNA the original was right to
 * keep.
 *
 * Every figure is DERIVED from `binFor(student, question)`, the same function
 * the mastery sheet and the teacher's matrix read. That is the rule the mock
 * world runs on: a class average is the sum of the sheets under it, so a teacher
 * who adds up twenty printed sheets gets the number on the class plan.
 */
import type { Board, BinColor, Grade, PaperMode, QuestionType } from '@cwy/config/contracts';
import {
  BIN_MARK_FRACTION,
  BIN_ORDER,
  CLASSROOMS,
  STAFF,
  STUDENTS,
  answeredQuestion,
  binFor,
  chapterById,
  getStudentPaper,
  paperById,
  papersFor,
  pick,
  questionById,
  studentById,
  studentPaperId,
  submittedPaper,
  subtopicById,
  type MockPaper,
  type MockQuestion,
  type MockStudent,
} from '~/mock/data';
import { DESCRIPTOR } from '~/mock/masterySheet';

// ─────────────────────────── the band's instruction ───────────────────────────

/**
 * What a band tells the teacher to DO.
 *
 * The paper report closes on a three-line legend — ORANGE demonstrate, BLUE peer
 * support, GREEN maintain — and that legend is the only reason the colours are
 * on the page at all. Five bands need five instructions, and the two new ones
 * are not invented: Purple is "right, but slow", whose fix is a timed drill and
 * not a re-teach, and Pink is the band that never started, which is the only one
 * that earns whole-class time.
 */
export const BAND_ACTION: Record<BinColor, string> = {
  GREEN: 'Maintain with practice',
  PURPLE: 'Drill for speed — the method is already there',
  BLUE: 'Fix with peer support',
  ORANGE: 'Demonstrate — teach it a different way',
  PINK: 'Re-teach from the basics',
};

/** The same instruction, where the column is one line wide. */
export const BAND_ACTION_SHORT: Record<BinColor, string> = {
  GREEN: 'Maintain',
  PURPLE: 'Speed drill',
  BLUE: 'Peer support',
  ORANGE: 'Demonstrate',
  PINK: 'Re-teach',
};

/** Orange and Pink are the two bands a teacher has to spend class time on. */
export const NEEDS_RETEACH: BinColor[] = ['ORANGE', 'PINK'];

const isReteach = (bin: BinColor): boolean => NEEDS_RETEACH.includes(bin);

// ─────────────────────────── shared shapes ───────────────────────────

export type BinCounts = Record<BinColor, number>;

export interface ActionPlanHeader {
  paperId: string;
  /** A short printable code, as the paper reports carry above the title. */
  paperCode: string;
  paperTitle: string;
  subject: string;
  board: Board;
  grade: Grade;
  mode: PaperMode;
  gradeSection: string;
  className: string;
  principal: string;
  classTeacher: string;
  subjectTeacher: string;
  date: string;
  round: number;
  totalMarks: number;
}

/** One question, in whichever plan is drawing it. */
interface QuestionBase {
  questionId: string;
  /** Position in the paper — Q1 is the first question, not the first row. */
  qNumber: number;
  type: QuestionType;
  descriptor: string;
  subtopicName: string;
  maxMarks: number;
}

export interface ClassQuestionRow extends QuestionBase {
  /** The class's average on this question, as a percentage of its marks. */
  averagePercent: number;
  /** The band the middle of the class sits in — see `medianBin`. */
  bin: BinColor;
  binCounts: BinCounts;
  /** Students who never reached this question. The original's QNA column. */
  notAttempted: number;
  /** The children in Orange or Pink — who the re-teach is actually for. */
  reteachStudents: string[];
  /** Half the class or more is in Orange/Pink: this one is whole-class time. */
  wholeClass: boolean;
  action: string;
  commonError: string;
  commonErrorFrequency: number;
}

export interface ClassTopicSection {
  topicId: string;
  topicName: string;
  averagePercent: number;
  bin: BinColor;
  binCounts: BinCounts;
  rows: ClassQuestionRow[];
  /** This chapter's own cut of the paper footer — see `ClassActionPlanReport.footer`. */
  footer: {
    questionsToReteach: number;
    peerReady: number;
    notAttempted: number;
    marksLost: number;
    marksLostNote: string;
  };
}

export interface ClassActionPlanReport {
  header: ActionPlanHeader;
  /** Uploaded / total, as the paper report prints it. */
  submitted: number;
  totalStudents: number;
  classAveragePercent: number;
  binCounts: BinCounts;
  topics: ClassTopicSection[];
  /** The weakest topics, lifted out of the ranking so they are not read last. */
  startHere: { topicName: string; averagePercent: number; bin: BinColor; action: string }[];
  footer: {
    questionsToReteach: number;
    topicsToReteach: number;
    /** Questions someone in the class could teach — the peer-pair seed. */
    peerReady: number;
    notAttempted: number;
    /** Marks the average child left on the table. */
    marksLost: number;
    marksLostNote: string;
  };
}

export interface StudentQuestionRow extends QuestionBase {
  marksObtained: number;
  bin: BinColor;
  action: string;
  attempted: boolean;
  /** What the rest of the class did here — the teacher's column, not the child's. */
  classAveragePercent: number;
}

export interface StudentTopicSection {
  topicId: string;
  topicName: string;
  earned: number;
  possible: number;
  averagePercent: number;
  bin: BinColor;
  binCounts: BinCounts;
  rows: StudentQuestionRow[];
}

export interface StudentActionPlanReport {
  header: ActionPlanHeader & {
    studentPaperId: string;
    studentId: string;
    studentName: string;
    rollNumber: string;
    totalEarned: number;
    totalPossible: number;
    percent: number;
    classAveragePercent: number;
    submitted: boolean;
  };
  binCounts: BinCounts;
  topics: StudentTopicSection[];
  /** The topics this child owes work on, weakest first. */
  focus: { topicName: string; averagePercent: number; bin: BinColor; action: string }[];
  footer: {
    topicsMastered: number;
    topicsToReteach: number;
    notAttempted: number;
    marksWaiting: number;
    marksWaitingNote: string;
  };
}

/** One row of the paper picker on the teacher's report page. */
export interface ClassPlanOption {
  paperId: string;
  title: string;
  subject: string;
  mode: PaperMode;
  date: string;
  classAveragePercent: number;
  submitted: number;
  totalStudents: number;
  binCounts: BinCounts;
}

/** One row of the student picker, once a paper is chosen. */
export interface StudentPlanOption {
  studentPaperId: string;
  studentId: string;
  studentName: string;
  rollNumber: string;
  percent: number;
  submitted: boolean;
  binCounts: BinCounts;
}

// ─────────────────────────── derivation ───────────────────────────

const emptyCounts = (): BinCounts => ({ GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 });

function addCounts(into: BinCounts, from: BinCounts): void {
  for (const bin of BIN_ORDER) into[bin] += from[bin];
}

const totalOf = (counts: BinCounts): number => BIN_ORDER.reduce((sum, b) => sum + counts[b], 0);

/**
 * The band the middle of the group sits in.
 *
 * Not the average — an average of ordinal bands is a number that names no band —
 * and not the mode either, which flips on a single vote and can hand a row a
 * Green header while most of the class sits below it. The median moves with the
 * marks (the mark fraction only ever falls as the band does), so the colour on a
 * row never argues with the percentage printed beside it.
 */
export function medianBin(counts: BinCounts): BinColor {
  const total = totalOf(counts);
  if (total === 0) return 'PINK';
  let seen = 0;
  for (const bin of BIN_ORDER) {
    seen += counts[bin];
    if (seen * 2 >= total) return bin;
  }
  return 'PINK';
}

/** Marks this bin is worth on this question — the mastery sheet's own rounding. */
const marksFor = (question: MockQuestion, bin: BinColor): number =>
  Math.round(question.maxMarks * BIN_MARK_FRACTION[bin]);

/** The same, from a row that has already carried its max marks along. */
const marksAt = (maxMarks: number, bin: BinColor): number =>
  Math.round(maxMarks * BIN_MARK_FRACTION[bin]);

const percent = (earned: number, possible: number): number =>
  possible > 0 ? Math.round((earned / possible) * 100) : 0;

/** A stable printable code for a paper, in the shape the schools already file by. */
const paperCodeFor = (paperId: string): string =>
  String(pick(`${paperId}:code`, 1, 999999)).padStart(6, '0');

/**
 * Who sat this paper.
 *
 * A teacher's paper names its classroom. A board paper does not, so it falls
 * back to the first class of its board and grade — and then to the twenty
 * students every other teacher surface already slices, so the class plan and the
 * paper matrix count the same children.
 */
function paperRoster(paper: MockPaper): MockStudent[] {
  const classroomId =
    paper.classroomId ??
    CLASSROOMS.find((c) => c.board === paper.board && c.grade === paper.grade)?.id ??
    null;
  const rostered = classroomId ? STUDENTS.filter((s) => s.classroomId === classroomId) : [];
  return rostered.length > 0 ? rostered : STUDENTS.slice(0, 20);
}

function classroomOf(paper: MockPaper) {
  return (
    CLASSROOMS.find((c) => c.id === paper.classroomId) ??
    CLASSROOMS.find((c) => c.board === paper.board && c.grade === paper.grade) ??
    CLASSROOMS[0]
  );
}

const GRADE_LABEL: Record<string, string> = { TEN: '10', TWELVE: '12' };

function headerFor(paper: MockPaper): ActionPlanHeader {
  const classroom = classroomOf(paper);
  const forSubject = classroom.scope.find((s) => s.subjectId === paper.subjectId);
  return {
    paperId: paper.id,
    paperCode: paperCodeFor(paper.id),
    paperTitle: paper.title,
    subject: paper.subjectName,
    board: paper.board,
    grade: paper.grade,
    mode: paper.mode,
    gradeSection: `Grade ${GRADE_LABEL[paper.grade] ?? paper.grade} · ${classroom.section}`,
    className: classroom.name,
    principal: STAFF.find((s) => s.role === 'SCHOOL_ADMIN')?.name ?? '—',
    classTeacher: classroom.scope[0]?.teacherName ?? '—',
    subjectTeacher: forSubject?.teacherName ?? classroom.scope[0]?.teacherName ?? '—',
    date: paper.createdAt,
    round: 1,
    totalMarks: paper.totalMarks,
  };
}

/** One question of a paper, with the topic it hangs under already resolved. */
interface Slot {
  question: MockQuestion;
  index: number;
  topicId: string;
  topicName: string;
  subtopicName: string;
}

function slotsOf(paper: MockPaper): Slot[] {
  return paper.questionIds.map((qid, index) => {
    const question = questionById.get(qid)!;
    const subtopic = subtopicById.get(question.subtopicId)!;
    const chapter = chapterById.get(subtopic.chapterId)!;
    return {
      question,
      index,
      topicId: chapter.id,
      topicName: chapter.name,
      subtopicName: subtopic.name,
    };
  });
}

/** Best first, and where two tie on marks the faster band wins. */
function byStrength<T extends { averagePercent: number; bin: BinColor }>(a: T, b: T): number {
  return b.averagePercent - a.averagePercent || BIN_ORDER.indexOf(a.bin) - BIN_ORDER.indexOf(b.bin);
}

/** Group rows under their topic, keeping the paper's order inside each group. */
function groupByTopic<R>(
  slots: Slot[],
  rows: R[],
): { topicId: string; topicName: string; rows: R[] }[] {
  const groups = new Map<string, { topicId: string; topicName: string; rows: R[] }>();
  slots.forEach((slot, i) => {
    const group = groups.get(slot.topicId) ?? {
      topicId: slot.topicId,
      topicName: slot.topicName,
      rows: [],
    };
    group.rows.push(rows[i]);
    groups.set(slot.topicId, group);
  });
  return [...groups.values()];
}

/** Marks a band distribution is worth on a question of `maxMarks`. */
function earnedFrom(counts: BinCounts, maxMarks: number): number {
  return BIN_ORDER.reduce((sum, bin) => sum + counts[bin] * marksAt(maxMarks, bin), 0);
}

// ─────────────────────────── the class plan ───────────────────────────

/** The class's numbers on one question, computed once and read by both plans. */
function classStatsFor(slot: Slot, roster: MockStudent[]) {
  const binCounts = emptyCounts();
  const reteachStudents: string[] = [];
  let notAttempted = 0;

  for (const student of roster) {
    if (!answeredQuestion(student, slot.index)) {
      notAttempted += 1;
      continue;
    }
    const bin = binFor(student.id, slot.question.id);
    binCounts[bin] += 1;
    if (isReteach(bin)) reteachStudents.push(student.name);
  }

  const attempted = totalOf(binCounts);
  const earned = earnedFrom(binCounts, slot.question.maxMarks);
  const possible = attempted * slot.question.maxMarks;

  return {
    binCounts,
    earned,
    possible,
    notAttempted,
    reteachStudents,
    averagePercent: percent(earned, possible),
    // Half the class or more sitting in Orange/Pink is no longer a list of
    // names; it is the lesson. The paper report says as much in its legend.
    wholeClass: attempted > 0 && (binCounts.ORANGE + binCounts.PINK) * 2 >= attempted,
  };
}

export function buildClassActionPlan(paperId: string): ClassActionPlanReport | null {
  const paper = paperById.get(paperId);
  if (!paper) return null;

  const roster = paperRoster(paper);
  const slots = slotsOf(paper);

  const rows: ClassQuestionRow[] = slots.map((slot) => {
    const stats = classStatsFor(slot, roster);
    const bin = medianBin(stats.binCounts);
    return {
      questionId: slot.question.id,
      qNumber: slot.index + 1,
      type: slot.question.type,
      descriptor: DESCRIPTOR[slot.question.type],
      subtopicName: slot.subtopicName,
      maxMarks: slot.question.maxMarks,
      averagePercent: stats.averagePercent,
      bin,
      binCounts: stats.binCounts,
      notAttempted: stats.notAttempted,
      reteachStudents: stats.reteachStudents,
      wholeClass: stats.wholeClass,
      action: BAND_ACTION[bin],
      commonError: slot.question.commonErrors[0].description,
      commonErrorFrequency: slot.question.commonErrors[0].frequency,
    };
  });

  const topics: ClassTopicSection[] = groupByTopic(slots, rows)
    .map((group) => {
      const binCounts = emptyCounts();
      let earned = 0;
      let possible = 0;
      for (const row of group.rows) {
        addCounts(binCounts, row.binCounts);
        earned += earnedFrom(row.binCounts, row.maxMarks);
        possible += totalOf(row.binCounts) * row.maxMarks;
      }
      // Same maths as the paper's own footer below, just summed over this
      // chapter's rows only — "Uploaded" and "Topics to re-teach" stay off this
      // one because submission is paper-wide and a chapter has no topics under it.
      const chapterMaxMarks = group.rows.reduce((sum, row) => sum + row.maxMarks, 0);
      const marksLost = roster.length ? Math.round((possible - earned) / roster.length) : 0;
      return {
        topicId: group.topicId,
        topicName: group.topicName,
        averagePercent: percent(earned, possible),
        bin: medianBin(binCounts),
        binCounts,
        rows: [...group.rows].sort(byStrength),
        footer: {
          questionsToReteach: group.rows.filter((r) => isReteach(r.bin)).length,
          peerReady: group.rows.filter((r) => r.binCounts.GREEN > 0).length,
          notAttempted: group.rows.reduce((sum, r) => sum + r.notAttempted, 0),
          marksLost,
          marksLostNote: marksLost
            ? `${marksLost} of ${chapterMaxMarks} marks per student are still on the table in this chapter.`
            : 'Nothing left on the table — this class has this chapter.',
        },
      };
    })
    .sort(byStrength);

  const binCounts = emptyCounts();
  for (const topic of topics) addCounts(binCounts, topic.binCounts);

  let earned = 0;
  let possible = 0;
  for (const row of rows) {
    earned += earnedFrom(row.binCounts, row.maxMarks);
    possible += totalOf(row.binCounts) * row.maxMarks;
  }

  const marksLost = roster.length ? Math.round((possible - earned) / roster.length) : 0;
  const weakest = topics.filter((t) => isReteach(t.bin));

  return {
    header: headerFor(paper),
    submitted: roster.filter(submittedPaper).length,
    totalStudents: roster.length,
    classAveragePercent: percent(earned, possible),
    binCounts,
    topics,
    // The ranking reads best first, like the sheet it replaces — which puts the
    // work at the bottom of the page. This lifts it back to the top without
    // reversing a reading order teachers already know.
    startHere: (weakest.length > 0 ? weakest : topics.slice(-2))
      .slice(-3)
      .reverse()
      .map((t) => ({
        topicName: t.topicName,
        averagePercent: t.averagePercent,
        bin: t.bin,
        action: BAND_ACTION[t.bin],
      })),
    footer: {
      questionsToReteach: rows.filter((r) => isReteach(r.bin)).length,
      topicsToReteach: weakest.length,
      peerReady: rows.filter((r) => r.binCounts.GREEN > 0).length,
      notAttempted: rows.reduce((sum, r) => sum + r.notAttempted, 0),
      marksLost,
      marksLostNote: marksLost
        ? `${marksLost} of ${paper.totalMarks} marks per student are still on the table.`
        : 'Nothing left on the table — this class has the whole paper.',
    },
  };
}

// ─────────────────────────── the student plan ───────────────────────────

export function buildStudentActionPlan(spId: string): StudentActionPlanReport | null {
  const sp = getStudentPaper(spId);
  if (!sp) return null;
  const paper = paperById.get(sp.paperId);
  if (!paper) return null;

  const student = studentById.get(sp.studentId);
  const slots = slotsOf(paper);
  // A child who is not on this paper's roster still gets a sheet — it just has
  // no class column to sit beside, so the comparison reads 0 rather than a
  // number borrowed from a class they are not in.
  const classRoster = student ? paperRoster(paper) : [];

  const rows: StudentQuestionRow[] = slots.map((slot) => {
    const attempted = student ? answeredQuestion(student, slot.index) : true;
    const bin = binFor(sp.studentId, slot.question.id);
    return {
      questionId: slot.question.id,
      qNumber: slot.index + 1,
      type: slot.question.type,
      descriptor: DESCRIPTOR[slot.question.type],
      subtopicName: slot.subtopicName,
      maxMarks: slot.question.maxMarks,
      marksObtained: attempted ? marksFor(slot.question, bin) : 0,
      bin,
      action: BAND_ACTION[bin],
      attempted,
      classAveragePercent: classRoster.length ? classStatsFor(slot, classRoster).averagePercent : 0,
    };
  });

  const topics: StudentTopicSection[] = groupByTopic(slots, rows)
    .map((group) => {
      const binCounts = emptyCounts();
      let earned = 0;
      let possible = 0;
      for (const row of group.rows) {
        if (!row.attempted) continue;
        binCounts[row.bin] += 1;
        earned += row.marksObtained;
        possible += row.maxMarks;
      }
      return {
        topicId: group.topicId,
        topicName: group.topicName,
        earned,
        possible,
        averagePercent: percent(earned, possible),
        bin: medianBin(binCounts),
        binCounts,
        // Unattempted questions sink to the bottom of their topic: they are the
        // only rows with nothing to read, and a zero among real marks reads as a
        // score rather than as an absence.
        rows: [...group.rows].sort(
          (a, b) =>
            Number(b.attempted) - Number(a.attempted) ||
            BIN_ORDER.indexOf(a.bin) - BIN_ORDER.indexOf(b.bin) ||
            a.qNumber - b.qNumber,
        ),
      };
    })
    .sort(byStrength);

  const binCounts = emptyCounts();
  for (const row of rows) if (row.attempted) binCounts[row.bin] += 1;

  const totalEarned = rows.reduce((sum, r) => sum + r.marksObtained, 0);
  const totalPossible = rows.reduce((sum, r) => sum + (r.attempted ? r.maxMarks : 0), 0);
  const marksWaiting = paper.totalMarks - totalEarned;
  const classPlan = buildClassActionPlan(paper.id);
  const focus = topics.filter((t) => isReteach(t.bin));

  return {
    header: {
      ...headerFor(paper),
      studentPaperId: sp.id,
      studentId: sp.studentId,
      studentName: student?.name ?? 'Student',
      rollNumber: student?.rollNumber ?? '—',
      totalEarned,
      totalPossible,
      percent: percent(totalEarned, totalPossible),
      classAveragePercent: classPlan?.classAveragePercent ?? 0,
      submitted: student ? submittedPaper(student) : true,
    },
    binCounts,
    topics,
    focus: (focus.length > 0 ? focus : topics.slice(-2))
      .slice(-3)
      .reverse()
      .map((t) => ({
        topicName: t.topicName,
        averagePercent: t.averagePercent,
        bin: t.bin,
        action: BAND_ACTION[t.bin],
      })),
    footer: {
      topicsMastered: topics.filter((t) => t.bin === 'GREEN' || t.bin === 'PURPLE').length,
      topicsToReteach: focus.length,
      notAttempted: rows.filter((r) => !r.attempted).length,
      marksWaiting,
      marksWaitingNote: marksWaiting
        ? `Clear these on the first attempt and ${marksWaiting} mark${marksWaiting === 1 ? '' : 's'} come back.`
        : 'Nothing left on the table — every mark in this paper is theirs.',
    },
  };
}

// ─────────────────────────── the pickers ───────────────────────────

/** Every paper a class in this scope has sat, newest first. */
export function listClassPlans(board: Board, grade: Grade): ClassPlanOption[] {
  return papersFor(board, grade)
    .map((paper): ClassPlanOption | null => {
      const plan = buildClassActionPlan(paper.id);
      if (!plan) return null;
      return {
        paperId: paper.id,
        title: paper.title,
        subject: paper.subjectName,
        mode: paper.mode,
        date: paper.createdAt,
        classAveragePercent: plan.classAveragePercent,
        submitted: plan.submitted,
        totalStudents: plan.totalStudents,
        binCounts: plan.binCounts,
      };
    })
    .filter((o): o is ClassPlanOption => o !== null)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** The class that sat one paper, weakest first — the order a teacher works in. */
export function listStudentPlans(paperId: string): StudentPlanOption[] {
  const paper = paperById.get(paperId);
  if (!paper) return [];
  const slots = slotsOf(paper);

  return paperRoster(paper)
    .map((student): StudentPlanOption => {
      const binCounts = emptyCounts();
      let earned = 0;
      let possible = 0;
      for (const slot of slots) {
        if (!answeredQuestion(student, slot.index)) continue;
        const bin = binFor(student.id, slot.question.id);
        binCounts[bin] += 1;
        earned += marksFor(slot.question, bin);
        possible += slot.question.maxMarks;
      }
      return {
        studentPaperId: studentPaperId(student.id, paper.id),
        studentId: student.id,
        studentName: student.name,
        rollNumber: student.rollNumber,
        percent: percent(earned, possible),
        submitted: submittedPaper(student),
        binCounts,
      };
    })
    .sort((a, b) => a.percent - b.percent || a.rollNumber.localeCompare(b.rollNumber));
}
