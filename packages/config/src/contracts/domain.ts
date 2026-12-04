/**
 * Shared API DTOs — the single contract between `apps/api` and `apps/web`
 * (and any future mobile client).
 *
 * Ported from the old repo's `web/src/types.ts`, where these lived client-side
 * only and were kept in sync with the server by hand. One fix applied during
 * the move: the old file declared `PaperSummary` twice (once for the exam
 * picker, once for the progress dashboard) and relied on TypeScript's
 * declaration merging to silently union them. They are now `PaperSummary` and
 * `ProgressPaperSummary`.
 */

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

/** Envelope used by every API response. */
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
  /** Question prompt (may contain LaTeX wrapped in $…$). */
  text: string;
  /** MCQ options. The correct index is NEVER sent to the client. */
  options?: string[];
  tipsText?: string | null;
  strongHintText?: string | null;
  theoryRef?: string | null;
  videoRef?: string | null;
  /** Denormalised labels for the picker tooltip. */
  topicName?: string;
  subtopicName?: string;
  /**
   * A display field the teacher set, safe before submission (it says how to
   * answer, not what): "answer in ≤ N words". Null means none.
   */
  wordLimit?: number | null;
  /**
   * The pictures that are part of the question — a figure cut from its paper,
   * or one its teacher added — shown with the text, and, for a question whose
   * choices are pictures, one with each choice (`option`). Part of the
   * question, not help: they ship with it from the first try.
   */
  images?: QuestionImageDTO[];
}

/** A question's picture, as a browser loads it. */
export interface QuestionImageDTO {
  /** A signed, expiring URL straight to storage. Never stored. */
  url: string;
  width?: number | null;
  height?: number | null;
  alt?: string | null;
  /** The choice (0-based) this picture is. Absent: the question's own. */
  option?: number | null;
}

/** What a picture was cut from, and how, so the cut can be redrawn. Drafts only. */
export interface QuestionImageSource {
  key: string;
  /** Filled in for an editor; never stored. */
  url?: string;
  /** The cut, [ymin, xmin, ymax, xmax], each 0–1000 of the source after `rotate`. */
  box: [number, number, number, number];
  /** Quarter turns clockwise applied to the source before the cut. */
  rotate?: 0 | 90 | 180 | 270;
}

/**
 * A question's picture as a draft row and `Question.images` hold it: object
 * keys, which only the server turns into URLs. A published question keeps
 * no `source`.
 */
export interface QuestionImageItem {
  key: string;
  url?: string;
  width?: number | null;
  height?: number | null;
  alt?: string | null;
  /** The choice (0-based) this picture is. Absent: the question's own. */
  option?: number | null;
  source?: QuestionImageSource | null;
}

/**
 * Where the reader of an uploaded paper saw a figure: the 1-based page and the
 * box around it, [ymin, xmin, ymax, xmax], each 0–1000 of the page — and, when
 * the figure is one of the choices, which. What the figure is cut from.
 */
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
  /** What the scan model read in a scanned answer, word for word. */
  scanTranscript?: string | null;
  /** The marks a teacher gave a flagged try. */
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

/**
 * How a sitting's attempt ladder runs, fixed when it starts — the
 * `AttemptJourney` enum in schema.prisma. SAME_QUESTION is the original ladder
 * (one question, help after a wrong try); SIMILAR_QUESTIONS shows a similar
 * question at tries 2 and 3 and help after every try. See docs/attempt-journey.
 */
export const ATTEMPT_JOURNEYS = ['SAME_QUESTION', 'SIMILAR_QUESTIONS'] as const;
export type AttemptJourney = (typeof ATTEMPT_JOURNEYS)[number];

/**
 * The help a graded try opens. HINTS follows try 1 (tips), CONTENT follows try
 * 2 (theory, explanation, video). A SAME_QUESTION sitting opens them after a
 * WRONG try only; a SIMILAR_QUESTIONS one after every try. Try 3 has no tier:
 * its help is the scaffold, which `scaffoldActive` opens.
 */
export type SupportTier = 'HINTS' | 'CONTENT';

/**
 * Progressive learning support, revealed only as the attempt ladder unlocks it.
 * Arrives inline on the attempt response and is re-fetchable on reload via
 * `GET /student-papers/:spId/support/:questionId`. `content` carries only the
 * fields the unlocked tier is allowed to show, read from the question that try
 * SHOWED. `workedExamples` — that question's worked solution — appears only
 * once that question will not be asked again in the sitting.
 */
export interface SupportPayload {
  tier: SupportTier;
  content: {
    tipsText?: string | null;
    strongHintText?: string | null;
    theoryRef?: string | null;
    videoRef?: string | null;
    /** The videos found for the question at upload; the exam's player plays them. */
    videos?: VideoDTO[];
    workedExamples?: WorkedExample[];
  };
}

/**
 * The ladder's last rung: what a question that opened its scaffold
 * (`QuestionResult.scaffoldActive`) shows in the exam, from
 * `GET /student-papers/:spId/scaffold/:questionId`. `levels` is CWY's authored
 * scaffold for the question's sub-topic — its theory and worked examples; the
 * practice in it waits for the scaffold path, after the paper. Empty when
 * nothing is written for the sub-topic yet.
 */
export interface ExamScaffoldDTO {
  subtopicId: string;
  subtopicName: string;
  levels: { level: number; theoryNote: string; workedExamples: WorkedExample[] }[];
}

/**
 * The Pink question itself, broken into steps that stop short of its answer —
 * as it is written and kept (cached per question). For a question with a
 * picture, a step may carry a visual (`ScaffoldVisual`).
 */
export interface ScaffoldSteps {
  title: string;
  steps: { title: string; detail: string; visual?: ScaffoldVisual | null }[];
}

/**
 * What a scaffold step shows beside its words, on a question with a picture:
 *  - `question` — the question's own picture again, for a step about looking at it;
 *  - `picture`  — one illustration drawn for the step;
 *  - `compare`  — two drawn side by side, alike but for what the step is about
 *    (a posture done right beside its common fault, say).
 * Drawn pictures are originals made for CWY by the image model, so they carry
 * no third party's licence.
 */
export type ScaffoldVisualKind = 'question' | 'picture' | 'compare';

export interface ScaffoldVisual {
  kind: ScaffoldVisualKind;
  /** None for `question`, one for `picture`, two for `compare`. */
  pictures: ScaffoldPicture[];
}

/** One drawn picture of a scaffold step, as kept. Server-side: `brief` and `key` never go out. */
export interface ScaffoldPicture {
  /** The few words shown under the picture. */
  caption: string;
  /** What the image model is asked to draw. */
  brief: string;
  /** The stored picture once drawn (a `question-images/` key). */
  key?: string | null;
  width?: number | null;
  height?: number | null;
  /** It could not be drawn: its visual is left out. */
  failed?: boolean;
}

/** The steps as `GET /student-papers/:spId/scaffold-steps/:questionId` sends them. */
export interface ScaffoldStepsDTO {
  title: string;
  steps: { title: string; detail: string; visual?: ScaffoldVisualDTO | null }[];
  /** Some pictures are still being drawn: ask again shortly. */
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

/**
 * Result of an async AI grading job. Mirrors the synchronous attempt-response
 * shape so the client applies both the same way.
 */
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
      /** The closing try's help — a SIMILAR_QUESTIONS sitting shows it on a right answer too. */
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

/**
 * Async job state, read by the bounded polling fallback.
 *
 * Backed by the `Job` table in PostgreSQL rather than by BullMQ introspection,
 * so status survives Redis eviction and is readable from any API instance.
 */
export interface JobStatus {
  jobId: string;
  state: 'waiting' | 'active' | 'completed' | 'failed';
  result?: AiGradeJobResult | null;
}

/** Server-sent event names on `GET /events/student-papers/:spId`. */
export type ExamEventName = import('./jobs').SseMessage['event'];

/**
 * A graded attempt, pushed to any live listener.
 *
 * Both outcomes are carried, discriminated by `finalBin`. The wrong-but-open
 * branch exists because the async path has no other way home: the attempt
 * response for a TYPED/SCAN answer is only `{ pending, jobId }`, so the unlocked
 * support tier reaches the client either here or via the polling fallback. A
 * client that ignores this branch silently makes the poll interval the floor on
 * how fast a hint can appear.
 */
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

// ─────────────────────────── Dashboard ───────────────────────────

export interface SubjectDTO {
  id: string;
  name: string;
  board: Board;
  grade: Grade;
  languageCode?: string;
}

/** Paper summary for the Exam-Mode picker (`GET /papers`). */
export interface PaperSummary {
  id: string;
  title: string;
  examYear: number | null;
  mode: PaperMode;
  totalMarks: number;
  totalSeconds: number;
  questionCount: number;
}

/** Enriched task card returned by the dashboard API (post-exam context). */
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
  /**
   * The question's pictures, signed: its figures, and a picture choice's
   * picture (`option`). Part of the question — a card about a figure cannot
   * be revised from its text alone.
   */
  images?: QuestionImageDTO[];
  questionType?: QuestionType;
  /** MCQ choice text only (no answer key) — powers the one-click reattempt. */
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

// ─────────────────────────── Reports ───────────────────────────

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

/**
 * The list is ranked by band, so a reader filing topics under their units
 * re-sorts by `unitOrder` rather than by where they fell.
 */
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

/** One past paper on the You-vs-Past-You progress dashboard. */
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

/** Teacher-published papers on the student dashboard (`GET /papers?source=teacher`). */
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

/**
 * One YouTube video the in-app player can show — from `GET /videos/search`,
 * and as stored on a question (`Question.videos`) and a paper row.
 */
export interface VideoDTO {
  /** The 11-character YouTube id; the player builds its embed URL from it. */
  id: string;
  title: string;
  channel: string;
  thumbnailUrl: string | null;
  /** Length in seconds, when the Data API said; absent on older results. */
  durationSeconds?: number | null;
  /** Views when it was found — what "most popular" ranked on. Absent on older results. */
  views?: number | null;
  /** When it was published (ISO 8601) — what "most recent" ranked on. Absent on older results. */
  publishedAt?: string | null;
}

/** `GET /videos/search`. `configured` is false when no YouTube key is set. */
export interface VideoSearchResultDTO {
  videos: VideoDTO[];
  configured: boolean;
}

// ─────────────────────────── Teacher ───────────────────────────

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
  /** The published Paper id, or null while this row is still a draft. */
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
  /** The PDF's own name, for an UPLOAD row; null for a paper typed or built here. */
  fileName: string | null;
  /** When the PDF was uploaded (the draft's creation), for an UPLOAD row. */
  uploadedAt: string | null;
  /** The original PDF is still held, so `GET /teacher/custom-papers/:id/original` can serve it. */
  hasOriginal: boolean;
  /** Set for a previous academic year's class: open and print it, change nothing. */
  readOnly?: boolean;
}

/**
 * Teacher custom-paper upload (PDF → AI extract+solve → review → publish).
 * `done` is the legacy pre-review status; the UI treats it like `review`.
 */
export type CustomPaperStatus =
  'draft' | 'processing' | 'review' | 'done' | 'publishing' | 'published' | 'failed';

export type CustomPaperSource = 'UPLOAD' | 'MANUAL';

export interface CustomPaperItem {
  index: number;
  type?: Exclude<QuestionType, 'AUDIO'>;
  question: string;
  answer: string;
  marks?: number | null;
  /** AI-generated light hint, shown after the first try. */
  lightHint?: string;
  /** AI-generated stronger hint shown after a wrong second attempt. */
  strongHint?: string;
  /** 2–4 word concept label; becomes the subtopic (sack chip) at publish. */
  concept?: string;
  /** MCQ choices + 0-based correct index (a validated pair, or absent). */
  options?: string[] | null;
  correctOptionIdx?: number | null;
  /** TEAM's E — a line of theory, then the worked steps, one per line. */
  explanation?: string;
  /** TEAM's A — where the marks are. Must total `marks`. */
  markingScheme?: { step: string; marks: number }[];
  /** TEAM's M — the slips this question invites, most common first. */
  mistakes?: string[];
  /** Set by the teacher. Null means `defaultAllocatedSeconds`. */
  allocatedSeconds?: number | null;
  /** Null means `WORD_LIMIT` for the type. */
  wordLimit?: number | null;
  /** The video shown with the second try's help. Blank means a search for the sub-topic. */
  videoRef?: string | null;
  /**
   * The YouTube videos for this question — three, found while the upload
   * is read, or by "Find videos" in the editor — played in the exam's own
   * player with the help after try 2. Its similar questions carry the same.
   */
  videos?: VideoDTO[];
  /**
   * The pictures that are part of the question, shown with it everywhere a
   * student or a printed paper meets it: figures cropped from the uploaded
   * paper, and images the teacher added. Its similar questions show the same.
   */
  images?: QuestionImageItem[];
  /**
   * Figures the reader saw in the uploaded PDF that are not yet in `images` —
   * the editor points the teacher at the page. Never published.
   */
  figures?: PaperFigureRef[];
  /** The real sub-topic `concept` names. Null publishes `concept` as an upload sub-topic. */
  subtopicId?: string | null;
  /** The bank question this row was copied from, so the picker can say "in this paper". */
  bankId?: string | null;
  /** TEAM parts the AI wrote and the teacher has not touched since. */
  aiDrafted?: ('T' | 'E' | 'A' | 'M')[];
  /**
   * The questions a student meets at tries 2 and 3 instead of this one: same
   * sub-topic, type, marks and time, different wording, numbers or options.
   * Drafted by AI while the upload is read, reviewed here, and published into
   * one `QuestionVariantGroup` with this row's question.
   */
  similar?: SimilarQuestionItem[];
}

/**
 * One similar question on a paper row. Everything that must MATCH the row —
 * type, marks, time, word limit, sub-topic, video — is the row's and is not
 * repeated here; only what must DIFFER is.
 */
export interface SimilarQuestionItem {
  question: string;
  /** The model answer (descriptive), or the correct option's text (MCQ). */
  answer: string;
  /** MCQ only: the choices and the 0-based correct index, a validated pair. */
  options?: string[] | null;
  correctOptionIdx?: number | null;
  /** TEAM's T: the tip shown after this question is tried. */
  lightHint?: string;
  /** TEAM's E: a line of theory, then the worked steps, one per line. */
  explanation?: string;
  /** TEAM's A: where the marks are. Must total the row's marks. */
  markingScheme?: { step: string; marks: number }[];
  /** TEAM's M: the slips this question invites. */
  mistakes?: string[];
  /**
   * Its own pictures. Without an `option`: its figure, when it asks about a
   * different one from its row's — the row names the asana in its figure, so
   * this one names another, drawn by AI while it was drafted
   * (`drawSimilarPicture`). Absent, it is shown its row's figure when its text
   * refers to one (`similarAsItem`).
   *
   * With an `option`: that choice's picture, when its row's choices are
   * pictures — the row's own, under another question about them, or new ones
   * drawn for it ("which of these is Vajrasana?" over four other asanas).
   */
  images?: QuestionImageItem[];
}

/**
 * A try 2 or 3 the sitting has opened, from
 * `GET /student-papers/:spId/rungs/:questionId`: the similar question shown at
 * that try, stripped for exam delivery like every other question. `similar` is
 * false when no similar question was left to give and the paper's own question
 * is asked again.
 */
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
  /** The original PDF is still held — see `GET /teacher/custom-papers/:id/original`. */
  hasOriginal?: boolean;
  /** Its class is a previous academic year's: viewable and printable, never editable. */
  readOnly?: boolean;
}

export interface CustomPaperDetail extends CustomPaperListItem {
  error?: string | null;
  items: CustomPaperItem[];
}

/** Per-student, question-wise marks for one paper. */
export interface PaperStudentsMatrix {
  paperId: string;
  paperTitle: string;
  questions: { questionId: string; number: number; maxMarks: number }[];
  rows: {
    studentId: string;
    studentName: string;
    status: 'in_progress' | 'submitted';
    /** Aligned to `questions` order; null = not attempted / not finalized yet. */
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

// ─────────────────────── Practice & Scaffold ───────────────────────

/**
 * The unit a topic sits in, carried on every topic a student browses so a
 * screen can file its topics under their units without asking for the tree.
 */
export interface TopicUnit {
  unitId: string;
  unitName: string;
  /** The unit's place in its subject's syllabus; the order units are shown in. */
  unitOrder: number;
}

export interface PracticeTopic extends TopicUnit {
  topicId: string;
  name: string;
  subjectId: string;
  frequencyCount: number;
  confidenceBand: BandLevel | null;
}

/** `GET /subtopics` — includes board-frequency weightage for the Home page. */
export interface SubTopicWithWeightage {
  id: string;
  topicId: string;
  name: string;
  scaffoldGroundZeroRef: string | null;
  /** Summed question `frequencyCount` — how often this has appeared in past board papers. */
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
  /** Hint/re-teach material revealed ONLY after a wrong attempt. */
  support?: {
    tipsText?: string;
    theoryRef?: string;
    videoRef?: string;
    videos?: VideoDTO[];
  } | null;
}

/** One topic in the proactive Scaffold Mode picker. */
export interface ScaffoldTopic extends TopicUnit {
  topicId: string;
  name: string;
  order: number;
  /**
   * True when this topic comes before the deep-linked `fromTopicId` in the
   * syllabus: in an earlier unit, or earlier in the same unit.
   */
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

// ─────────────────────────── Analytics ───────────────────────────

export interface SubjectMastery {
  subjectId: string;
  subjectName: string;
  attempts: number;
  /** % of attempts resolved Green/Purple — the "above the Blue line" signal. */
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

// ─────────────────────────── Profile & auth ───────────────────────────

export interface UserProfileDTO {
  id: string;
  /** Null for a school student who signs in with a roll or admission number. */
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  /** From the student's profile in the ACTIVE tenant, not from the person. */
  board: Board | null;
  grade: Grade | null;
  phone: string | null;
  parentEmail: string | null;
  onboardedAt: string | null;
  onboardingComplete: boolean;
  /** Which fields this tenant's policy lets the person edit themselves. */
  canEditName: boolean;
  canEditScope: boolean;
}

/** Safe, public tenant metadata for rendering a login page. Never rostered data. */
export interface TenantPublicDTO {
  slug: string;
  name: string;
  type: TenantType;
  signupPolicy: SignupPolicy;
  logoUrl: string | null;
  themeColor: string | null;
  /** Which login surfaces this tenant actually offers. */
  surfaces: LoginSurface[];
  /** Whether the student surface accepts a school-local ID rather than an email. */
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

/**
 * Who the caller is for ONE request, in ONE tenant.
 *
 * Replaces the old flat AccountDTO, whose `role`, `school`, `board` and `grade`
 * were properties of the person. They are properties of a membership: the same
 * person can be a teacher in one workspace and a student in another, and the
 * old shape had no way to say so.
 */
export interface AccountDTO {
  id: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;

  /** Authority over the PLATFORM. 'USER' for everyone normal. */
  platformRole: PlatformRole;

  /** The resolved tenant for this request; null on platform-only surfaces. */
  tenant: { id: string; slug: string; name: string; type: TenantType } | null;

  /** The caller's membership in that tenant; null if they have none. */
  membership: {
    id: string;
    role: MembershipRole;
    status: MembershipStatus;
    board: Board | null;
    grade: Grade | null;
    /** Canonical `Subject.name`s this teacher is assigned to. Empty for students. */
    subjects: string[];
  } | null;

  /** Blocks every other managed-account route until the person picks a password. */
  mustChangePassword: boolean;

  /** True when this session was minted through the development bypass. */
  viaDevelopmentBypass: boolean;

  /** Every workspace this person can switch into. */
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

// ─────────────────────────── Curriculum ───────────────────────────
//
// Response shapes for the curriculum and classroom screens. They live here for
// the same reason the request schemas do: the client and the server were each
// declaring their own copy — `SubjectNode` and `CurriculumTree` were written out
// three times across two pages and a router, in three slightly different shapes
// — and two copies of a wire format is how a field goes missing on one side
// without anything failing.

export interface AcademicYearDTO {
  id: string;
  label: string;
  slug: string;
  /**
   * The year NEW schools start on, and the one CWY's own workspace runs. It
   * does not move an existing school: each school starts a later year itself.
   */
  isActive: boolean;
  /** Subjects in this year's syllabus — a year with none is not yet startable. */
  subjectCount?: number;
  /** Schools currently running this year. */
  schoolCount?: number;
}

/** The dotted keys every curriculum node carries. See `curriculumKey()`. */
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

/** `GET /curriculum/tree`. Subjects are empty until a board and grade are set. */
export interface CurriculumTreeDTO {
  academicYear: AcademicYearDTO;
  boards: readonly Board[];
  grades: readonly Grade[];
  subjects: CurriculumSubjectDTO[];
}

/** A node of the syllabus as a reader sees it: a name, and what sits under it. */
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

/**
 * `GET /curriculum/syllabus` — one board · grade · year whole, down to the
 * sub-topic, in syllabus order, for the console's Syllabus viewer.
 */
export interface SyllabusDTO {
  academicYear: AcademicYearDTO;
  board: Board;
  grade: Grade;
  subjects: SyllabusSubjectDTO[];
}

/** A board or a grade, as `GET /curriculum/levels` lists it. */
export interface CurriculumLevelDTO {
  code: string;
  /** For people: "Grade 9", "Maharashtra State Board". Keys never read it. */
  label: string;
  sortOrder: number;
  /** Something is filed under it — so it cannot be removed. */
  inUse: boolean;
}

export interface CurriculumLevelsDTO {
  boards: CurriculumLevelDTO[];
  grades: CurriculumLevelDTO[];
  /**
   * The board · grade pairs CWY has a syllabus for in the active year — what a
   * student may choose. A board or grade that exists but has nothing under it
   * yet is listed above and absent here.
   */
  cohorts: { board: Board; grade: Grade }[];
}

/** `GET /tenant-admin/curriculum` — what one school runs. */
export interface CurriculumSelectionDTO {
  academicYear: { id: string; label: string; slug: string };
  /**
   * The boards this school teaches (`TenantBoard`) — set by CWY, never by the
   * school. The selection below may tick grades and topics under these and no
   * other, so the screen offers only these.
   */
  boards: Board[];
  grades: { board: Board; grade: Grade }[];
  chapterIds: string[];
  /** Sub-topics skipped inside offered chapters. Every other sub-topic follows its chapter. */
  excludedSubtopicIds: string[];
}

// ─────────────────────────── Classrooms ───────────────────────────

/** One row of `Classroom.teacherScope`, flattened for display. */
export interface ClassroomScopeDTO {
  membershipId: string;
  teacherName: string;
  subjectId: string;
  subjectName: string;
  unitId: string | null;
  /** Null means the whole subject, and the UI says so rather than showing a blank. */
  unitName: string | null;
}

/** `GET /tenant-admin/classrooms`. */
export interface ClassroomDTO {
  id: string;
  /** The roster-facing code an import names — `cbse-grade-10_a`. */
  code: string;
  name: string;
  board: Board;
  grade: Grade;
  section: string | null;
  academicYear: { id: string; label: string } | null;
  studentCount: number;
  teacherCount: number;
  scope: ClassroomScopeDTO[];
  /**
   * Who looks after this class, if anyone. A relationship to this room, not a
   * role: they read every subject's work here and manage its roster.
   */
  classTeacher: { membershipId: string; name: string } | null;
}

// ─────────────────────────── School staff and roster ───────────────────────────

/** One classroom · subject · unit a teacher holds, read from the teacher's side. */
export interface StaffAssignmentDTO {
  classroomId: string;
  classroomName: string;
  subjectId: string;
  subjectName: string;
  /** Null is the whole subject. */
  unitId: string | null;
  unitName: string | null;
}

/** `GET /tenant-admin/staff` — one row. */
export interface TenantStaffMemberDTO {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: MembershipRole;
  status: MembershipStatus;
  joinedAt: string;
  pendingPasswordChange: boolean;
  /** Distinct subject names across their classroom scope. */
  subjects: string[];
  /** Distinct classes, not scope rows. */
  classroomCount: number;
  /**
   * Added by CWY — a school's first admin, or one CWY put in. Nobody inside the
   * school can suspend, re-role or reset this account; only CWY can.
   */
  provisionedByPlatform: boolean;
  /**
   * May THIS caller suspend, re-role or reset this member? Decided by the server
   * — false for a CWY-added account unless the caller is CWY support, and false
   * for the caller's own row — so the console hides what the API would refuse.
   */
  manageable: boolean;
  /** The classes this member is class teacher of. */
  classTeacherOf: { id: string; name: string }[];
  /** Every scope row they hold, for the per-teacher editor. */
  assignments: StaffAssignmentDTO[];
}

/** `POST /tenant-admin/students` — the student just created. */
export interface CreatedStudentDTO {
  userId: string;
  /** The admission number, as stored — the student's sign-in ID. */
  loginId: string;
  /** Their first password: the admission number itself, until they change it. */
  temporaryPassword: string;
}

/** A current class a student can be moved into: `GET /tenant-admin/classrooms/move-targets`. */
export interface ClassroomOptionDTO {
  id: string;
  name: string;
  code: string;
  board: Board;
  grade: Grade;
  section: string | null;
}

/** `POST /tenant-admin/students/move` — per-student outcome. */
export interface MoveStudentsResultDTO {
  moved: number;
  /** Already in that class. */
  unchanged: number;
  /**
   * In a test of the class they are leaving: they move two minutes after they
   * submit it (`ClassMoveHold`), not now, so the test is not cut short.
   */
  waiting: { membershipId: string; name: string; paperTitle: string }[];
  failed: { membershipId: string; name: string | null; error: string }[];
}

/**
 * `GET /me/class-move` — a move staff made while the student was in a test.
 * `waiting`: still in that test. `counting`: submitted; the move takes
 * effect at `effectiveAt`. `applied`: done in the last few minutes.
 */
export type ClassMoveStatusDTO =
  | { status: 'none' }
  | { status: 'waiting'; classroomName: string }
  | { status: 'counting'; classroomName: string; effectiveAt: string }
  | { status: 'applied'; classroomName: string };

/** One sitting of a paper set for a class, as Past records shows it. */
export interface PastRecordSittingDTO {
  studentPaperId: string;
  paperTitle: string;
  status: string;
  submittedAt: string | null;
  earnedMarks: number;
  totalMarks: number;
  /** How many questions closed in each bucket. */
  bins: Record<BinColor, number>;
}

/** A class a former student was in with this teacher, and what they sat there. */
export interface PastRecordClassDTO {
  classroomId: string;
  classroomName: string;
  yearLabel: string | null;
  /** The class's year is over. */
  archived: boolean;
  enrolledAt: string;
  /** Null when only the year ended, not the student's place. */
  leftAt: string | null;
  sittings: PastRecordSittingDTO[];
}

export interface PastRecordStudentDTO {
  userId: string;
  name: string;
  admissionNumber: string | null;
  classes: PastRecordClassDTO[];
}

/** `GET /teacher/past-records` — the teacher's former students and their sittings. */
export interface PastRecordsDTO {
  students: PastRecordStudentDTO[];
  /** Every class of this teacher's that a student has moved on from — the filter. */
  classrooms: { id: string; name: string; yearLabel: string | null; archived: boolean }[];
  /** More matched than are listed; search to narrow. */
  truncated: boolean;
}

/** `POST /tenant-admin/students/import` — per-row outcome. */
export interface RosterImportResultDTO {
  /** Successfully imported rows, including returning students. */
  created: {
    /** Existing account retained; the supplied password was not applied. */
    existing?: boolean;
    row: number;
    name: string;
    loginId: string;
    classroomCode: string;
  }[];
  failed: { row: number; name: string; loginId: string; error: string }[];
}

/**
 * `POST /tenant-admin/staff/import`. One entry per PERSON, not per row: a
 * teacher named on three rows is added once, and `rows` says which lines of
 * the file they came from.
 */
export interface StaffImportResultDTO {
  created: {
    rows: number[];
    name: string;
    email: string;
    role: MembershipRole;
    /**
     * Generated, and shown once — staff do not get a school-chosen password the
     * way students do. Null when the email already had a CWY account: that
     * person keeps the password they have.
     */
    temporaryPassword: string | null;
    /** Classroom · subject rows they now hold, and the class they look after. */
    scopeCount: number;
    classTeacherOf: string | null;
  }[];
  failed: { rows: number[]; name: string; email: string; error: string }[];
}

/** `GET /tenant-admin/students` — one row of the school roster. */
export interface TenantStudentDTO {
  membershipId: string;
  userId: string;
  name: string;
  status: MembershipStatus;
  joinedAt: string;
  /** The active sign-in ID, if one has been issued. */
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
  /** A move waiting for them to finish a test; null when there is none. */
  pendingMove: PendingClassMoveDTO | null;
}

/** A move that waits for the student to finish a test, as the roster shows it. */
export interface PendingClassMoveDTO {
  classroomName: string;
  /** Null while they are still in the test. */
  effectiveAt: string | null;
}

/** `GET /tenant-admin/students` — one page, newest first. */
export interface TenantStudentPageDTO {
  students: TenantStudentDTO[];
  /** Pass back as `cursor` for the next page; null on the last one. */
  nextCursor: string | null;
}

/** `GET /tenant-admin/classrooms/:id/students` — who is enrolled in one class now. */
export interface ClassroomStudentDTO {
  membershipId: string;
  name: string;
  rollNumber: string | null;
  loginId: string | null;
  status: MembershipStatus;
}

/** `GET /tenant-admin/classrooms/:id/books` — one PDF book a school gave a class. */
export interface ClassBookDTO {
  id: string;
  classroomId: string;
  title: string;
  fileName: string;
  sizeBytes: number;
  uploadedBy: string | null;
  createdAt: string;
}

/** `GET /me/books` — a book from one of the caller's own classes. */
export interface StudentBookDTO {
  id: string;
  title: string;
  fileName: string;
  sizeBytes: number;
  classroom: { id: string; name: string };
  createdAt: string;
}

/**
 * `GET /teacher/classrooms` — the caller's own classes, with the subjects THEY
 * hold in each. Deliberately not `ClassroomDTO`: a teacher is not shown the
 * classroom's full scope, which would tell them what their colleagues take.
 */
export interface TeacherClassroomDTO {
  id: string;
  code: string;
  name: string;
  board: Board;
  grade: Grade;
  studentCount: number;
  subjects: { id: string; name: string; units: (string | null)[] | null }[];
  /**
   * The caller is this class's class teacher. They read every subject here,
   * but `subjects` stays what they HOLD, so a class teacher of 10-A who takes
   * no subject in it sees the room with nothing to set a paper in.
   */
  isClassTeacher?: boolean;
  /** A previous academic year's class: listed to read, never to set a paper for. */
  readOnly?: boolean;
}

/** `GET /teacher/years` — the teacher console's year switcher. */
export interface TeacherYearsDTO {
  /** The school's current year — the default, and the only writable one. */
  current: { id: string; label: string };
  /** Newest first: the current year, then every earlier year the caller had a class in. */
  years: { id: string; label: string; current: boolean }[];
  /** "Class teacher · 10-A" — the rooms the caller looks after this year. */
  classTeacherOf: { id: string; name: string }[];
}
