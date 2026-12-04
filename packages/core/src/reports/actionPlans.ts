/**
 * The teacher's readings of a paper — pure, over a loaded `PaperSitting`.
 *
 * `/reports/:spId/mastery-sheet` is the student's own sheet. A teacher reads the
 * same paper other ways, and every one of them is built here from ONE input, so
 * they cannot disagree:
 *
 *   • the CLASS action plan — one paper across one class, cut by topic, with
 *     the band split per question and the names the re-teach is for;
 *   • the STUDENT action plan — one child's copy of the same, sorted by topic;
 *   • the peer pairing — who can teach whom on this paper;
 *   • and, across several sittings, the repeat strugglers and the term report.
 *
 * Both plans are the schools' printed `Teacher Report` and `Student Action
 * Plan` re-cut to CWY's five bands: the four distribution columns the original
 * spends on 90-100 / 60-90 / 0-60 / QNA become Green · Purple · Blue · Orange ·
 * Pink plus the QNA, because a band says HOW a mark was earned.
 *
 * Every figure is read off `QuestionResult` — the band and the marks the worker
 * finalised — and `Attempt.secondsTaken`. Nothing is estimated from a band. The
 * rule that keeps the surfaces honest is the prototype's: a class figure is the
 * sum of the student figures under it.
 *
 * Who counts, precisely:
 *   - the ROSTER is the class (the loader decides which children that is);
 *   - a child with no sitting has not started the paper — they count toward
 *     "submitted of total" and nowhere else;
 *   - a child who started but has no result on a question did not reach it —
 *     that is QNA, never a band. Pink means three attempts and no solve;
 *   - an unreached question still costs its marks once the paper is
 *     submitted (`countsTowardMarks`), exactly as it does on the mastery sheet.
 */
import type {
  ActionPlanHeader,
  BandStudent,
  BinColor,
  BinCounts,
  ClassActionPlanReport,
  ClassPlanOption,
  ClassQuestionRow,
  ClassTopicSection,
  FocusTopic,
  PairedQuestion,
  PairingPlan,
  QuestionType,
  RepeatStruggler,
  ReteachBin,
  ReteachStudent,
  StrugglerTopic,
  StudentActionPlanReport,
  StudentPlanOption,
  StudentQuestionRow,
  StudentTopicSection,
  TermReport,
  TopicPlace,
} from '@cwy/config/contracts';
import {
  BAND_ACTION,
  NEEDS_RETEACH,
  QUESTION_DESCRIPTOR,
  REPORT_BIN_ORDER,
  binTotal,
  emptyBinCounts,
  medianBin,
} from '@cwy/config/contracts';

// ─────────────────────────── the input ───────────────────────────

export interface SittingQuestion {
  id: string;
  /** 1-based position in the paper. */
  qNumber: number;
  type: QuestionType;
  maxMarks: number;
  allocatedSeconds: number;
  subtopicId: string;
  subtopicName: string;
  /** A CHAPTER id — the UI calls it a topic. */
  topicId: string;
  topicName: string;
  /** The topic's place in its unit, and the unit's in its subject: syllabus order. */
  topicOrder: number;
  unitId: string;
  unitName: string;
  unitOrder: number;
  commonErrors: { description: string; weight: number }[];
  markingScheme: string | null;
}

export interface SittingStudent {
  id: string;
  name: string;
  rollNumber: string;
}

export interface SittingResult {
  bin: BinColor;
  earnedMarks: number;
  secondsTaken: number;
  overTime: boolean;
}

export interface StudentSitting {
  studentPaperId: string;
  submitted: boolean;
  /** Keyed by question id. A missing key is a question not reached. */
  results: Map<string, SittingResult>;
  /** Pending AI or teacher review never counts as a wrong or blank answer. */
  pendingQuestionIds?: Set<string>;
}

/** One paper as one class sat it. */
export interface PaperSitting {
  header: ActionPlanHeader;
  subjectId: string;
  subjectName: string;
  questions: SittingQuestion[];
  roster: SittingStudent[];
  /** Keyed by student id; only children who started the paper are present. */
  sittings: Map<string, StudentSitting>;
}

// ─────────────────────────── small helpers ───────────────────────────

const isReteach = (bin: BinColor): boolean => NEEDS_RETEACH.includes(bin);

/**
 * Whether a question's marks belong in a child's denominator. One they reached
 * always does. One they did not reach counts as nought once the paper is
 * SUBMITTED — the chance has passed — and not before, while it is still ahead
 * of them. The mastery sheet reads this same rule: when the teacher's figure
 * left submitted blanks out, a child with one of two questions right read 100%
 * here and 50% on their own sheet.
 */
export const countsTowardMarks = (reached: boolean, submitted: boolean, pending = false): boolean =>
  !pending && (reached || submitted);

const percent = (earned: number, possible: number): number =>
  possible > 0 ? Math.round((earned / possible) * 100) : 0;

/** Marks to one decimal — half marks are real, three decimals are noise. */
const round1 = (n: number): number => Math.round(n * 10) / 10;

function addCounts(into: BinCounts, from: BinCounts): void {
  for (const bin of REPORT_BIN_ORDER) into[bin] += from[bin];
}

/** Best first, and where two tie on marks the faster band wins. */
function byStrength<T extends { averagePercent: number; bin: BinColor }>(a: T, b: T): number {
  return (
    b.averagePercent - a.averagePercent ||
    REPORT_BIN_ORDER.indexOf(a.bin) - REPORT_BIN_ORDER.indexOf(b.bin)
  );
}

const resultOf = (
  sitting: PaperSitting,
  studentId: string,
  questionId: string,
): SittingResult | null => sitting.sittings.get(studentId)?.results.get(questionId) ?? null;

/** Where a topic sits — what a topic block, chip or line names besides its rows. */
const placeOf = (q: SittingQuestion): TopicPlace => ({
  topicId: q.topicId,
  topicName: q.topicName,
  unitId: q.unitId,
  unitName: q.unitName,
});

/** Group rows under their topic, keeping the paper's order inside each group. */
function groupByTopic<R>(questions: SittingQuestion[], rows: R[]): (TopicPlace & { rows: R[] })[] {
  const groups = new Map<string, TopicPlace & { rows: R[] }>();
  questions.forEach((q, i) => {
    const group = groups.get(q.topicId) ?? { ...placeOf(q), rows: [] };
    group.rows.push(rows[i]);
    groups.set(q.topicId, group);
  });
  return [...groups.values()];
}

/** The weakest topics, lifted to the top of a sheet that ranks best first. */
function focusFrom<
  T extends { topicName: string; unitName: string; averagePercent: number; bin: BinColor },
>(topics: T[]): FocusTopic[] {
  const weakest = topics.filter((t) => isReteach(t.bin));
  return (weakest.length > 0 ? weakest : topics.slice(-2))
    .slice(-3)
    .reverse()
    .map((t) => ({
      topicName: t.topicName,
      unitName: t.unitName,
      averagePercent: t.averagePercent,
      bin: t.bin,
      action: BAND_ACTION[t.bin],
    }));
}

// ─────────────────────────── the class plan ───────────────────────────

interface QuestionStats {
  binCounts: BinCounts;
  earned: number;
  possible: number;
  notAttempted: number;
  reteachStudents: ReteachStudent[];
  averagePercent: number;
  averageSeconds: number;
  wholeClass: boolean;
}

/** The class's numbers on one question, computed once and read by every plan. */
function classStatsFor(sitting: PaperSitting, question: SittingQuestion): QuestionStats {
  const binCounts = emptyBinCounts();
  const reteachStudents: ReteachStudent[] = [];
  let notAttempted = 0;
  let earned = 0;
  let possible = 0;
  let seconds = 0;

  for (const student of sitting.roster) {
    const own = sitting.sittings.get(student.id);
    if (!own) continue;
    if (own.pendingQuestionIds?.has(question.id)) continue;
    const result = own.results.get(question.id) ?? null;
    if (countsTowardMarks(Boolean(result), own.submitted)) possible += question.maxMarks;
    if (!result) {
      notAttempted += 1;
      continue;
    }
    binCounts[result.bin] += 1;
    earned += result.earnedMarks;
    seconds += result.secondsTaken;
    if (result.bin === 'ORANGE' || result.bin === 'PINK') {
      reteachStudents.push({ studentId: student.id, name: student.name, bin: result.bin });
    }
  }

  const reached = binTotal(binCounts);
  return {
    binCounts,
    earned,
    possible,
    notAttempted,
    reteachStudents,
    averagePercent: percent(earned, possible),
    // Averaged over who REACHED it: counting the rest as nought seconds would
    // report the hardest questions on the paper as the quickest.
    averageSeconds: reached > 0 ? Math.round(seconds / reached) : 0,
    // Half the class or more in Orange/Pink is no longer a list of names; it
    // is the lesson.
    wholeClass: reached > 0 && (binCounts.ORANGE + binCounts.PINK) * 2 >= reached,
  };
}

function chapterFooter(
  rows: ClassQuestionRow[],
  earned: number,
  possible: number,
  sat: number,
  maxMarks: number,
  wholePaper: boolean,
) {
  const marksLost = sat ? round1((possible - earned) / sat) : 0;
  return {
    questionsToReteach: rows.filter((r) => isReteach(r.bin)).length,
    peerReady: rows.filter((r) => r.binCounts.GREEN > 0).length,
    notAttempted: rows.reduce((sum, r) => sum + r.notAttempted, 0),
    marksLost,
    marksLostNote: marksLost
      ? `${marksLost} of ${maxMarks} marks per student are still on the table${wholePaper ? '' : ' in this chapter'}.`
      : wholePaper
        ? 'Nothing left on the table — this class has the whole paper.'
        : 'Nothing left on the table — this class has this chapter.',
  };
}

export function buildClassActionPlan(sitting: PaperSitting): ClassActionPlanReport {
  const { questions, roster } = sitting;
  const sat = roster.filter((s) => sitting.sittings.has(s.id)).length;

  const stats = questions.map((q) => classStatsFor(sitting, q));
  const rows: ClassQuestionRow[] = questions.map((q, i) => ({
    questionId: q.id,
    qNumber: q.qNumber,
    type: q.type,
    descriptor: QUESTION_DESCRIPTOR[q.type],
    subtopicName: q.subtopicName,
    maxMarks: q.maxMarks,
    averagePercent: stats[i]!.averagePercent,
    bin: medianBin(stats[i]!.binCounts),
    binCounts: stats[i]!.binCounts,
    notAttempted: stats[i]!.notAttempted,
    reteachStudents: stats[i]!.reteachStudents,
    wholeClass: stats[i]!.wholeClass,
    allocatedSeconds: q.allocatedSeconds,
    averageSeconds: stats[i]!.averageSeconds,
    commonError: q.commonErrors[0]?.description ?? '',
  }));

  // Earned and possible per row, kept beside it so the chapter and paper sums
  // are sums of the same numbers the rows print.
  const earnedOf = new Map(
    questions.map((q, i) => [q.id, { earned: stats[i]!.earned, possible: stats[i]!.possible }]),
  );

  const topics: ClassTopicSection[] = groupByTopic(questions, rows)
    .map((group) => {
      const binCounts = emptyBinCounts();
      let earned = 0;
      let possible = 0;
      for (const row of group.rows) {
        addCounts(binCounts, row.binCounts);
        earned += earnedOf.get(row.questionId)!.earned;
        possible += earnedOf.get(row.questionId)!.possible;
      }
      const chapterMarks = group.rows.reduce((sum, r) => sum + r.maxMarks, 0);
      return {
        topicId: group.topicId,
        topicName: group.topicName,
        unitId: group.unitId,
        unitName: group.unitName,
        averagePercent: percent(earned, possible),
        bin: medianBin(binCounts),
        binCounts,
        rows: [...group.rows].sort(byStrength),
        footer: chapterFooter(group.rows, earned, possible, sat, chapterMarks, false),
      };
    })
    .sort(byStrength);

  const binCounts = emptyBinCounts();
  for (const topic of topics) addCounts(binCounts, topic.binCounts);
  let earned = 0;
  let possible = 0;
  for (const value of earnedOf.values()) {
    earned += value.earned;
    possible += value.possible;
  }

  const bandStudents = splitByBand(rows, roster);
  const totalMarks = questions.reduce((sum, q) => sum + q.maxMarks, 0);

  return {
    header: sitting.header,
    submitted: roster.filter((s) => sitting.sittings.get(s.id)?.submitted).length,
    totalStudents: roster.length,
    classAveragePercent: percent(earned, possible),
    binCounts,
    topics,
    startHere: focusFrom(topics),
    footer: {
      ...chapterFooter(rows, earned, possible, sat, totalMarks, true),
      topicsToReteach: topics.filter((t) => isReteach(t.bin)).length,
    },
    bandStudents,
    clearOfReteach: sat - bandStudents.PINK.length - bandStudents.ORANGE.length,
  };
}

/**
 * Read the per-question re-teach lists back as children. Derived from the
 * rows, so a name in the split is exactly a name under that question.
 */
function splitByBand(
  rows: ClassQuestionRow[],
  roster: SittingStudent[],
): Record<ReteachBin, BandStudent[]> {
  const rollOf = new Map(roster.map((s) => [s.id, s.rollNumber]));
  const byStudent = new Map<string, BandStudent>();
  for (const row of [...rows].sort((a, b) => a.qNumber - b.qNumber)) {
    for (const s of row.reteachStudents) {
      const entry = byStudent.get(s.studentId) ?? {
        studentId: s.studentId,
        name: s.name,
        rollNumber: rollOf.get(s.studentId) ?? '—',
        pink: [],
        orange: [],
      };
      (s.bin === 'PINK' ? entry.pink : entry.orange).push(row.qNumber);
      byStudent.set(s.studentId, entry);
    }
  }
  const all = [...byStudent.values()];
  const order = (key: 'pink' | 'orange') => (a: BandStudent, b: BandStudent) =>
    b[key].length - a[key].length ||
    a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true });
  return {
    PINK: all.filter((s) => s.pink.length > 0).sort(order('pink')),
    ORANGE: all.filter((s) => s.pink.length === 0).sort(order('orange')),
  };
}

/** The picker card for one (paper × class). */
export function classPlanOption(sitting: PaperSitting): ClassPlanOption {
  const plan = buildClassActionPlan(sitting);
  return {
    paperId: sitting.header.paperId,
    classroomId: sitting.header.classroomId,
    classroomName: sitting.header.className,
    title: sitting.header.paperTitle,
    subject: sitting.subjectName,
    mode: sitting.header.mode,
    date: sitting.header.date,
    classAveragePercent: plan.classAveragePercent,
    submitted: plan.submitted,
    totalStudents: plan.totalStudents,
    binCounts: plan.binCounts,
  };
}

export interface ClassOnQuestion {
  /** Children in this class who reached the question. */
  reached: number;
}

/**
 * How many of one class reached one question — the only class figure the
 * helplines can stand behind.
 *
 * It used to go further: "lost by" per marking step and a count per common
 * mistake. Neither had evidence under it. Marks are stored per question, not
 * per step or per slip, and they carry the attempt multiplier — a right answer
 * on the second attempt earns half — so a correct Blue answer read as a child
 * who stopped halfway through the scheme, and the mistake counts were the
 * dropped marks shared out in the bank's proportions. The panel now shows the
 * scheme and the mistakes uncounted rather than counts nobody observed.
 */
export function classOnQuestion(sitting: PaperSitting, questionId: string): ClassOnQuestion | null {
  const question = sitting.questions.find((q) => q.id === questionId);
  if (!question) return null;
  return { reached: binTotal(classStatsFor(sitting, question).binCounts) };
}

// ─────────────────────────── the student plan ───────────────────────────

export function buildStudentActionPlan(
  sitting: PaperSitting,
  studentId: string,
): StudentActionPlanReport | null {
  const student = sitting.roster.find((s) => s.id === studentId);
  const own = sitting.sittings.get(studentId);
  if (!student || !own) return null;

  const rows: StudentQuestionRow[] = sitting.questions.map((q) => {
    const result = own.results.get(q.id) ?? null;
    return {
      questionId: q.id,
      qNumber: q.qNumber,
      type: q.type,
      descriptor: QUESTION_DESCRIPTOR[q.type],
      subtopicName: q.subtopicName,
      maxMarks: q.maxMarks,
      marksObtained: result?.earnedMarks ?? 0,
      bin: result?.bin ?? null,
      action: own.pendingQuestionIds?.has(q.id)
        ? 'Awaiting grading or teacher review — no grade assigned'
        : result
          ? BAND_ACTION[result.bin]
          : 'Not reached — take it in class',
      awaitingReview: own.pendingQuestionIds?.has(q.id) ?? false,
      attempted: Boolean(result),
      classAveragePercent: classStatsFor(sitting, q).averagePercent,
    };
  });

  const topics: StudentTopicSection[] = groupByTopic(sitting.questions, rows)
    .map((group) => {
      const binCounts = emptyBinCounts();
      let earned = 0;
      let possible = 0;
      for (const row of group.rows) {
        if (countsTowardMarks(row.attempted, own.submitted, row.awaitingReview))
          possible += row.maxMarks;
        if (!row.bin) continue;
        binCounts[row.bin] += 1;
        earned += row.marksObtained;
      }
      return {
        topicId: group.topicId,
        topicName: group.topicName,
        unitId: group.unitId,
        unitName: group.unitName,
        earned: round1(earned),
        possible,
        averagePercent: percent(earned, possible),
        bin: medianBin(binCounts),
        binCounts,
        // Unreached questions sink to the bottom of their topic: a zero among
        // real marks reads as a score rather than as an absence.
        rows: [...group.rows].sort(
          (a, b) =>
            Number(b.attempted) - Number(a.attempted) ||
            REPORT_BIN_ORDER.indexOf(a.bin ?? 'PINK') - REPORT_BIN_ORDER.indexOf(b.bin ?? 'PINK') ||
            a.qNumber - b.qNumber,
        ),
      };
    })
    .sort(byStrength);

  const binCounts = emptyBinCounts();
  for (const row of rows) if (row.bin) binCounts[row.bin] += 1;
  const totalEarned = round1(rows.reduce((sum, r) => sum + r.marksObtained, 0));
  const totalPossible = rows.reduce(
    (sum, r) =>
      sum + (countsTowardMarks(r.attempted, own.submitted, r.awaitingReview) ? r.maxMarks : 0),
    0,
  );
  const paperMarks = sitting.questions.reduce(
    (sum, q) => sum + (own.pendingQuestionIds?.has(q.id) ? 0 : q.maxMarks),
    0,
  );
  const marksWaiting = round1(paperMarks - totalEarned);
  const focus = topics.filter((t) => isReteach(t.bin));

  return {
    header: {
      ...sitting.header,
      studentPaperId: own.studentPaperId,
      studentId,
      studentName: student.name,
      rollNumber: student.rollNumber,
      totalEarned,
      totalPossible,
      percent: percent(totalEarned, totalPossible),
      classAveragePercent: buildClassActionPlan(sitting).classAveragePercent,
      submitted: own.submitted,
    },
    binCounts,
    topics,
    focus: focusFrom(topics),
    footer: {
      topicsMastered: topics.filter((t) => t.bin === 'GREEN' || t.bin === 'PURPLE').length,
      topicsToReteach: focus.length,
      notAttempted: rows.filter((r) => !r.attempted && !r.awaitingReview).length,
      marksWaiting,
      marksWaitingNote: own.pendingQuestionIds?.size
        ? 'Answers awaiting grading or teacher review are excluded from these marks.'
        : marksWaiting
          ? `Clear these on the first attempt and ${marksWaiting} mark${marksWaiting === 1 ? '' : 's'} come back.`
          : 'Nothing left on the table — every mark in this paper is theirs.',
    },
  };
}

/** The class that sat one paper, weakest first — the order a teacher works in. */
export function listStudentPlans(sitting: PaperSitting): StudentPlanOption[] {
  return sitting.roster
    .map((student): StudentPlanOption => {
      const own = sitting.sittings.get(student.id);
      const binCounts = emptyBinCounts();
      let earned = 0;
      let possible = 0;
      for (const q of sitting.questions) {
        const result = own?.results.get(q.id);
        if (
          own &&
          countsTowardMarks(Boolean(result), own.submitted, own.pendingQuestionIds?.has(q.id))
        )
          possible += q.maxMarks;
        if (!result) continue;
        binCounts[result.bin] += 1;
        earned += result.earnedMarks;
      }
      return {
        studentPaperId: own?.studentPaperId ?? null,
        studentId: student.id,
        studentName: student.name,
        rollNumber: student.rollNumber,
        percent: percent(earned, possible),
        submitted: own ? own.submitted : null,
        binCounts,
      };
    })
    .sort(
      (a, b) =>
        // Not started sinks to the end: there is nothing to read yet.
        Number(a.submitted === null) - Number(b.submitted === null) ||
        a.percent - b.percent ||
        a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }),
    );
}

// ─────────────────────────── peer pairing ───────────────────────────

/**
 * Past this share of the class in Orange on one question, pairing is the wrong
 * tool: there are not enough people who solved it to go round. The client set
 * the bar at 40%.
 */
export const RETEACH_SHARE = 0.4;

/** Full marks on the day — the two bands that can actually teach a question. */
const CAN_TEACH: BinColor[] = ['GREEN', 'PURPLE'];

/** Who owes work a peer can give. Pink never pairs. */
const CAN_LEARN: BinColor[] = ['BLUE', 'ORANGE'];

/**
 * Who can teach whom, on this paper.
 *
 * Derived fresh every time: a pairing is a fact about one morning's work, not a
 * label. The rules, in order:
 *
 *   - a question ≥40% of the class got Orange on is pulled out and flagged for
 *     re-teaching instead;
 *   - Pink never pairs — a child who never started needs the teacher, and
 *     handing them a peer is how a struggling child gets quietly parked;
 *   - Blue and Orange pair, Orange first;
 *   - ONE mentor per learner, the one who covers most of what they owe; mentor
 *     load is spread on ties so one strong child is not handed the class.
 */
export function buildPeerPairing(sitting: PaperSitting): PairingPlan {
  const roster = sitting.roster.filter((s) => sitting.sittings.has(s.id));
  const named = (q: SittingQuestion): PairedQuestion => ({
    questionId: q.id,
    qNumber: q.qNumber,
    subtopicName: q.subtopicName,
  });
  const binAt = (student: SittingStudent, q: SittingQuestion): BinColor | null =>
    resultOf(sitting, student.id, q.id)?.bin ?? null;

  const reteachQuestions: PairingPlan['reteachQuestions'] = [];
  const pairable: SittingQuestion[] = [];
  for (const q of sitting.questions) {
    let reached = 0;
    let orange = 0;
    for (const student of roster) {
      const bin = binAt(student, q);
      if (!bin) continue;
      reached += 1;
      if (bin === 'ORANGE') orange += 1;
    }
    const share = reached > 0 ? orange / reached : 0;
    if (share >= RETEACH_SHARE) {
      reteachQuestions.push({ ...named(q), orangePercent: Math.round(share * 100) });
    } else {
      pairable.push(q);
    }
  }

  const mentorsFor = new Map<string, SittingStudent[]>();
  for (const q of pairable) {
    mentorsFor.set(
      q.id,
      roster.filter((s) => {
        const bin = binAt(s, q);
        return bin !== null && CAN_TEACH.includes(bin);
      }),
    );
  }

  const load = new Map<string, number>();
  const pairs: PairingPlan['pairs'] = [];
  const unpaired: PairingPlan['unpaired'] = [];

  for (const learner of roster) {
    const owed = pairable
      .filter((q) => {
        const bin = binAt(learner, q);
        return bin !== null && CAN_LEARN.includes(bin);
      })
      .sort((a, b) => {
        const rank = (q: SittingQuestion) => (binAt(learner, q) === 'ORANGE' ? 0 : 1);
        return rank(a) - rank(b) || a.qNumber - b.qNumber;
      });
    if (owed.length === 0) continue;

    const coverage = new Map<string, SittingQuestion[]>();
    for (const q of owed) {
      for (const mentor of mentorsFor.get(q.id) ?? []) {
        if (mentor.id === learner.id) continue;
        coverage.set(mentor.id, [...(coverage.get(mentor.id) ?? []), q]);
      }
    }

    if (coverage.size === 0) {
      unpaired.push({ studentId: learner.id, studentName: learner.name, questions: owed.length });
      continue;
    }

    const [mentorId, covered] = [...coverage.entries()].sort(
      (a, b) =>
        b[1].length - a[1].length ||
        (load.get(a[0]) ?? 0) - (load.get(b[0]) ?? 0) ||
        a[0].localeCompare(b[0]),
    )[0]!;
    const mentor = roster.find((s) => s.id === mentorId)!;
    load.set(mentorId, (load.get(mentorId) ?? 0) + 1);

    const coveredIds = new Set(covered.map((q) => q.id));
    pairs.push({
      learnerId: learner.id,
      learnerName: learner.name,
      mentorId,
      mentorName: mentor.name,
      questions: covered.map(named),
      uncovered: owed.filter((q) => !coveredIds.has(q.id)).map(named),
    });
  }

  return { paperId: sitting.header.paperId, pairs, reteachQuestions, unpaired };
}

// ─────────────────────────── across papers ───────────────────────────

/**
 * How often a topic has to go wrong before it is a pattern rather than a day:
 * a SHARE of the times that child actually met it, and deliberately high —
 * wrong in four of every five papers that asked it. At half, a merely average
 * chapter cleared it and every child carried eleven of them.
 */
export const RECUR_SHARE = 0.8;

/** Two panels' worth of names is a plan; twenty is a spreadsheet. */
export const MOST_ATTENTION_LIMIT = 6;

/**
 * How much of a child's paper has to sit in a band before the teacher is the
 * next step rather than the homework. A quarter — fired on ONE question the
 * flags landed on nearly every row and stopped meaning anything.
 */
export const NEEDS_TEACHER_SHARE = 0.25;

interface RepeatTally {
  student: SittingStudent;
  papersSat: number;
  earned: number;
  possible: number;
  reteachQuestions: number;
  topics: Map<string, StrugglerTopic>;
  opportunities: Map<string, number>;
}

/**
 * Per child, across every sitting given: which topics come BACK.
 *
 * A topic counts as struggled in one paper only if most of its questions there
 * went Orange or Pink — one Orange among four questions is a slip. It recurs
 * when it was struggled in more than one paper AND in at least `RECUR_SHARE`
 * of the papers that asked it.
 */
function tallyRepeats(sittings: PaperSitting[]): Map<string, RepeatTally> {
  const byStudent = new Map<string, RepeatTally>();

  for (const sitting of sittings) {
    for (const student of sitting.roster) {
      const own = sitting.sittings.get(student.id);
      if (!own || own.results.size === 0) continue;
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

      const asked = new Map<string, number>();
      const wrong = new Map<string, number>();
      for (const q of sitting.questions) {
        const result = own.results.get(q.id);
        if (countsTowardMarks(Boolean(result), own.submitted, own.pendingQuestionIds?.has(q.id)))
          tally.possible += q.maxMarks;
        if (!result) continue;
        asked.set(q.topicId, (asked.get(q.topicId) ?? 0) + 1);
        tally.earned += result.earnedMarks;
        if (!isReteach(result.bin)) continue;

        tally.reteachQuestions += 1;
        wrong.set(q.topicId, (wrong.get(q.topicId) ?? 0) + 1);
        const topic = tally.topics.get(q.topicId) ?? {
          ...placeOf(q),
          papers: 0,
          opportunities: 0,
          questions: 0,
        };
        topic.questions += 1;
        tally.topics.set(q.topicId, topic);
      }

      for (const [topicId, count] of asked) {
        tally.opportunities.set(topicId, (tally.opportunities.get(topicId) ?? 0) + 1);
        if ((wrong.get(topicId) ?? 0) * 2 >= count) tally.topics.get(topicId)!.papers += 1;
      }
      byStudent.set(student.id, tally);
    }
  }
  return byStudent;
}

function recurringTopics(tally: RepeatTally): StrugglerTopic[] {
  return [...tally.topics.values()]
    .map((topic) => ({ ...topic, opportunities: tally.opportunities.get(topic.topicId) ?? 0 }))
    .filter((topic) => topic.papers > 1 && topic.papers >= topic.opportunities * RECUR_SHARE)
    .sort((a, b) => b.papers - a.papers || b.questions - a.questions);
}

/** Who keeps needing the same thing, across the sittings in scope. */
export function listRepeatStrugglers(sittings: PaperSitting[]): RepeatStruggler[] {
  return [...tallyRepeats(sittings).values()]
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

// ─────────────────────────── the term report ───────────────────────────

/** A topic's questions running over time, before it is a pressure point. */
const TIME_PRESSURE_SHARE = 0.5;
const TIME_PRESSURE_MIN = 3;

export interface TermReportStudent {
  id: string;
  name: string;
  rollNumber: string;
  gradeSection: string;
  board: TermReport['board'];
  grade: TermReport['grade'];
}

/**
 * One child across the term, for a parents' evening.
 *
 * Built from the child's own sittings, through the same tally as "Students
 * needing most attention", so the parent is told what the teacher's shortlist
 * says. `scopedTo` names the subjects when the reader may not see all of them,
 * so a parent is never handed a Science report believing it is the whole child.
 */
export function buildTermReport(
  student: TermReportStudent,
  sittings: PaperSitting[],
  scopedTo: string[] | null,
  effort: TermReport['effort'],
): TermReport {
  const ordered = [...sittings].sort((a, b) => a.header.date.localeCompare(b.header.date));
  const binCounts = emptyBinCounts();
  let earned = 0;
  let possible = 0;

  const subjects = new Map<
    string,
    { papers: number; earned: number; possible: number; percents: number[]; binCounts: BinCounts }
  >();
  /** A topic as the term met it: where it sits, and its band on each paper that asked it. */
  const topicRuns = new Map<
    string,
    TopicPlace & { subject: string; unitOrder: number; topicOrder: number; bands: BinColor[] }
  >();
  const reteachByTopic = new Map<string, number>();
  const timeByTopic = new Map<
    string,
    TopicPlace & { subject: string; over: number; reached: number }
  >();
  const sat: PaperSitting[] = [];

  for (const sitting of ordered) {
    const own = sitting.sittings.get(student.id);
    if (!own || own.results.size === 0) continue;
    sat.push(sitting);
    const subjectName = sitting.subjectName;
    const subject = subjects.get(subjectName) ?? {
      papers: 0,
      earned: 0,
      possible: 0,
      percents: [],
      binCounts: emptyBinCounts(),
    };
    const perTopic = new Map<string, BinCounts>();
    let paperEarned = 0;
    let paperPossible = 0;

    for (const q of sitting.questions) {
      const result = own.results.get(q.id);
      if (countsTowardMarks(Boolean(result), own.submitted, own.pendingQuestionIds?.has(q.id)))
        paperPossible += q.maxMarks;
      if (!result) continue;
      binCounts[result.bin] += 1;
      subject.binCounts[result.bin] += 1;
      paperEarned += result.earnedMarks;

      const counts = perTopic.get(q.topicId) ?? emptyBinCounts();
      counts[result.bin] += 1;
      perTopic.set(q.topicId, counts);
      if (isReteach(result.bin)) {
        reteachByTopic.set(q.topicId, (reteachByTopic.get(q.topicId) ?? 0) + 1);
      }
      const time = timeByTopic.get(q.topicId) ?? {
        ...placeOf(q),
        subject: subjectName,
        over: 0,
        reached: 0,
      };
      time.reached += 1;
      if (result.overTime) time.over += 1;
      timeByTopic.set(q.topicId, time);

      if (!topicRuns.has(q.topicId)) {
        topicRuns.set(q.topicId, {
          ...placeOf(q),
          subject: subjectName,
          unitOrder: q.unitOrder,
          topicOrder: q.topicOrder,
          bands: [],
        });
      }
    }

    earned += paperEarned;
    possible += paperPossible;
    subject.papers += 1;
    subject.earned += paperEarned;
    subject.possible += paperPossible;
    subject.percents.push(percent(paperEarned, paperPossible));
    subjects.set(subjectName, subject);
    for (const [topicId, counts] of perTopic) topicRuns.get(topicId)!.bands.push(medianBin(counts));
  }

  // In syllabus order — subject, unit, topic — so the sheet reads as one list
  // per unit. The unit's name breaks a tie in its order, which keeps a unit's
  // topics together where an operator left every unit at the default order.
  const progress = [...topicRuns.values()]
    // One paper is a reading, not a movement — a start and an end need two.
    .filter((run) => run.bands.length > 1)
    .sort(
      (a, b) =>
        a.subject.localeCompare(b.subject) ||
        a.unitOrder - b.unitOrder ||
        a.unitName.localeCompare(b.unitName) ||
        a.topicOrder - b.topicOrder,
    )
    .map((run) => ({
      topicId: run.topicId,
      topicName: run.topicName,
      unitId: run.unitId,
      unitName: run.unitName,
      subject: run.subject,
      start: run.bands[0]!,
      end: run.bands.at(-1)!,
      papers: run.bands.length,
    }));

  // Strengths stay ranked by band within a subject, Green before Purple: the
  // three named are the strongest, not the first three in the syllabus.
  const strengths = [...progress]
    .filter((t) => t.end === 'GREEN' || t.end === 'PURPLE')
    .sort(
      (a, b) =>
        a.subject.localeCompare(b.subject) ||
        REPORT_BIN_ORDER.indexOf(a.end) - REPORT_BIN_ORDER.indexOf(b.end),
    )
    .slice(0, 3)
    .map(({ topicId, topicName, unitId, unitName, subject }) => ({
      topicId,
      topicName,
      unitId,
      unitName,
      subject,
    }));

  const growth = [...reteachByTopic]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .flatMap(([topicId, questions]) => {
      const run = topicRuns.get(topicId);
      return run
        ? [
            {
              topicId,
              topicName: run.topicName,
              unitId: run.unitId,
              unitName: run.unitName,
              subject: run.subject,
              questions,
            },
          ]
        : [];
    });

  const tally = tallyRepeats(sat).get(student.id);
  const recurring = tally ? recurringTopics(tally) : [];
  const subjectOf = (topicId: string) => topicRuns.get(topicId)?.subject ?? '';
  const pressurePoints: TermReport['pressurePoints'] = [
    ...recurring.map((t) => ({
      kind: 'recurring' as const,
      topicName: t.topicName,
      unitId: t.unitId,
      unitName: t.unitName,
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
        unitId: t.unitId,
        unitName: t.unitName,
        subject: t.subject,
        detail: `Ran past the time on ${t.over} of ${t.reached} questions.`,
      })),
  ];

  const first = student.name.split(' ')[0] ?? student.name;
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
    gradeSection: student.gradeSection,
    board: student.board,
    grade: student.grade,
    termStart: sat[0]?.header.date ?? null,
    termEnd: sat.at(-1)?.header.date ?? null,
    scopedTo,
    papersSat: sat.length,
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
    effort,
  };
}
