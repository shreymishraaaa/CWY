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
import { gradeLabel } from '@cwy/config/contracts';
import {
  BIN_MARK_FRACTION,
  BIN_ORDER,
  CLASSROOMS,
  CLASS_TEACHER_OF,
  PUBLISHED_PAPERS,
  STAFF,
  STUDENTS,
  answeredQuestion,
  binFor,
  chapterById,
  getStudentPaper,
  isLivePaper,
  liveSessionId,
  paperById,
  papersFor,
  pick,
  questionById,
  ranOverTime,
  secondsSpentOn,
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

/**
 * The same five instructions, with the room the legend has.
 *
 * `BAND_ACTION` is one line because it used to sit in a column; the foot of the
 * sheet is a place to plan Monday from, and the client dictated three of these
 * almost word for word — Blue gets task cards and tips, Orange leads with peer
 * support BEFORE the theory, and Pink says the scaffolding is read first. Same
 * rule said properly, not a second rule: nothing derives from these strings.
 */
export const BAND_ACTION_FULL: Record<BinColor, string> = {
  GREEN: 'Maintain with practice — keep sitting papers.',
  PURPLE: 'Drill for speed — the method is already there.',
  BLUE: 'Fix with peer support, then task cards and tips.',
  ORANGE: 'Peer support first, then theory, explanations and solved examples.',
  PINK: 'Re-teach from the basics — they read the scaffolding first, AI tutor on hand.',
};

/**
 * What is true of every band, so it is said once rather than five times.
 *
 * The client's own standing note. It is the sentence that stops a teacher
 * reading Green as "nothing to do here".
 */
export const STANDING_NOTE =
  'Videos and practice sheets are available on every question, in every band — Green and Purple keep practising.';

/**
 * The order the work happens in, and it is not the same order for both people.
 *
 * A teacher spends class time where the most children are stuck, so they start
 * at Pink. A student working alone starts at Blue, because it is the band one
 * nudge from Green and clearing it is what makes the rest feel possible.
 */
export const WORK_ORDER = {
  teacher: ['PINK', 'ORANGE', 'BLUE'] as BinColor[],
  student: ['BLUE', 'ORANGE', 'PINK'] as BinColor[],
  studentNote: 'then revisit Green and Purple to keep them there',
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
  /**
   * The children in Orange or Pink — who the re-teach is actually for.
   *
   * Carries the id as well as the name so the sheet can open that child's own
   * report. A name alone sent the teacher back to the student strip to find
   * them, which is the round trip this column exists to save.
   */
  reteachStudents: { studentId: string; name: string; bin: ReteachBin }[];
  /** Half the class or more is in Orange/Pink: this one is whole-class time. */
  wholeClass: boolean;
  /** What the paper allows for this question. */
  allocatedSeconds: number;
  /** What the class actually spent on it, averaged over those who reached it. */
  averageSeconds: number;
  commonError: string;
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

/** The two bands that need the teacher rather than practice. */
export type ReteachBin = 'ORANGE' | 'PINK';

/** One child in the overall Pink / Orange split. */
export interface BandStudent {
  studentId: string;
  name: string;
  rollNumber: string;
  /** Question numbers this child left in Pink, in paper order. */
  pink: number[];
  /** Question numbers this child closed in Orange, in paper order. */
  orange: number[];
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
  /**
   * The class, bifurcated by the two bands that need the teacher.
   *
   * Each child is in ONE group — the worse band they reached anywhere on the
   * paper — so the two lists add up to a headcount rather than repeating
   * names. Pink means at least one question still unsolved; Orange means
   * everything was solved but something took all three attempts. Each child
   * still carries both lists of questions, because a Pink child's Orange ones
   * are the next lesson after the re-teach.
   */
  bandStudents: Record<ReteachBin, BandStudent[]>;
  /** Children with nothing in Orange or Pink on this paper. */
  clearOfReteach: number;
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

/**
 * Split `total` whole units in proportion to `weights`, by largest remainder.
 *
 * So the parts always add back up to the whole. Five band shares that total
 * 99%, or a class's slips that add up to more children than slipped, are the
 * kind of thing a teacher spots and then distrusts the rest of the sheet over.
 */
export function largestRemainder(weights: number[], total: number): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (sum <= 0 || total <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (w / sum) * total);
  const whole = exact.map((e) => Math.floor(e));
  let left = total - whole.reduce((s, w) => s + w, 0);
  const byRemainder = exact.map((e, i) => ({ i, rest: e % 1 })).sort((a, b) => b.rest - a.rest);
  for (const { i } of byRemainder) {
    if (left <= 0) break;
    whole[i] += 1;
    left -= 1;
  }
  return whole;
}

/** A stable printable code for a paper, in the shape the schools already file by. */
export const paperCodeFor = (paperId: string): string =>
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
    gradeSection: `Grade ${gradeLabel(paper.grade)} · ${classroom.section}`,
    className: classroom.name,
    principal: STAFF.find((s) => s.role === 'SCHOOL_ADMIN')?.name ?? '—',
    // The class teacher is a named person, not "whoever this room lists first" —
    // the printed report is signed, and the wrong name on it is a real mistake.
    classTeacher:
      classroom.scope.find((s) => s.membershipId === CLASS_TEACHER_OF[classroom.id])?.teacherName ??
      '—',
    subjectTeacher: forSubject?.teacherName ?? '—',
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
  const reteachStudents: { studentId: string; name: string; bin: ReteachBin }[] = [];
  let notAttempted = 0;
  let secondsSpent = 0;

  for (const student of roster) {
    if (!answeredQuestion(student, slot.index, slot.question.id)) {
      notAttempted += 1;
      continue;
    }
    const bin = binFor(student.id, slot.question.id);
    binCounts[bin] += 1;
    secondsSpent += secondsSpentOn(student.id, slot.question.id);
    if (bin === 'ORANGE' || bin === 'PINK') {
      reteachStudents.push({ studentId: student.id, name: student.name, bin });
    }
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
    // Averaged over who REACHED it, not the whole roster — a question nobody
    // got to is QNA, and counting them as nought seconds would report the
    // hardest questions on the paper as the quickest.
    averageSeconds: attempted > 0 ? Math.round(secondsSpent / attempted) : 0,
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
      allocatedSeconds: slot.question.allocatedSeconds,
      averageSeconds: stats.averageSeconds,
      commonError: slot.question.commonErrors[0]?.description ?? '',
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
  const bandStudents = splitByBand(rows, roster);

  return {
    header: headerFor(paper),
    submitted: roster.filter((student) => submittedPaper(student, paper.id)).length,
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
    bandStudents,
    clearOfReteach: roster.length - bandStudents.PINK.length - bandStudents.ORANGE.length,
  };
}

/**
 * Read the per-question re-teach lists back as children.
 *
 * Derived from the rows, not rolled again, so a name in the split is exactly a
 * name under that question's "Re-teach to" — the two cannot disagree.
 */
function splitByBand(rows: ClassQuestionRow[], roster: MockStudent[]): ClassActionPlanReport['bandStudents'] {
  const byStudent = new Map<string, BandStudent>();
  for (const row of [...rows].sort((a, b) => a.qNumber - b.qNumber)) {
    for (const s of row.reteachStudents) {
      const entry = byStudent.get(s.studentId) ?? {
        studentId: s.studentId,
        name: s.name,
        rollNumber: roster.find((r) => r.id === s.studentId)?.rollNumber ?? '—',
        pink: [],
        orange: [],
      };
      (s.bin === 'PINK' ? entry.pink : entry.orange).push(row.qNumber);
      byStudent.set(s.studentId, entry);
    }
  }
  const all = [...byStudent.values()];
  // Most to chase first; the register's order breaks a tie.
  const order = (key: 'pink' | 'orange') => (a: BandStudent, b: BandStudent) =>
    b[key].length - a[key].length || a.rollNumber.localeCompare(b.rollNumber);
  return {
    PINK: all.filter((s) => s.pink.length > 0).sort(order('pink')),
    ORANGE: all.filter((s) => s.pink.length === 0).sort(order('orange')),
  };
}

export interface ClassOnQuestion {
  /** Children in this class who reached the question — the base for every count. */
  reached: number;
  /** Of those, how many did not get full marks. */
  droppedMarks: number;
  /** The marking scheme, each step with how many did not secure it. */
  steps: { step: string; marks: number; lostBy: number }[];
  /** The bank's common mistakes, counted for THIS class. */
  mistakes: { description: string; frequency: number }[];
}

/**
 * Where one class lost the marks on one question, step by step.
 *
 * Step marking awards a scheme's parts in order — the method before the
 * working, the working before the answer — so a child who earned 2 of 4 holds
 * the steps worth the first 2 and lost the rest. Read that way off each child's
 * band, a step is "lost by" everyone who reached the question and stopped short
 * of it. Derived from the class row, never rolled, so the last step is lost by
 * exactly the children the row shows below full marks.
 *
 * The mistakes are the bank's, but their counts are this class's: the children
 * who dropped marks, split across the listed slips in the bank's proportions.
 * The bank's raw number was printed as "N in this class" and could name more
 * children than had got the question wrong.
 */
export function classOnQuestion(paperId: string, questionId: string): ClassOnQuestion | null {
  const question = questionById.get(questionId);
  const row = buildClassActionPlan(paperId)
    ?.topics.flatMap((t) => t.rows)
    .find((r) => r.questionId === questionId);
  if (!question || !row) return null;

  let upTo = 0;
  const steps = question.markingScheme.map((s) => {
    upTo += s.marks;
    const lostBy = BIN_ORDER.reduce(
      (n, bin) => n + (marksAt(question.maxMarks, bin) < upTo ? row.binCounts[bin] : 0),
      0,
    );
    return { ...s, lostBy };
  });

  const droppedMarks = steps.at(-1)?.lostBy ?? 0;
  const split = largestRemainder(
    question.commonErrors.map((e) => e.frequency),
    droppedMarks,
  );

  return {
    reached: totalOf(row.binCounts),
    droppedMarks,
    steps,
    mistakes: question.commonErrors.map((e, i) => ({
      description: e.description,
      frequency: split[i],
    })),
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
    const attempted = student ? answeredQuestion(student, slot.index, slot.question.id) : true;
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
      submitted: student ? submittedPaper(student, paper.id) : true,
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

/**
 * Every paper a class in this scope has sat, newest first.
 *
 * `subjectIds` is what the caller may read — a class teacher is handed every
 * subject taught in their room, a subject teacher only their own. Omitted, the
 * list is unfiltered, which is what a school admin and the first-party
 * workspace (which has no classrooms) get.
 */
export function listClassPlans(
  board: Board,
  grade: Grade,
  subjectIds?: Set<string>,
): ClassPlanOption[] {
  // The papers teachers published here, then the seeded ones. A published
  // paper lives in `PUBLISHED_PAPERS`, not the seed's list — reading only the
  // seed is why a paper a class had just sat never reached the analytics.
  const published = PUBLISHED_PAPERS.filter((p) => p.board === board && p.grade === grade);
  const seeded = papersFor(board, grade).filter((p) => !published.some((q) => q.id === p.id));
  return [...published, ...seeded]
    .filter((paper) => !subjectIds || subjectIds.has(paper.subjectId))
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

// ─────────────────────────── peer pairing ───────────────────────────

/**
 * Past this much of the class in Orange on one question, pairing is the wrong
 * tool: there are not enough people who solved it to go round, and the answer is
 * that the teacher takes it again. The client set the bar at 40%; 70% is the
 * obvious case this is generalising from.
 */
export const RETEACH_SHARE = 0.4;

/** Full marks on the day — the two bands that can actually teach a question. */
const CAN_TEACH: BinColor[] = ['GREEN', 'PURPLE'];

/** Who a child owes work to, and who can give it. Pink never pairs. */
const CAN_LEARN: BinColor[] = ['BLUE', 'ORANGE'];

export interface PairedQuestion {
  questionId: string;
  qNumber: number;
  subtopicName: string;
}

export interface PeerPair {
  learnerId: string;
  learnerName: string;
  mentorId: string;
  mentorName: string;
  /** What this mentor can actually sit down and explain. */
  questions: PairedQuestion[];
  /** Questions the learner owes that this mentor cannot cover. */
  uncovered: PairedQuestion[];
}

export interface PairingPlan {
  paperId: string;
  pairs: PeerPair[];
  /** Too much of the class is Orange here — re-teach it instead of pairing. */
  reteachQuestions: (PairedQuestion & { orangePercent: number })[];
  /** Children who owe work that nobody in this class solved first time. */
  unpaired: { studentId: string; studentName: string; questions: number }[];
}

/**
 * Who can teach whom, on this paper.
 *
 * Derived fresh from the paper every time, which is the point: a pairing is a
 * fact about one morning's work, not a label. The same child mentors quadratics
 * on Tuesday and is mentored on trigonometry on Thursday, and nothing here
 * remembers either.
 *
 * The rules, in order:
 *
 *   - a question ≥40% of the class got Orange on is pulled out of pairing
 *     entirely and flagged for re-teaching — see `RETEACH_SHARE`;
 *   - Pink never pairs. A child who never started needs the teacher, and
 *     handing them a peer is how a struggling child gets quietly parked;
 *   - Blue and Orange are what pairs, Orange first;
 *   - ONE mentor per learner, the one who covers most of what they owe.
 *     Two mentors for three questions is two conversations to arrange, and the
 *     five minutes this is meant to fit into only has room for one.
 *
 * Mentor load is spread on ties, so the same strong child is not handed the
 * whole class.
 */
export function buildPeerPairing(paperId: string): PairingPlan | null {
  const paper = paperById.get(paperId);
  if (!paper) return null;

  const slots = slotsOf(paper);
  const roster = paperRoster(paper);
  const named = (slot: Slot): PairedQuestion => ({
    questionId: slot.question.id,
    qNumber: slot.index + 1,
    subtopicName: slot.subtopicName,
  });

  // Who sat each question, and in which band.
  const binAt = (student: MockStudent, slot: Slot): BinColor | null =>
    answeredQuestion(student, slot.index, slot.question.id) ? binFor(student.id, slot.question.id) : null;

  const reteachQuestions: PairingPlan['reteachQuestions'] = [];
  const pairable: Slot[] = [];

  for (const slot of slots) {
    let attempted = 0;
    let orange = 0;
    for (const student of roster) {
      const bin = binAt(student, slot);
      if (!bin) continue;
      attempted += 1;
      if (bin === 'ORANGE') orange += 1;
    }
    const share = attempted > 0 ? orange / attempted : 0;
    if (share >= RETEACH_SHARE) {
      reteachQuestions.push({ ...named(slot), orangePercent: Math.round(share * 100) });
    } else {
      pairable.push(slot);
    }
  }

  // Mentors per question, and what each learner owes.
  const mentorsFor = new Map<string, MockStudent[]>();
  for (const slot of pairable) {
    mentorsFor.set(
      slot.question.id,
      roster.filter((s) => {
        const bin = binAt(s, slot);
        return bin !== null && CAN_TEACH.includes(bin);
      }),
    );
  }

  const load = new Map<string, number>();
  const pairs: PeerPair[] = [];
  const unpaired: PairingPlan['unpaired'] = [];

  // Orange before Blue: Orange is the band pairing is the first answer for.
  const owedBy = (student: MockStudent) =>
    pairable
      .filter((slot) => {
        const bin = binAt(student, slot);
        return bin !== null && CAN_LEARN.includes(bin);
      })
      .sort((a, b) => {
        const rank = (slot: Slot) => (binAt(student, slot) === 'ORANGE' ? 0 : 1);
        return rank(a) - rank(b) || a.index - b.index;
      });

  for (const learner of roster) {
    const owed = owedBy(learner);
    if (owed.length === 0) continue;

    // Count what each candidate mentor could cover for this learner.
    const coverage = new Map<string, Slot[]>();
    for (const slot of owed) {
      for (const mentor of mentorsFor.get(slot.question.id) ?? []) {
        if (mentor.id === learner.id) continue;
        coverage.set(mentor.id, [...(coverage.get(mentor.id) ?? []), slot]);
      }
    }

    if (coverage.size === 0) {
      unpaired.push({
        studentId: learner.id,
        studentName: learner.name,
        questions: owed.length,
      });
      continue;
    }

    // Most covered wins; the least-loaded mentor breaks the tie.
    const [mentorId, covered] = [...coverage.entries()].sort(
      (a, b) =>
        b[1].length - a[1].length ||
        (load.get(a[0]) ?? 0) - (load.get(b[0]) ?? 0) ||
        a[0].localeCompare(b[0]),
    )[0];

    const mentor = roster.find((s) => s.id === mentorId)!;
    load.set(mentorId, (load.get(mentorId) ?? 0) + 1);

    const coveredIds = new Set(covered.map((slot) => slot.question.id));
    pairs.push({
      learnerId: learner.id,
      learnerName: learner.name,
      mentorId,
      mentorName: mentor.name,
      questions: covered.map(named),
      uncovered: owed.filter((slot) => !coveredIds.has(slot.question.id)).map(named),
    });
  }

  return { paperId, pairs, reteachQuestions, unpaired };
}

/** A topic a child has been Orange or Pink on in more than one paper. */
export interface StrugglerTopic {
  topicId: string;
  topicName: string;
  /** How many different papers it came back in. */
  papers: number;
  /** How many papers put this topic in front of them at all. */
  opportunities: number;
  /** Questions in the band across all of them — the size of the problem. */
  questions: number;
}

/**
 * How often a topic has to go wrong before it is a pattern rather than a day.
 *
 * A raw count of two was the first bar, and against twenty papers it caught
 * almost everything: the class teacher opened a list naming eight children with
 * eleven topics each, nearly all of them "5 papers". A shortlist that names
 * 40% of the class with every topic against each name is not a shortlist.
 *
 * So the bar is a SHARE of the times that child actually met the topic, and it
 * is deliberately high: wrong in FOUR of every five papers that asked it. That
 * is a statement about the child rather than about how many papers the term
 * happened to contain, and it is the level at which the list stops describing
 * the whole class. At half, a merely average chapter still cleared it and every
 * child carried eleven of them.
 */
export const RECUR_SHARE = 0.8;

/** Two panels' worth of names is a plan; twenty is a spreadsheet. */
export const MOST_ATTENTION_LIMIT = 6;

/**
 * How much of a child's paper has to sit in a band before the teacher is the
 * next step rather than the homework.
 *
 * A quarter — on an eight-question paper, two questions. Fired on ONE question
 * these flags landed on 18 of 20 rows, which told a teacher nothing except
 * that the paper had five bands in it.
 */
export const NEEDS_TEACHER_SHARE = 0.25;

/** One band's share of the questions a child actually reached. */
export function bandShare(counts: BinCounts, bin: BinColor): number {
  const attempted = totalOf(counts);
  return attempted === 0 ? 0 : counts[bin] / attempted;
}

export interface RepeatStruggler {
  studentId: string;
  studentName: string;
  rollNumber: string;
  papersSat: number;
  averagePercent: number;
  /** Worst first: the topics that keep coming back. */
  repeatTopics: StrugglerTopic[];
  reteachQuestions: number;
}

/**
 * Who keeps needing the same thing.
 *
 * Every other teacher surface reads ONE paper, which is the wrong unit for this
 * question: a child who was Orange on quadratics in April, July and August does
 * not look different from a one-off bad morning until the papers are laid on top
 * of each other. So this walks every paper in scope and asks which topics come
 * BACK for the same child.
 *
 * A single Orange is not a struggler — it is a question. The bar is the same
 * topic in two or more separate papers, which is why `topicsThisPaper` is a set:
 * four Orange questions on one topic in one paper is one bad chapter, not four
 * strikes.
 *
 * Scoped by subject like everything else a teacher reads, so a subject teacher
 * is not handed a child's Mathematics history.
 */
export function listRepeatStrugglers(
  board: Board,
  grade: Grade,
  subjectIds?: Set<string>,
): RepeatStruggler[] {
  return [...tallyRepeats(board, grade, subjectIds).values()]
    .map((tally): RepeatStruggler => ({
      studentId: tally.student.id,
      studentName: tally.student.name,
      rollNumber: tally.student.rollNumber,
      papersSat: tally.papersSat,
      averagePercent: percent(tally.earned, tally.possible),
      reteachQuestions: tally.reteachQuestions,
      repeatTopics: recurringTopics(tally),
    }))
    .filter((row) => row.repeatTopics.length > 0)
    .sort(
      (a, b) =>
        b.repeatTopics.length - a.repeatTopics.length ||
        b.reteachQuestions - a.reteachQuestions ||
        a.averagePercent - b.averagePercent,
    )
    .slice(0, MOST_ATTENTION_LIMIT);
}

/**
 * One child's recurring topics — the same rule, uncapped, for their own report.
 *
 * The PTM report names these as pressure points, and the class console names
 * them against the child in "Students needing most attention". Both read this
 * tally, so the parent is told exactly what the teacher's shortlist says.
 */
export function repeatTopicsFor(
  studentId: string,
  board: Board,
  grade: Grade,
  subjectIds?: Set<string>,
): StrugglerTopic[] {
  const tally = tallyRepeats(board, grade, subjectIds).get(studentId);
  return tally ? recurringTopics(tally) : [];
}

interface RepeatTally {
  student: MockStudent;
  papersSat: number;
  earned: number;
  possible: number;
  reteachQuestions: number;
  topics: Map<string, StrugglerTopic>;
  opportunities: Map<string, number>;
}

/** Wrong more often than not, on a topic they have met more than once. */
function recurringTopics(tally: RepeatTally): StrugglerTopic[] {
  return [...tally.topics.values()]
    .map((topic) => ({ ...topic, opportunities: tally.opportunities.get(topic.topicId) ?? 0 }))
    .filter((topic) => topic.papers > 1 && topic.papers >= topic.opportunities * RECUR_SHARE)
    .sort((a, b) => b.papers - a.papers || b.questions - a.questions);
}

function tallyRepeats(
  board: Board,
  grade: Grade,
  subjectIds?: Set<string>,
): Map<string, RepeatTally> {
  const byStudent = new Map<string, RepeatTally>();

  for (const paper of papersFor(board, grade)) {
    if (subjectIds && !subjectIds.has(paper.subjectId)) continue;
    const slots = slotsOf(paper);

    for (const student of paperRoster(paper)) {
      const tally = byStudent.get(student.id) ?? {
        student,
        papersSat: 0,
        earned: 0,
        possible: 0,
        reteachQuestions: 0,
        topics: new Map<string, StrugglerTopic>(),
        opportunities: new Map<string, number>(),
      };
      tally.papersSat += 1;

      // Per paper, per topic: how many of its questions they met, and how many
      // landed in a band that needs the teacher. A topic only counts as
      // struggled THIS paper if it went wrong more often than not — one Orange
      // among four questions is a slip, and counting it marked every topic in
      // every paper, which is what made this list unreadable.
      const askedThisPaper = new Map<string, number>();
      const wrongThisPaper = new Map<string, number>();

      for (const slot of slots) {
        if (!answeredQuestion(student, slot.index, slot.question.id)) continue;
        askedThisPaper.set(slot.topicId, (askedThisPaper.get(slot.topicId) ?? 0) + 1);
        const bin = binFor(student.id, slot.question.id);
        tally.earned += marksFor(slot.question, bin);
        tally.possible += slot.question.maxMarks;
        if (!isReteach(bin)) continue;

        tally.reteachQuestions += 1;
        wrongThisPaper.set(slot.topicId, (wrongThisPaper.get(slot.topicId) ?? 0) + 1);
        const topic = tally.topics.get(slot.topicId) ?? {
          topicId: slot.topicId,
          topicName: slot.topicName,
          papers: 0,
          opportunities: 0,
          questions: 0,
        };
        topic.questions += 1;
        tally.topics.set(slot.topicId, topic);
      }

      for (const [topicId, asked] of askedThisPaper) {
        // The denominator: every topic this paper PUT IN FRONT of them, wrong
        // or not. Without it the bar counts how many papers the term happened
        // to contain rather than how often this child meets this topic.
        tally.opportunities.set(topicId, (tally.opportunities.get(topicId) ?? 0) + 1);

        const wrong = wrongThisPaper.get(topicId) ?? 0;
        if (wrong * 2 >= asked) tally.topics.get(topicId)!.papers += 1;
      }
      byStudent.set(student.id, tally);
    }
  }

  return byStudent;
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
        if (!answeredQuestion(student, slot.index, slot.question.id)) continue;
        const bin = binFor(student.id, slot.question.id);
        binCounts[bin] += 1;
        earned += marksFor(slot.question, bin);
        possible += slot.question.maxMarks;
      }
      return {
        // A paper published here opens the student's real sitting.
        studentPaperId: isLivePaper(paper.id)
          ? liveSessionId(student.id, paper.id)
          : studentPaperId(student.id, paper.id),
        studentId: student.id,
        studentName: student.name,
        rollNumber: student.rollNumber,
        percent: percent(earned, possible),
        submitted: submittedPaper(student, paper.id),
        binCounts,
      };
    })
    .sort((a, b) => a.percent - b.percent || a.rollNumber.localeCompare(b.rollNumber));
}

// ─────────────────────────── the parents' evening report ───────────────────────────

export interface PtmTopicProgress {
  topicId: string;
  topicName: string;
  subject: string;
  /** The band the topic sat in on the first paper that asked it, and on the last. */
  start: BinColor;
  end: BinColor;
  papers: number;
}

export interface PtmPressurePoint {
  kind: 'recurring' | 'time';
  topicName: string;
  subject: string;
  /** In words, with the numbers that make it a pattern rather than a day. */
  detail: string;
}

export interface PtmReport {
  studentId: string;
  studentName: string;
  rollNumber: string;
  gradeSection: string;
  board: Board;
  grade: Grade;
  /** The first and last paper this report reads — the term, as the child sat it. */
  termStart: string | null;
  termEnd: string | null;
  /** Null when the teacher reads every subject; otherwise the ones they may. */
  scopedTo: string[] | null;
  papersSat: number;
  averagePercent: number;
  /** Every question they reached, across every paper — the overall band analysis. */
  binCounts: BinCounts;
  bySubject: {
    subject: string;
    papers: number;
    averagePercent: number;
    firstPercent: number;
    lastPercent: number;
    binCounts: BinCounts;
  }[];
  progress: PtmTopicProgress[];
  strengths: { topicId: string; topicName: string; subject: string }[];
  growth: { topicId: string; topicName: string; subject: string; questions: number }[];
  pressurePoints: PtmPressurePoint[];
  nextSteps: string[];
  /**
   * Hours logged. The one figure here that is not derived from the papers — no
   * paper records practice time — so it is seeded per child, and the page says
   * it comes from the effort log.
   */
  effort: { totalHours: number; avgSessionMin: number; daysPerWeek: number };
}

/**
 * A share of a child's questions on one topic that ran past time, before it is
 * a pressure point rather than one slow morning. Half, over at least three.
 */
const TIME_PRESSURE_SHARE = 0.5;
const TIME_PRESSURE_MIN = 3;

/**
 * One child across the term, for a parents' evening.
 *
 * Built from exactly the papers the child's class sat — the same walk as
 * "Students needing most attention" — so what the parent is told agrees with
 * what the teacher's shortlist says. Nothing on it is rolled except the effort
 * hours, which no paper records. It used to be rolled end to end: every topic's
 * start and end band was a dice throw, and every child in the school was told
 * to drill trigonometric identities three days a week.
 */
export function buildPtmReport(studentId: string, subjectIds?: Set<string>): PtmReport | null {
  const student = studentById.get(studentId);
  if (!student) return null;

  const papers = papersFor(student.board, student.grade)
    .filter((p) => !subjectIds || subjectIds.has(p.subjectId))
    .filter((p) => paperRoster(p).some((s) => s.id === student.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const binCounts = emptyCounts();
  let earned = 0;
  let possible = 0;

  const subjects = new Map<
    string,
    { papers: number; earned: number; possible: number; percents: number[]; binCounts: BinCounts }
  >();
  // Per topic: the band it sat in on each paper that asked it, oldest first.
  const topicRuns = new Map<string, { topicName: string; subject: string; bands: BinColor[] }>();
  const reteachByTopic = new Map<string, number>();
  const timeByTopic = new Map<
    string,
    { topicName: string; subject: string; over: number; reached: number }
  >();

  for (const paper of papers) {
    const perTopic = new Map<string, BinCounts>();
    let paperEarned = 0;
    let paperPossible = 0;
    const subject = subjects.get(paper.subjectName) ?? {
      papers: 0,
      earned: 0,
      possible: 0,
      percents: [],
      binCounts: emptyCounts(),
    };

    for (const slot of slotsOf(paper)) {
      if (!answeredQuestion(student, slot.index, slot.question.id)) continue;
      const bin = binFor(student.id, slot.question.id);
      binCounts[bin] += 1;
      subject.binCounts[bin] += 1;
      paperEarned += marksFor(slot.question, bin);
      paperPossible += slot.question.maxMarks;

      const counts = perTopic.get(slot.topicId) ?? emptyCounts();
      counts[bin] += 1;
      perTopic.set(slot.topicId, counts);

      if (isReteach(bin)) {
        reteachByTopic.set(slot.topicId, (reteachByTopic.get(slot.topicId) ?? 0) + 1);
      }
      const time = timeByTopic.get(slot.topicId) ?? {
        topicName: slot.topicName,
        subject: paper.subjectName,
        over: 0,
        reached: 0,
      };
      time.reached += 1;
      if (ranOverTime(bin)) time.over += 1;
      timeByTopic.set(slot.topicId, time);
    }

    if (paperPossible === 0) continue;
    earned += paperEarned;
    possible += paperPossible;
    subject.papers += 1;
    subject.earned += paperEarned;
    subject.possible += paperPossible;
    subject.percents.push(percent(paperEarned, paperPossible));
    subjects.set(paper.subjectName, subject);

    for (const [topicId, counts] of perTopic) {
      const run = topicRuns.get(topicId) ?? {
        topicName: chapterById.get(topicId)?.name ?? '',
        subject: paper.subjectName,
        bands: [],
      };
      run.bands.push(medianBin(counts));
      topicRuns.set(topicId, run);
    }
  }

  const progress: PtmTopicProgress[] = [...topicRuns]
    // One paper is a reading, not a movement — a start and an end need two.
    .filter(([, run]) => run.bands.length > 1)
    .map(([topicId, run]) => ({
      topicId,
      topicName: run.topicName,
      subject: run.subject,
      start: run.bands[0],
      end: run.bands.at(-1)!,
      papers: run.bands.length,
    }))
    .sort(
      (a, b) =>
        a.subject.localeCompare(b.subject) || BIN_ORDER.indexOf(a.end) - BIN_ORDER.indexOf(b.end),
    );

  const strengths = progress
    .filter((t) => t.end === 'GREEN' || t.end === 'PURPLE')
    .slice(0, 3)
    .map(({ topicId, topicName, subject }) => ({ topicId, topicName, subject }));

  const growth = [...reteachByTopic]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([topicId, questions]) => ({
      topicId,
      topicName: topicRuns.get(topicId)?.topicName ?? chapterById.get(topicId)?.name ?? '',
      subject: topicRuns.get(topicId)?.subject ?? '',
      questions,
    }));

  const recurring = repeatTopicsFor(student.id, student.board, student.grade, subjectIds);
  const subjectOf = (topicId: string) => topicRuns.get(topicId)?.subject ?? '';
  const pressurePoints: PtmPressurePoint[] = [
    ...recurring.map((t) => ({
      kind: 'recurring' as const,
      topicName: t.topicName,
      subject: subjectOf(t.topicId),
      detail: `Went wrong in ${t.papers} of the ${t.opportunities} papers that asked it.`,
    })),
    ...[...timeByTopic.values()]
      .filter((t) => t.reached >= TIME_PRESSURE_MIN && t.over >= t.reached * TIME_PRESSURE_SHARE)
      .sort((a, b) => b.over / b.reached - a.over / a.reached)
      .slice(0, 3)
      .map((t) => ({
        kind: 'time' as const,
        topicName: t.topicName,
        subject: t.subject,
        detail: `Ran past the time on ${t.over} of ${t.reached} questions.`,
      })),
  ];

  const first = student.name.split(' ')[0];
  const nextSteps = [
    ...recurring
      .slice(0, 2)
      .map(
        (t) =>
          `Rebuild ${t.topicName} from the basics — the scaffold first, then the topic tutor. It has come back in ${t.papers} papers.`,
      ),
    ...pressurePoints
      .filter((p) => p.kind === 'time')
      .slice(0, 1)
      .map((p) => `Timed practice on ${p.topicName}: the method is there, the speed is not yet.`),
    ...strengths
      .slice(0, 1)
      .map(
        (s) =>
          `Keep ${s.topicName} warm with one practice set a week — it is ${first}’s strongest topic.`,
      ),
  ];

  return {
    studentId: student.id,
    studentName: student.name,
    rollNumber: student.rollNumber,
    gradeSection: `Grade ${student.grade === 'TEN' ? '10' : '12'} · ${student.section}`,
    board: student.board,
    grade: student.grade,
    termStart: papers[0]?.createdAt ?? null,
    termEnd: papers.at(-1)?.createdAt ?? null,
    scopedTo: subjectIds ? [...subjects.keys()].sort() : null,
    papersSat: [...subjects.values()].reduce((s, x) => s + x.papers, 0),
    averagePercent: percent(earned, possible),
    binCounts,
    bySubject: [...subjects]
      .map(([subject, s]) => ({
        subject,
        papers: s.papers,
        averagePercent: percent(s.earned, s.possible),
        firstPercent: s.percents[0] ?? 0,
        lastPercent: s.percents.at(-1) ?? 0,
        binCounts: s.binCounts,
      }))
      .sort((a, b) => a.subject.localeCompare(b.subject)),
    progress,
    strengths,
    growth,
    pressurePoints,
    nextSteps: nextSteps.length
      ? nextSteps
      : [`Keep the same rhythm — nothing in this term’s papers is pulling ${first} back.`],
    effort: {
      totalHours: pick(`${student.id}:hours`, 28, 72),
      avgSessionMin: pick(`${student.id}:session`, 20, 45),
      daysPerWeek: pick(`${student.id}:days`, 3, 6),
    },
  };
}
