import type {
  Board,
  Grade,
  BinColor,
  PlatformRole,
  MembershipRole,
  MembershipStatus,
  TenantType,
  SignupPolicy,
  LoginSurface,
} from '../constants';

export type { Board, Grade, BinColor };

export type QuestionType = 'MCQ' | 'SHORT_DESC' | 'MEDIUM_DESC' | 'LONG_DESC' | 'AUDIO';
export type AnswerMethod = 'OPTION' | 'SCAN' | 'TYPED' | 'AUDIO' | 'SKIPPED';
export type PaperMode = 'EXAM' | 'PRACTICE' | 'MINI_TEST';
export type TimerMode = 'ADVISORY' | 'ENFORCED';
export type BandLevel = 'GREEN' | 'BLUE' | 'ORANGE_PINK';

export interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface Question {
  id: string;
  subtopicId: string;
  board: Board;
  grade: Grade;
  type: QuestionType;
  allocatedSeconds: number;
  maxMarks: number;
  text: string;
  options?: string[];
  tipsText?: string | null;
  strongHintText?: string | null;
  theoryRef?: string | null;
  videoRef?: string | null;
  topicName?: string;
  subtopicName?: string;
  wordLimit?: number | null;
  images?: QuestionImageDTO[];
}

export interface QuestionImageDTO {
  url: string;
  width?: number | null;
  height?: number | null;
  alt?: string | null;
  option?: number | null;
}

export interface QuestionImageSource {
  key: string;
  url?: string;
  box: [number, number, number, number];
  rotate?: 0 | 90 | 180 | 270;
}

export interface QuestionImageItem {
  key: string;
  url?: string;
  width?: number | null;
  height?: number | null;
  alt?: string | null;
  option?: number | null;
  source?: QuestionImageSource | null;
}

export interface PaperFigureRef {
  page: number;
  box: [number, number, number, number];
  option?: number | null;
}

export interface Attempt {
  id: string;
  studentPaperId: string;
  questionId: string;
  attemptIndex: number;
  submittedAnswer?: string | null;
  answerMethod: AnswerMethod;
  isCorrect?: boolean | null;
  secondsTaken: number;
  partialMarks?: number | null;
  aiHint?: string | null;
  reviewReason?: string | null;
  scanConfidence?: number | null;
  scanTranscript?: string | null;
  teacherMarks?: number | null;
}

export interface QuestionResult {
  studentPaperId: string;
  questionId: string;
  finalBin: BinColor;
  earnedMarks: number;
  attemptsUsed: number;
  overTime: boolean;
  scaffoldActive?: boolean;
}

export interface Paper {
  id: string;
  title: string;
  subjectId: string;
  board: Board;
  grade: Grade;
  questionIds: string[];
  totalMarks: number;
  totalSeconds: number;
  timerMode: TimerMode;
  mode: PaperMode;
}

export type WorkedExample = { step?: string; explanation?: string } & Record<string, unknown>;

export const ATTEMPT_JOURNEYS = ['SAME_QUESTION', 'SIMILAR_QUESTIONS'] as const;
export type AttemptJourney = (typeof ATTEMPT_JOURNEYS)[number];

export type SupportTier = 'HINTS' | 'CONTENT';

export interface SupportPayload {
  tier: SupportTier;
  content: {
    tipsText?: string | null;
    strongHintText?: string | null;
    theoryRef?: string | null;
    videoRef?: string | null;
    videos?: VideoDTO[];
    workedExamples?: WorkedExample[];
  };
}

export interface ExamScaffoldDTO {
  subtopicId: string;
  subtopicName: string;
  levels: { level: number; theoryNote: string; workedExamples: WorkedExample[] }[];
}

export interface ScaffoldSteps {
  title: string;
  steps: { title: string; detail: string; visual?: ScaffoldVisual | null }[];
}

export type ScaffoldVisualKind = 'question' | 'picture' | 'compare';

export interface ScaffoldVisual {
  kind: ScaffoldVisualKind;
  pictures: ScaffoldPicture[];
}

export interface ScaffoldPicture {
  caption: string;
  brief: string;
  key?: string | null;
  width?: number | null;
  height?: number | null;
  failed?: boolean;
}

export interface ScaffoldStepsDTO {
  title: string;
  steps: { title: string; detail: string; visual?: ScaffoldVisualDTO | null }[];
  picturesPending: boolean;
}

export interface ScaffoldVisualDTO {
  kind: ScaffoldVisualKind;
  pictures: {
    caption: string;
    url: string | null;
    width?: number | null;
    height?: number | null;
  }[];
}

export type AiGradeJobResult =
  | {
      finalized: true;
      attemptIndex: number;
      isCorrect: boolean;
      finalBin: BinColor;
      earnedMarks: number;
      attemptsUsed: number;
      overTime: boolean;
      scaffoldActive: boolean;
      support?: SupportPayload | null;
    }
  | {
      finalized: false;
      manualReview: true;
      attemptIndex: number;
      isCorrect: null;
      confidence: number;
      scanConfidence: number | null;
      reviewReason: string;
      errorFlags: string[];
    }
  | {
      finalized: false;
      manualReview: false;
      attemptIndex: number;
      isCorrect: false;
      nextState: string;
      nextAttemptIndex: number;
      support: SupportPayload | null;
    };

export interface JobStatus {
  jobId: string;
  state: 'waiting' | 'active' | 'completed' | 'failed';
  result?: AiGradeJobResult | null;
}

export type ExamEventName = import('./jobs').SseMessage['event'];

export type QuestionGradedEvent = { questionId: string } & (
  | {
      finalBin: BinColor;
      earnedMarks: number;
      attemptsUsed: number;
      overTime: boolean;
      scaffoldActive?: boolean;
      attempt?: Attempt;
      support?: SupportPayload | null;
    }
  | {
      finalBin: null;
      isCorrect: false;
      attemptIndex: number;
      nextState: string;
      nextAttemptIndex: number;
      support: SupportPayload | null;
    }
);

export interface ReportReadyEvent {
  studentPaperId: string;
}

export interface SubjectDTO {
  id: string;
  name: string;
  board: Board;
  grade: Grade;
  languageCode?: string;
}

export interface PaperSummary {
  id: string;
  title: string;
  examYear: number | null;
  mode: PaperMode;
  totalMarks: number;
  totalSeconds: number;
  questionCount: number;
}

export interface TaskCardDTO {
  id: string;
  questionId: string;
  currentBin: BinColor;
  dueDate: string;
  lastReviewedAt?: string | null;
  easeFactor: number;
  reviewCount: number;
  movedToGreenByStudent: boolean;
  confirmedGreen: boolean;
  subjectId: string;
  topicId: string;
  topicName: string;
  subtopicId: string;
  subtopicName: string;
  questionText: string;
  images?: QuestionImageDTO[];
  questionType?: QuestionType;
  options?: string[] | null;
  correctAnswer?: string | null;
  submittedAnswer?: string | null;
  earnedMarks: number;
  maxMarks: number;
  tipsText?: string | null;
  videoRef?: string | null;
  theoryRef?: string | null;
  scaffoldSetRef?: string | null;
}

export interface ConfidenceBandDTO {
  topicId: string;
  band: BandLevel | null;
  computedAt: string;
  papersCount?: number;
}

export interface TimelinePaper {
  studentPaperId: string;
  date: string;
  counts: Record<BinColor, number>;
  band: BandLevel;
}

export interface TimelineTopic {
  topicId: string;
  topicName: string;
  papers: TimelinePaper[];
}

export interface EffortStats {
  totalHours: number;
  avgSessionMin: number;
  daysPerWeek: number;
}

export interface ReportHeader {
  studentPaperId: string;
  board: Board;
  grade: Grade;
  paperTitle: string;
}

export type BandGroupKey = 'greenPurple' | 'blue' | 'orangePink';

export interface MarksBreakdownReport {
  header: ReportHeader;
  totalEarned: number;
  totalPossible: number;
  percentage: number;
  bandSummary: Record<BandGroupKey, { earned: number; possible: number; count: number }>;
  lostMarksBreakdown: {
    byBand: Record<BandGroupKey, number>;
    topLostTopics: { topicId: string; name: string; lost: number }[];
  };
  improvementNote: string;
}

export interface QuestionWiseRow {
  questionId: string;
  topicName: string;
  subtopicName: string;
  qNumber: number;
  type: QuestionType;
  allocatedSeconds: number;
  secondsTaken: number;
  overTime: boolean;
  marksEarned: number;
  maxMarks: number;
  finalBin: BinColor;
}

export interface QuestionWiseReport {
  header: ReportHeader;
  rows: QuestionWiseRow[];
}

export interface TopicWiseTopic extends TopicUnit {
  topicId: string;
  topicName: string;
  dominantBin: BinColor;
  totalEarned: number;
  totalPossible: number;
  questions: {
    questionId: string;
    subtopicName: string;
    finalBin: BinColor;
    marksEarned: number;
    maxMarks: number;
  }[];
}

export interface TopicWiseReport {
  header: ReportHeader;
  topics: TopicWiseTopic[];
  strongestTopic: { topicId: string; topicName: string } | null;
  watchTopics: { topicId: string; topicName: string }[];
  weakestTopics: { topicId: string; topicName: string }[];
}

export interface TimeAnalysisReport {
  header: ReportHeader;
  answeringSeconds: number;
  hintSeconds: number;
  videoSeconds: number;
  theorySeconds: number;
  perQuestion: {
    questionId: string;
    qNumber: number;
    allocatedSeconds: number;
    secondsTaken: number;
    overTime: boolean;
  }[];
}

export interface ProgressPaperSummary {
  paperId: string;
  studentPaperId: string;
  date: string;
  percentage: number;
  binCounts: Record<BinColor, number>;
}

export interface ConfidenceBandTrend {
  topicId: string;
  topicName: string;
  points: { studentPaperId: string; date: string; band: BandLevel }[];
}

export interface ProgressDashboard {
  eligible: boolean;
  papers: ProgressPaperSummary[];
  confidenceBands: ConfidenceBandTrend[];
  effortMetrics: EffortStats;
}

export interface TeacherPaperSummaryDTO {
  id: string;
  title: string;
  mode: PaperMode;
  totalMarks: number;
  totalSeconds: number;
  questionCount: number;
  createdAt: string;
  subjectName: string;
  attempt: { studentPaperId: string; status: 'in_progress' | 'submitted' } | null;
}

export interface VideoDTO {
  id: string;
  title: string;
  channel: string;
  thumbnailUrl: string | null;
  durationSeconds?: number | null;
  views?: number | null;
  publishedAt?: string | null;
}

export interface VideoSearchResultDTO {
  videos: VideoDTO[];
  configured: boolean;
}

export interface TeacherRosterStudent {
  studentId: string;
  studentName: string;
  bucketCounts: Record<BinColor, number>;
}

export interface TeacherRosterBucketItem {
  studentId: string;
  studentName: string;
  questionId: string;
  questionText: string;
  topicName: string;
  subtopicName: string;
}

export interface TeacherRosterResponse {
  bucketCounts: Record<BinColor, number>;
  students: TeacherRosterStudent[];
  byBucket: Record<BinColor, TeacherRosterBucketItem[]>;
}

export interface TeacherPaperListItem {
  id: string;
  paperId: string | null;
  title: string;
  board: Board;
  grade: Grade;
  source: 'UPLOAD' | 'MANUAL';
  status: CustomPaperStatus;
  classroomId: string | null;
  classroomName: string | null;
  subjectId: string | null;
  subjectName: string | null;
  questionCount: number;
  totalMarks: number;
  createdAt: string;
  updatedAt: string;
  fileName: string | null;
  uploadedAt: string | null;
  hasOriginal: boolean;
  readOnly?: boolean;
}

export type CustomPaperStatus =
  'draft' | 'processing' | 'review' | 'done' | 'publishing' | 'published' | 'failed';

export type CustomPaperSource = 'UPLOAD' | 'MANUAL';

export interface CustomPaperItem {
  index: number;
  type?: Exclude<QuestionType, 'AUDIO'>;
  question: string;
  answer: string;
  marks?: number | null;
  lightHint?: string;
  strongHint?: string;
  concept?: string;
  options?: string[] | null;
  correctOptionIdx?: number | null;
  explanation?: string;
  markingScheme?: { step: string; marks: number }[];
  mistakes?: string[];
  allocatedSeconds?: number | null;
  wordLimit?: number | null;
  videoRef?: string | null;
  videos?: VideoDTO[];
  images?: QuestionImageItem[];
  figures?: PaperFigureRef[];
  subtopicId?: string | null;
  bankId?: string | null;
  aiDrafted?: ('T' | 'E' | 'A' | 'M')[];
  similar?: SimilarQuestionItem[];
}

export interface SimilarQuestionItem {
  question: string;
  answer: string;
  options?: string[] | null;
  correctOptionIdx?: number | null;
  lightHint?: string;
  explanation?: string;
  markingScheme?: { step: string; marks: number }[];
  mistakes?: string[];
  images?: QuestionImageItem[];
}

export interface ExamRungDTO {
  attemptIndex: number;
  similar: boolean;
  question: Question;
}

export interface CustomPaperListItem {
  id: string;
  title: string;
  fileName: string | null;
  board: Board;
  grade: Grade;
  status: CustomPaperStatus;
  source: CustomPaperSource;
  classroomId: string | null;
  classroomName: string | null;
  subjectId: string | null;
  subjectName: string | null;
  publishedPaperId?: string | null;
  questionCount: number;
  totalMarks: number;
  createdAt: string;
  updatedAt: string;
  hasOriginal?: boolean;
  readOnly?: boolean;
}

export interface CustomPaperDetail extends CustomPaperListItem {
  error?: string | null;
  items: CustomPaperItem[];
}

export interface PaperStudentsMatrix {
  paperId: string;
  paperTitle: string;
  questions: { questionId: string; number: number; maxMarks: number }[];
  rows: {
    studentId: string;
    studentName: string;
    status: 'in_progress' | 'submitted';
    marks: ({ questionId: string; earnedMarks: number; finalBin: BinColor } | null)[];
    total: number;
    totalMax: number;
  }[];
}

export interface QuestionStat {
  questionId: string;
  subtopicId: string;
  subtopicName: string;
  binCounts: Record<BinColor, number>;
  overThreshold: boolean;
  commonErrors: { description: string; frequency: number }[];
}

export interface RecommendedAction {
  type: 'RETEACH' | 'PEER_PAIR' | 'MINI_TEST';
  questionId: string;
  reason: string;
}

export interface TeacherOverview {
  header: {
    paperId: string;
    paperTitle: string;
    board: Board;
    grade: Grade;
    markingSchemeTerm: string;
  };
  totalStudents: number;
  classStats: { avgScore: number; avgPercentage: number; topBinCounts: Record<BinColor, number> };
  questionStats: QuestionStat[];
  recommendedActions: RecommendedAction[];
  computedAt: string;
}

export interface PeerMember {
  id: string;
  name: string;
}

export interface PeerPairRow {
  id: string;
  questionId: string;
  status: 'SUGGESTED' | 'ACTIVE' | 'DONE';
  teach: PeerMember;
  help: PeerMember[];
}

export type HomeworkItemType = 'SPEED_DRILL' | 'PRACTICE' | 'VIDEO' | 'SCAFFOLD' | 'PEER_PAIR';

export interface HomeworkItem {
  type: HomeworkItemType;
  subtopicId?: string;
  questionId?: string;
  ref?: string;
  estSeconds: number;
}

export interface HomeworkPreview {
  homeworkId: string;
  studentId: string;
  items: HomeworkItem[];
  estTotalSeconds: number;
  flags: string[];
}

export type Band = 'ORANGE_PINK' | 'BLUE' | 'GREEN';

export interface PTMTopicProgress {
  topicId: string;
  topicName: string;
  startBand: Band;
  endBand: Band;
  papersCount: number;
}

export interface PTMReportDTO {
  id?: string;
  studentId: string;
  studentName: string;
  teacherId: string;
  board: Board;
  grade: Grade;
  termStart: string;
  termEnd: string;
  effortData: { totalHours: number; avgSessionMin: number; daysPerWeek: number };
  progressData: PTMTopicProgress[];
  strengthTopics: { topicId: string; name: string }[];
  growthTopics: { topicId: string; name: string }[];
  nextSteps: string[];
}

export interface TopicUnit {
  unitId: string;
  unitName: string;
  unitOrder: number;
}

export interface PracticeTopic extends TopicUnit {
  topicId: string;
  name: string;
  subjectId: string;
  frequencyCount: number;
  confidenceBand: BandLevel | null;
}

export interface SubTopicWithWeightage {
  id: string;
  topicId: string;
  name: string;
  scaffoldGroundZeroRef: string | null;
  frequencyCount: number;
}

export interface FormulaItem {
  subtopicId: string;
  subtopicName: string;
  theoryRef: string | null;
  lastFailedAt: string;
}

export interface PracticeSessionResponse {
  session: { id: string; paperId: string; studentId: string };
  topic: { id: string; name: string; subjectId: string };
  questions: Question[];
}

export interface PracticeAttemptResult {
  isCorrect: boolean;
  bin: BinColor;
  support?: {
    tipsText?: string;
    theoryRef?: string;
    videoRef?: string;
    videos?: VideoDTO[];
  } | null;
}

export interface ScaffoldTopic extends TopicUnit {
  topicId: string;
  name: string;
  order: number;
  isPrerequisite: boolean;
  confidenceBand: BandLevel | null;
  subtopics: { subtopicId: string; name: string }[];
}

export interface ScaffoldLevelSummary {
  id: string;
  level: number;
  theoryNote: string;
  board: Board;
  grade: Grade;
}

export interface ScaffoldLevelDetail {
  level: number;
  theoryNote: string;
  workedExamples: WorkedExample[];
  practiceQuestions: Question[];
  sidebranchQuestions: Question[];
}

export interface ScaffoldAttemptResult {
  isCorrect: boolean;
  nextAction: 'advance' | 'sidebranch' | 'reattempt_original';
}

export interface SubjectMastery {
  subjectId: string;
  subjectName: string;
  attempts: number;
  masteryPct: number;
}

export interface TopicMastery {
  topicId: string;
  topicName: string;
  subjectId: string;
  subjectName: string;
  attempts: number;
  masteryPct: number;
}

export interface AnalyticsCommonError {
  description: string;
  subtopicName: string;
  frequency: number;
}

export interface AnalyticsSummary {
  totalAttempts: number;
  subjectBreakdown: SubjectMastery[];
  topicBreakdown: TopicMastery[];
  commonErrors: AnalyticsCommonError[];
}

export interface StudyPlanItem {
  type: 'due_review' | 'weak_topic';
  questionId?: string;
  topicId?: string;
  label: string;
  estSeconds: number;
}

export interface DailyStudyPlanDTO {
  id: string;
  studentId: string;
  dayKey: string;
  items: StudyPlanItem[];
  focusTopics: string[];
  estTotalSeconds: number;
  generatedAt: string;
}

export interface WeeklySheetSection {
  subtopicId: string;
  subtopicName: string;
  formulas: string[];
  commonErrors: string[];
  workedExample?: string;
}

export interface WeeklySheetDTO {
  id: string;
  studentId: string;
  weekKey: string;
  sections: WeeklySheetSection[];
  generatedAt: string;
}

export interface UserProfileDTO {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  board: Board | null;
  grade: Grade | null;
  phone: string | null;
  parentEmail: string | null;
  onboardedAt: string | null;
  onboardingComplete: boolean;
  canEditName: boolean;
  canEditScope: boolean;
}

export interface TenantPublicDTO {
  slug: string;
  name: string;
  type: TenantType;
  signupPolicy: SignupPolicy;
  logoUrl: string | null;
  themeColor: string | null;
  surfaces: LoginSurface[];
  acceptsLocalIdentifier: boolean;
}

export interface MembershipSummaryDTO {
  membershipId: string;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  tenantType: TenantType;
  role: MembershipRole;
  status: MembershipStatus;
  board: Board | null;
  grade: Grade | null;
}

export interface AccountDTO {
  id: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;

  platformRole: PlatformRole;

  tenant: { id: string; slug: string; name: string; type: TenantType } | null;

  membership: {
    id: string;
    role: MembershipRole;
    status: MembershipStatus;
    board: Board | null;
    grade: Grade | null;
    subjects: string[];
  } | null;

  mustChangePassword: boolean;

  viaDevelopmentBypass: boolean;

  memberships: MembershipSummaryDTO[];
}

export interface GardenStateDTO {
  streak: number;
  longestStreak: number;
  lastActive: string | null;
  todayXP: number;
  activeDays: string[];
  freezeCredits: number;
  dailyGoal: number;
  goalMet: boolean;
}

export interface AcademicYearDTO {
  id: string;
  label: string;
  slug: string;
  isActive: boolean;
  subjectCount?: number;
  schoolCount?: number;
}

interface KeyedNode {
  id: string;
  name: string;
  slug: string;
  key: string;
  conceptKey: string;
  order: number;
}

export interface ChapterDTO extends KeyedNode {
  subtopicCount: number;
}
export interface UnitDTO extends KeyedNode {
  chapters: ChapterDTO[];
}
export interface CurriculumSubjectDTO extends KeyedNode {
  units: UnitDTO[];
}
export type SubTopicDTO = KeyedNode;

export interface CurriculumTreeDTO {
  academicYear: AcademicYearDTO;
  boards: readonly Board[];
  grades: readonly Grade[];
  subjects: CurriculumSubjectDTO[];
}

export interface SyllabusNodeDTO {
  id: string;
  name: string;
}
export interface SyllabusTopicDTO extends SyllabusNodeDTO {
  subtopics: SyllabusNodeDTO[];
}
export interface SyllabusUnitDTO extends SyllabusNodeDTO {
  topics: SyllabusTopicDTO[];
}
export interface SyllabusSubjectDTO extends SyllabusNodeDTO {
  units: SyllabusUnitDTO[];
}

export interface SyllabusDTO {
  academicYear: AcademicYearDTO;
  board: Board;
  grade: Grade;
  subjects: SyllabusSubjectDTO[];
}

export interface CurriculumLevelDTO {
  code: string;
  label: string;
  sortOrder: number;
  inUse: boolean;
}

export interface CurriculumLevelsDTO {
  boards: CurriculumLevelDTO[];
  grades: CurriculumLevelDTO[];
  cohorts: { board: Board; grade: Grade }[];
}

export interface CurriculumSelectionDTO {
  academicYear: { id: string; label: string; slug: string };
  boards: Board[];
  grades: { board: Board; grade: Grade }[];
  chapterIds: string[];
  excludedSubtopicIds: string[];
}

export interface ClassroomScopeDTO {
  membershipId: string;
  teacherName: string;
  subjectId: string;
  subjectName: string;
  unitId: string | null;
  unitName: string | null;
}

export interface ClassroomDTO {
  id: string;
  code: string;
  name: string;
  board: Board;
  grade: Grade;
  section: string | null;
  academicYear: { id: string; label: string } | null;
  studentCount: number;
  teacherCount: number;
  scope: ClassroomScopeDTO[];
  classTeacher: { membershipId: string; name: string } | null;
}

export interface StaffAssignmentDTO {
  classroomId: string;
  classroomName: string;
  subjectId: string;
  subjectName: string;
  unitId: string | null;
  unitName: string | null;
}

export interface TenantStaffMemberDTO {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: MembershipRole;
  status: MembershipStatus;
  joinedAt: string;
  pendingPasswordChange: boolean;
  subjects: string[];
  classroomCount: number;
  provisionedByPlatform: boolean;
  manageable: boolean;
  classTeacherOf: { id: string; name: string }[];
  assignments: StaffAssignmentDTO[];
}

export interface CreatedStudentDTO {
  userId: string;
  loginId: string;
  temporaryPassword: string;
}

export interface ClassroomOptionDTO {
  id: string;
  name: string;
  code: string;
  board: Board;
  grade: Grade;
  section: string | null;
}

export interface MoveStudentsResultDTO {
  moved: number;
  unchanged: number;
  waiting: { membershipId: string; name: string; paperTitle: string }[];
  failed: { membershipId: string; name: string | null; error: string }[];
}

export type ClassMoveStatusDTO =
  | { status: 'none' }
  | { status: 'waiting'; classroomName: string }
  | { status: 'counting'; classroomName: string; effectiveAt: string }
  | { status: 'applied'; classroomName: string };

export interface PastRecordSittingDTO {
  studentPaperId: string;
  paperTitle: string;
  status: string;
  submittedAt: string | null;
  earnedMarks: number;
  totalMarks: number;
  bins: Record<BinColor, number>;
}

export interface PastRecordClassDTO {
  classroomId: string;
  classroomName: string;
  yearLabel: string | null;
  archived: boolean;
  enrolledAt: string;
  leftAt: string | null;
  sittings: PastRecordSittingDTO[];
}

export interface PastRecordStudentDTO {
  userId: string;
  name: string;
  admissionNumber: string | null;
  classes: PastRecordClassDTO[];
}

export interface PastRecordsDTO {
  students: PastRecordStudentDTO[];
  classrooms: { id: string; name: string; yearLabel: string | null; archived: boolean }[];
  truncated: boolean;
}

export interface RosterImportResultDTO {
  created: {
    existing?: boolean;
    row: number;
    name: string;
    loginId: string;
    classroomCode: string;
  }[];
  failed: { row: number; name: string; loginId: string; error: string }[];
}

export interface StaffImportResultDTO {
  created: {
    rows: number[];
    name: string;
    email: string;
    role: MembershipRole;
    temporaryPassword: string | null;
    scopeCount: number;
    classTeacherOf: string | null;
  }[];
  failed: { rows: number[]; name: string; email: string; error: string }[];
}

export interface TenantStudentDTO {
  membershipId: string;
  userId: string;
  name: string;
  status: MembershipStatus;
  joinedAt: string;
  loginId: string | null;
  credentialMode: 'SELF_MANAGED' | 'TENANT_MANAGED';
  pendingPasswordChange: boolean;
  board: Board | null;
  grade: Grade | null;
  section: string | null;
  admissionNumber: string | null;
  rollNumber: string | null;
  activatedAt: string | null;
  classrooms: { id: string; name: string }[];
  pendingMove: PendingClassMoveDTO | null;
}

export interface PendingClassMoveDTO {
  classroomName: string;
  effectiveAt: string | null;
}

export interface TenantStudentPageDTO {
  students: TenantStudentDTO[];
  nextCursor: string | null;
}

export interface ClassroomStudentDTO {
  membershipId: string;
  name: string;
  rollNumber: string | null;
  loginId: string | null;
  status: MembershipStatus;
}

export interface ClassBookDTO {
  id: string;
  classroomId: string;
  title: string;
  fileName: string;
  sizeBytes: number;
  uploadedBy: string | null;
  createdAt: string;
}

export interface StudentBookDTO {
  id: string;
  title: string;
  fileName: string;
  sizeBytes: number;
  classroom: { id: string; name: string };
  createdAt: string;
}

export interface TeacherClassroomDTO {
  id: string;
  code: string;
  name: string;
  board: Board;
  grade: Grade;
  studentCount: number;
  subjects: { id: string; name: string; units: (string | null)[] | null }[];
  isClassTeacher?: boolean;
  readOnly?: boolean;
}

export interface TeacherYearsDTO {
  current: { id: string; label: string };
  years: { id: string; label: string; current: boolean }[];
  classTeacherOf: { id: string; name: string }[];
}
