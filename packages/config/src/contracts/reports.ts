import { z } from 'zod';
import type {
  Board,
  Grade,
  BinColor,
  PaperMode,
  QuestionType,
  HomeworkItem,
  TopicUnit,
} from './domain';

export const REPORT_BIN_ORDER: BinColor[] = ['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK'];

export type BinCounts = Record<BinColor, number>;

export const BAND_ACTION: Record<BinColor, string> = {
  GREEN: 'Maintain with practice',
  PURPLE: 'Drill for speed — the method is already there',
  BLUE: 'Fix with peer support',
  ORANGE: 'Demonstrate — teach it a different way',
  PINK: 'Re-teach from the basics',
};

export const BAND_ACTION_FULL: Record<BinColor, string> = {
  GREEN: 'Maintain with practice — keep sitting papers.',
  PURPLE: 'Drill for speed — the method is already there.',
  BLUE: 'Fix with peer support, then task cards and tips.',
  ORANGE: 'Peer support first, then theory, explanations and solved examples.',
  PINK: 'Re-teach from the basics — they read the scaffolding first, AI tutor on hand.',
};

export const STANDING_NOTE =
  'Videos and practice sheets are available on every question, in every band — Green and Purple keep practising.';

export const WORK_ORDER = {
  teacher: ['PINK', 'ORANGE', 'BLUE'] as BinColor[],
  student: ['BLUE', 'ORANGE', 'PINK'] as BinColor[],
  studentNote: 'then revisit Green and Purple to keep them there',
};

export const NEEDS_RETEACH: BinColor[] = ['ORANGE', 'PINK'];

export type ReteachBin = 'ORANGE' | 'PINK';

export const QUESTION_DESCRIPTOR: Record<QuestionType, string> = {
  MCQ: 'Recall and identify the correct statement',
  SHORT_DESC: 'Define the term and give one example',
  MEDIUM_DESC: 'Explain the idea, with a diagram where it helps',
  LONG_DESC: 'Derive the result and state your assumptions',
  AUDIO: 'Read aloud and explain in your own words',
};

export const emptyBinCounts = (): BinCounts => ({
  GREEN: 0,
  PURPLE: 0,
  BLUE: 0,
  ORANGE: 0,
  PINK: 0,
});

export const binTotal = (counts: BinCounts): number =>
  REPORT_BIN_ORDER.reduce((sum, bin) => sum + counts[bin], 0);

export function medianBin(counts: BinCounts): BinColor {
  const total = binTotal(counts);
  if (total === 0) return 'PINK';
  let seen = 0;
  for (const bin of REPORT_BIN_ORDER) {
    seen += counts[bin];
    if (seen * 2 >= total) return bin;
  }
  return 'PINK';
}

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

export function bandShare(counts: BinCounts, bin: BinColor): number {
  const reached = binTotal(counts);
  return reached === 0 ? 0 : counts[bin] / reached;
}

export interface MasterySheetRow {
  reviewReason?: string | null;
  questionId: string;
  qNumber: number;
  questionText: string;
  type: QuestionType;
  maxMarks: number;
  marksObtained: number;
  secondsTaken: number;
  allocatedSeconds: number;
  overTime: boolean;
  topicName: string;
  unitId: string;
  unitName: string;
  subtopicId: string;
  subtopicName: string;
  descriptor: string;
  practisePapers: number;
  videos: number;
  hints: number;
  theory: number;
  taskCards: number;
  bin: BinColor | null;
  commonError: string | null;
}

export interface MasterySheetReport {
  header: {
    studentPaperId: string;
    studentId: string;
    studentName: string;
    gradeSection: string;
    subject: string;
    paperTitle: string;
    board: Board;
    grade: Grade;
    mode: PaperMode;
    submittedAt: string | null;
    totalEarned: number;
    totalPossible: number;
  };
  rows: MasterySheetRow[];
  binCounts: BinCounts;
  footer: {
    average: number;
    speedUp: number;
    tips: number;
    theory: number;
    scaffold: number;
    ai: number;
    notAttempted: number;
    marksWaiting: number;
    marksWaitingNote: string;
  };
}

export interface MasterySheetOption {
  studentPaperId: string;
  paperId: string;
  title: string;
  subject: string;
  mode: PaperMode;
  date: string;
  percentage: number;
  binCounts: BinCounts;
}

export interface ActionPlanHeader {
  paperId: string;
  paperCode: string;
  paperTitle: string;
  subject: string;
  board: Board;
  grade: Grade;
  mode: PaperMode;
  classroomId: string | null;
  gradeSection: string;
  className: string;
  principal: string;
  subjectTeacher: string;
  date: string;
  totalMarks: number;
}

interface QuestionBase {
  questionId: string;
  qNumber: number;
  type: QuestionType;
  descriptor: string;
  subtopicName: string;
  maxMarks: number;
}

export interface ReteachStudent {
  studentId: string;
  name: string;
  bin: ReteachBin;
}

export interface ClassQuestionRow extends QuestionBase {
  averagePercent: number;
  bin: BinColor;
  binCounts: BinCounts;
  notAttempted: number;
  reteachStudents: ReteachStudent[];
  wholeClass: boolean;
  allocatedSeconds: number;
  averageSeconds: number;
  commonError: string;
}

export interface ChapterFooter {
  questionsToReteach: number;
  peerReady: number;
  notAttempted: number;
  marksLost: number;
  marksLostNote: string;
}

export interface TopicPlace extends Pick<TopicUnit, 'unitId' | 'unitName'> {
  topicId: string;
  topicName: string;
}

export interface ClassTopicSection extends TopicPlace {
  averagePercent: number;
  bin: BinColor;
  binCounts: BinCounts;
  rows: ClassQuestionRow[];
  footer: ChapterFooter;
}

export interface BandStudent {
  studentId: string;
  name: string;
  rollNumber: string;
  pink: number[];
  orange: number[];
}

export interface FocusTopic {
  topicName: string;
  unitName: string;
  averagePercent: number;
  bin: BinColor;
  action: string;
}

export interface ClassActionPlanReport {
  header: ActionPlanHeader;
  submitted: number;
  totalStudents: number;
  classAveragePercent: number;
  binCounts: BinCounts;
  topics: ClassTopicSection[];
  startHere: FocusTopic[];
  footer: ChapterFooter & { topicsToReteach: number };
  bandStudents: Record<ReteachBin, BandStudent[]>;
  clearOfReteach: number;
}

export interface StudentQuestionRow extends QuestionBase {
  awaitingReview?: boolean;
  marksObtained: number;
  bin: BinColor | null;
  action: string;
  attempted: boolean;
  classAveragePercent: number;
}

export interface StudentTopicSection extends TopicPlace {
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
  focus: FocusTopic[];
  footer: {
    topicsMastered: number;
    topicsToReteach: number;
    notAttempted: number;
    marksWaiting: number;
    marksWaitingNote: string;
  };
}

export interface ClassPlanOption {
  paperId: string;
  classroomId: string | null;
  classroomName: string;
  title: string;
  subject: string;
  mode: PaperMode;
  date: string;
  classAveragePercent: number;
  submitted: number;
  totalStudents: number;
  binCounts: BinCounts;
}

export interface StudentPlanOption {
  studentPaperId: string | null;
  studentId: string;
  studentName: string;
  rollNumber: string;
  percent: number;
  submitted: boolean | null;
  binCounts: BinCounts;
}

export interface ReadingScope {
  readsEverySubject: boolean;
  classrooms: { id: string; name: string; subjectNames: string[] }[];
}

export interface PairedQuestion {
  questionId: string;
  qNumber: number;
  subtopicName: string;
}

export interface PeerPairSuggestion {
  learnerId: string;
  learnerName: string;
  mentorId: string;
  mentorName: string;
  questions: PairedQuestion[];
  uncovered: PairedQuestion[];
}

export interface PairingPlan {
  paperId: string;
  pairs: PeerPairSuggestion[];
  reteachQuestions: (PairedQuestion & { orangePercent: number })[];
  unpaired: { studentId: string; studentName: string; questions: number }[];
}

export interface StrugglerTopic extends TopicPlace {
  papers: number;
  opportunities: number;
  questions: number;
}

export interface RepeatStruggler {
  studentId: string;
  studentName: string;
  rollNumber: string;
  papersSat: number;
  averagePercent: number;
  repeatTopics: StrugglerTopic[];
  reteachQuestions: number;
}

export interface TermReport {
  studentId: string;
  studentName: string;
  rollNumber: string;
  gradeSection: string;
  board: Board;
  grade: Grade;
  termStart: string | null;
  termEnd: string | null;
  scopedTo: string[] | null;
  papersSat: number;
  averagePercent: number;
  binCounts: BinCounts;
  bySubject: {
    subject: string;
    papers: number;
    averagePercent: number;
    firstPercent: number;
    lastPercent: number;
    binCounts: BinCounts;
  }[];
  progress: (TopicPlace & {
    subject: string;
    start: BinColor;
    end: BinColor;
    papers: number;
  })[];
  strengths: (TopicPlace & { subject: string })[];
  growth: (TopicPlace & { subject: string; questions: number })[];
  pressurePoints: {
    kind: 'recurring' | 'time';
    topicName: string;
    unitId: string;
    unitName: string;
    subject: string;
    detail: string;
  }[];
  nextSteps: string[];
  effort: { totalHours: number; avgSessionMin: number; daysPerWeek: number };
}

export interface HelplineBundle {
  questionId: string;
  subtopicId: string;
  subtopicName: string;
  topicName: string;
  maxMarks: number;
  tips: string[];
  theoryRef: string;
  workedExamples: { step: string; explanation: string }[];
  scaffoldHref: string;
  reached: number;
  correctAnswer: string;
  markingScheme: { step: string; marks: number }[];
  commonErrors: { description: string }[];
  videos: { title: string; url: string }[];
  practice: { title: string; kind: string; href: string; estMinutes: number }[];
}

export interface ResourcePicks {
  videos: string[];
  practice: string[];
}

export const HOMEWORK_CAP_SECONDS = 30 * 60;

export interface HomeworkDraft {
  homeworkId: string;
  studentId: string;
  paperId: string;
  paperTitle: string;
  items: (HomeworkItem & { label: string })[];
  estTotalSeconds: number;
  heldBack: number;
  flags: string[];
  message: string;
  draftedAt: string;
  sentAt: string | null;
}

export interface StudentHomeworkItem {
  label: string;
  href: string;
  external: boolean;
  estMinutes: number;
  band: BinColor;
}

export interface StudentHomework {
  homeworkId: string;
  paperId: string;
  paperTitle: string;
  teacherName: string;
  message: string;
  items: StudentHomeworkItem[];
  sentAt: string;
}

export const homeworkSendBody = z.object({
  keep: z.array(z.number().int().min(0)).max(60),
  message: z.string().max(1200),
  draftedAt: z.string().datetime(),
});
export type HomeworkSendBody = z.infer<typeof homeworkSendBody>;

export const resourcePickBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('video'), url: z.string().url().max(500).startsWith('http') }),
  z.object({
    kind: z.literal('practice'),
    url: z
      .string()
      .max(200)
      .regex(/^\/[a-z0-9/_-]*$/i, 'A practice pick is an in-app path.'),
  }),
]);
export type ResourcePickBody = z.infer<typeof resourcePickBody>;
