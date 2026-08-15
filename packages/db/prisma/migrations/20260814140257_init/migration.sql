-- CreateEnum
CREATE TYPE "BinColor" AS ENUM ('GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK');

-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('MCQ', 'SHORT_DESC', 'MEDIUM_DESC', 'LONG_DESC', 'AUDIO');

-- CreateEnum
CREATE TYPE "Difficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');

-- CreateEnum
CREATE TYPE "AnswerMethod" AS ENUM ('OPTION', 'SCAN', 'TYPED', 'AUDIO');

-- CreateEnum
CREATE TYPE "PaperMode" AS ENUM ('EXAM', 'PRACTICE', 'MINI_TEST');

-- CreateEnum
CREATE TYPE "TimerMode" AS ENUM ('ADVISORY', 'ENFORCED');

-- CreateEnum
CREATE TYPE "PeerStatus" AS ENUM ('SUGGESTED', 'ACTIVE', 'DONE');

-- CreateEnum
CREATE TYPE "Board" AS ENUM ('ICSE', 'CBSE');

-- CreateEnum
CREATE TYPE "Grade" AS ENUM ('TEN', 'TWELVE');

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('STUDENT', 'TEACHER', 'ADMIN');

-- CreateEnum
CREATE TYPE "BandLevel" AS ENUM ('GREEN', 'BLUE', 'ORANGE_PINK');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('DUE_CARDS', 'FORMULA_BRUSHUP', 'PARENT_DIGEST');

-- CreateEnum
CREATE TYPE "HomeworkStatus" AS ENUM ('PREVIEW', 'SENT', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "JobType" AS ENUM ('AI_GRADE', 'REPORT_GENERATION', 'CUSTOM_PAPER_EXTRACT');

-- CreateEnum
CREATE TYPE "JobState" AS ENUM ('waiting', 'active', 'completed', 'failed');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "role" "Role" NOT NULL DEFAULT 'STUDENT',
    "firstName" TEXT,
    "lastName" TEXT,
    "board" "Board",
    "grade" "Grade",
    "school" TEXT,
    "teacherSubject" TEXT,
    "phone" TEXT,
    "parentEmail" TEXT,
    "onboardedAt" TIMESTAMP(3),
    "banned" BOOLEAN,
    "banReason" TEXT,
    "banExpires" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" TEXT NOT NULL,
    "impersonatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "password" TEXT,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "refreshTokenExpiresAt" TIMESTAMP(3),
    "scope" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Verification" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subject" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "languageCode" TEXT NOT NULL DEFAULT 'en',
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Topic" (
    "id" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Topic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubTopic" (
    "id" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scaffoldGroundZeroRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubTopic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Question" (
    "id" TEXT NOT NULL,
    "subtopicId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "type" "QuestionType" NOT NULL,
    "allocatedSeconds" INTEGER NOT NULL,
    "maxMarks" DOUBLE PRECISION NOT NULL,
    "difficulty" "Difficulty",
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "prompt" TEXT,
    "options" JSONB,
    "correctOptionIdx" INTEGER,
    "correctAnswer" TEXT,
    "tipsText" TEXT,
    "theoryRef" TEXT,
    "videoRef" TEXT,
    "scaffoldSetRef" TEXT,
    "workedExamples" JSONB[],
    "markingScheme" TEXT,
    "commonErrors" JSONB[],
    "boardYears" INTEGER[],
    "frequencyCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Question_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScaffoldLevel" (
    "id" TEXT NOT NULL,
    "subtopicId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "level" INTEGER NOT NULL,
    "theoryNote" TEXT NOT NULL,
    "workedExamples" JSONB[],
    "practiceQIds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScaffoldLevel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Paper" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "questionIds" TEXT[],
    "totalMarks" DOUBLE PRECISION NOT NULL,
    "totalSeconds" INTEGER NOT NULL,
    "timerMode" "TimerMode" NOT NULL DEFAULT 'ADVISORY',
    "mode" "PaperMode" NOT NULL DEFAULT 'EXAM',
    "topicFilter" TEXT,
    "examYear" INTEGER,
    "createdBy" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'SEED',
    "school" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Paper_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentPaper" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "paperId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'in_progress',
    "totalTimeOnTask" INTEGER NOT NULL DEFAULT 0,
    "hintTimeSeconds" INTEGER NOT NULL DEFAULT 0,
    "videoTimeSeconds" INTEGER NOT NULL DEFAULT 0,
    "theoryTimeSeconds" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentPaper_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attempt" (
    "id" TEXT NOT NULL,
    "studentPaperId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "attemptIndex" INTEGER NOT NULL,
    "submittedAnswer" TEXT,
    "answerMethod" "AnswerMethod" NOT NULL,
    "isCorrect" BOOLEAN,
    "secondsTaken" INTEGER NOT NULL,
    "gradedBy" TEXT NOT NULL DEFAULT 'auto',
    "s3Key" TEXT,
    "partialMarks" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestionResult" (
    "id" TEXT NOT NULL,
    "studentPaperId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "finalBin" "BinColor" NOT NULL,
    "earnedMarks" DOUBLE PRECISION NOT NULL,
    "attemptsUsed" INTEGER NOT NULL,
    "overTime" BOOLEAN NOT NULL DEFAULT false,
    "scaffoldActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuestionResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskCard" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "currentBin" "BinColor" NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "lastReviewedAt" TIMESTAMP(3),
    "easeFactor" DOUBLE PRECISION NOT NULL DEFAULT 2.5,
    "reviewCount" INTEGER NOT NULL DEFAULT 0,
    "movedToGreenByStudent" BOOLEAN NOT NULL DEFAULT false,
    "confirmedGreen" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfidenceBand" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "band" "BandLevel",
    "papersCount" INTEGER NOT NULL DEFAULT 0,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfidenceBand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PracticeResult" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "bin" "BinColor" NOT NULL,
    "level" INTEGER,
    "source" TEXT NOT NULL DEFAULT 'practice',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PracticeResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestionTiming" (
    "studentPaperId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastEventAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attemptsSeen" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuestionTiming_pkey" PRIMARY KEY ("studentPaperId","questionId")
);

-- CreateTable
CREATE TABLE "IntegrityEvent" (
    "id" TEXT NOT NULL,
    "studentPaperId" TEXT NOT NULL,
    "questionId" TEXT,
    "type" TEXT NOT NULL,
    "meta" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrityEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Job" (
    "id" TEXT NOT NULL,
    "type" "JobType" NOT NULL,
    "state" "JobState" NOT NULL DEFAULT 'waiting',
    "studentId" TEXT,
    "studentPaperId" TEXT,
    "questionId" TEXT,
    "result" JSONB,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "subjectId" TEXT,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "deepLink" TEXT NOT NULL,
    "channels" TEXT[],
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'SENT',
    "dedupeKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GardenState" (
    "studentId" TEXT NOT NULL,
    "streak" INTEGER NOT NULL DEFAULT 0,
    "longestStreak" INTEGER NOT NULL DEFAULT 0,
    "lastActive" TIMESTAMP(3),
    "todayXP" INTEGER NOT NULL DEFAULT 0,
    "activeDays" TEXT[],
    "freezeCredits" INTEGER NOT NULL DEFAULT 2,
    "freezeUsedOn" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GardenState_pkey" PRIMARY KEY ("studentId")
);

-- CreateTable
CREATE TABLE "DailyStudyPlan" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "dayKey" TEXT NOT NULL,
    "items" JSONB[],
    "focusTopics" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "estTotalSeconds" INTEGER NOT NULL DEFAULT 0,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyStudyPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeeklySheet" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "weekKey" TEXT NOT NULL,
    "sections" JSONB[],
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WeeklySheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeerPair" (
    "id" TEXT NOT NULL,
    "paperId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "teachStudentId" TEXT NOT NULL,
    "helpStudentIds" TEXT[],
    "status" "PeerStatus" NOT NULL DEFAULT 'SUGGESTED',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PeerPair_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Homework" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "paperId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "items" JSONB[],
    "estTotalSeconds" INTEGER NOT NULL DEFAULT 0,
    "timeCap" INTEGER NOT NULL,
    "flags" TEXT[],
    "status" "HomeworkStatus" NOT NULL DEFAULT 'PREVIEW',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "Homework_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PTMReport" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "termStart" TIMESTAMP(3) NOT NULL,
    "termEnd" TIMESTAMP(3) NOT NULL,
    "effortData" JSONB NOT NULL,
    "progressData" JSONB NOT NULL,
    "strengthTopics" TEXT[],
    "growthTopics" TEXT[],
    "nextSteps" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PTMReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomPaper" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "title" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'processing',
    "s3Key" TEXT,
    "rawText" TEXT,
    "contentHash" TEXT,
    "items" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "subjectId" TEXT,
    "school" TEXT,
    "publishedPaperId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomPaper_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestionReport" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "status" "ReportStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedBy" TEXT,
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "QuestionReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "User"("role");

-- CreateIndex
CREATE INDEX "User_school_idx" ON "User"("school");

-- CreateIndex
CREATE INDEX "User_board_grade_idx" ON "User"("board", "grade");

-- CreateIndex
CREATE UNIQUE INDEX "Session_token_key" ON "Session"("token");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Account_providerId_accountId_key" ON "Account"("providerId", "accountId");

-- CreateIndex
CREATE INDEX "Verification_identifier_idx" ON "Verification"("identifier");

-- CreateIndex
CREATE INDEX "Subject_board_grade_idx" ON "Subject"("board", "grade");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_name_board_grade_key" ON "Subject"("name", "board", "grade");

-- CreateIndex
CREATE INDEX "Topic_subjectId_idx" ON "Topic"("subjectId");

-- CreateIndex
CREATE INDEX "Topic_subjectId_order_idx" ON "Topic"("subjectId", "order");

-- CreateIndex
CREATE INDEX "SubTopic_topicId_idx" ON "SubTopic"("topicId");

-- CreateIndex
CREATE INDEX "Question_subtopicId_idx" ON "Question"("subtopicId");

-- CreateIndex
CREATE INDEX "Question_board_grade_idx" ON "Question"("board", "grade");

-- CreateIndex
CREATE INDEX "Question_board_grade_frequencyCount_idx" ON "Question"("board", "grade", "frequencyCount");

-- CreateIndex
CREATE INDEX "ScaffoldLevel_board_grade_idx" ON "ScaffoldLevel"("board", "grade");

-- CreateIndex
CREATE INDEX "ScaffoldLevel_subtopicId_idx" ON "ScaffoldLevel"("subtopicId");

-- CreateIndex
CREATE UNIQUE INDEX "ScaffoldLevel_subtopicId_level_board_grade_key" ON "ScaffoldLevel"("subtopicId", "level", "board", "grade");

-- CreateIndex
CREATE INDEX "Paper_subjectId_idx" ON "Paper"("subjectId");

-- CreateIndex
CREATE INDEX "Paper_board_grade_idx" ON "Paper"("board", "grade");

-- CreateIndex
CREATE INDEX "Paper_board_grade_source_idx" ON "Paper"("board", "grade", "source");

-- CreateIndex
CREATE INDEX "Paper_createdBy_board_grade_idx" ON "Paper"("createdBy", "board", "grade");

-- CreateIndex
CREATE INDEX "Paper_board_grade_source_school_idx" ON "Paper"("board", "grade", "source", "school");

-- CreateIndex
CREATE INDEX "StudentPaper_studentId_idx" ON "StudentPaper"("studentId");

-- CreateIndex
CREATE INDEX "StudentPaper_paperId_idx" ON "StudentPaper"("paperId");

-- CreateIndex
CREATE INDEX "StudentPaper_studentId_paperId_status_idx" ON "StudentPaper"("studentId", "paperId", "status");

-- CreateIndex
CREATE INDEX "StudentPaper_paperId_startedAt_idx" ON "StudentPaper"("paperId", "startedAt");

-- CreateIndex
CREATE INDEX "Attempt_studentPaperId_idx" ON "Attempt"("studentPaperId");

-- CreateIndex
CREATE INDEX "Attempt_questionId_idx" ON "Attempt"("questionId");

-- CreateIndex
CREATE UNIQUE INDEX "Attempt_studentPaperId_questionId_attemptIndex_key" ON "Attempt"("studentPaperId", "questionId", "attemptIndex");

-- CreateIndex
CREATE INDEX "QuestionResult_studentPaperId_idx" ON "QuestionResult"("studentPaperId");

-- CreateIndex
CREATE INDEX "QuestionResult_questionId_idx" ON "QuestionResult"("questionId");

-- CreateIndex
CREATE INDEX "QuestionResult_finalBin_createdAt_idx" ON "QuestionResult"("finalBin", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "QuestionResult_studentPaperId_questionId_key" ON "QuestionResult"("studentPaperId", "questionId");

-- CreateIndex
CREATE INDEX "TaskCard_studentId_dueDate_idx" ON "TaskCard"("studentId", "dueDate");

-- CreateIndex
CREATE INDEX "TaskCard_questionId_idx" ON "TaskCard"("questionId");

-- CreateIndex
CREATE INDEX "TaskCard_dueDate_idx" ON "TaskCard"("dueDate");

-- CreateIndex
CREATE INDEX "TaskCard_studentId_currentBin_idx" ON "TaskCard"("studentId", "currentBin");

-- CreateIndex
CREATE UNIQUE INDEX "TaskCard_studentId_questionId_key" ON "TaskCard"("studentId", "questionId");

-- CreateIndex
CREATE INDEX "ConfidenceBand_studentId_board_grade_idx" ON "ConfidenceBand"("studentId", "board", "grade");

-- CreateIndex
CREATE UNIQUE INDEX "ConfidenceBand_studentId_topicId_board_grade_key" ON "ConfidenceBand"("studentId", "topicId", "board", "grade");

-- CreateIndex
CREATE INDEX "PracticeResult_studentId_idx" ON "PracticeResult"("studentId");

-- CreateIndex
CREATE INDEX "PracticeResult_sessionId_idx" ON "PracticeResult"("sessionId");

-- CreateIndex
CREATE INDEX "PracticeResult_bin_createdAt_idx" ON "PracticeResult"("bin", "createdAt");

-- CreateIndex
CREATE INDEX "PracticeResult_studentId_questionId_idx" ON "PracticeResult"("studentId", "questionId");

-- CreateIndex
CREATE UNIQUE INDEX "PracticeResult_sessionId_questionId_key" ON "PracticeResult"("sessionId", "questionId");

-- CreateIndex
CREATE INDEX "QuestionTiming_studentPaperId_idx" ON "QuestionTiming"("studentPaperId");

-- CreateIndex
CREATE INDEX "IntegrityEvent_studentPaperId_idx" ON "IntegrityEvent"("studentPaperId");

-- CreateIndex
CREATE INDEX "IntegrityEvent_studentPaperId_type_idx" ON "IntegrityEvent"("studentPaperId", "type");

-- CreateIndex
CREATE INDEX "Job_studentPaperId_idx" ON "Job"("studentPaperId");

-- CreateIndex
CREATE INDEX "Job_studentId_idx" ON "Job"("studentId");

-- CreateIndex
CREATE INDEX "Job_state_createdAt_idx" ON "Job"("state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");

-- CreateIndex
CREATE INDEX "Notification_studentId_createdAt_idx" ON "Notification"("studentId", "createdAt");

-- CreateIndex
CREATE INDEX "DailyStudyPlan_studentId_idx" ON "DailyStudyPlan"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "DailyStudyPlan_studentId_dayKey_key" ON "DailyStudyPlan"("studentId", "dayKey");

-- CreateIndex
CREATE INDEX "WeeklySheet_studentId_idx" ON "WeeklySheet"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "WeeklySheet_studentId_weekKey_key" ON "WeeklySheet"("studentId", "weekKey");

-- CreateIndex
CREATE INDEX "PeerPair_paperId_idx" ON "PeerPair"("paperId");

-- CreateIndex
CREATE INDEX "PeerPair_paperId_status_idx" ON "PeerPair"("paperId", "status");

-- CreateIndex
CREATE INDEX "Homework_paperId_idx" ON "Homework"("paperId");

-- CreateIndex
CREATE INDEX "Homework_studentId_idx" ON "Homework"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "Homework_paperId_studentId_key" ON "Homework"("paperId", "studentId");

-- CreateIndex
CREATE INDEX "PTMReport_teacherId_idx" ON "PTMReport"("teacherId");

-- CreateIndex
CREATE INDEX "PTMReport_studentId_idx" ON "PTMReport"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "PTMReport_studentId_teacherId_termStart_termEnd_key" ON "PTMReport"("studentId", "teacherId", "termStart", "termEnd");

-- CreateIndex
CREATE INDEX "CustomPaper_teacherId_createdAt_idx" ON "CustomPaper"("teacherId", "createdAt");

-- CreateIndex
CREATE INDEX "CustomPaper_teacherId_contentHash_idx" ON "CustomPaper"("teacherId", "contentHash");

-- CreateIndex
CREATE INDEX "CustomPaper_board_grade_idx" ON "CustomPaper"("board", "grade");

-- CreateIndex
CREATE INDEX "QuestionReport_status_createdAt_idx" ON "QuestionReport"("status", "createdAt");

-- CreateIndex
CREATE INDEX "QuestionReport_questionId_idx" ON "QuestionReport"("questionId");

-- CreateIndex
CREATE INDEX "QuestionReport_studentId_idx" ON "QuestionReport"("studentId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Topic" ADD CONSTRAINT "Topic_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubTopic" ADD CONSTRAINT "SubTopic_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Question" ADD CONSTRAINT "Question_subtopicId_fkey" FOREIGN KEY ("subtopicId") REFERENCES "SubTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScaffoldLevel" ADD CONSTRAINT "ScaffoldLevel_subtopicId_fkey" FOREIGN KEY ("subtopicId") REFERENCES "SubTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPaper" ADD CONSTRAINT "StudentPaper_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPaper" ADD CONSTRAINT "StudentPaper_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attempt" ADD CONSTRAINT "Attempt_studentPaperId_fkey" FOREIGN KEY ("studentPaperId") REFERENCES "StudentPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionResult" ADD CONSTRAINT "QuestionResult_studentPaperId_fkey" FOREIGN KEY ("studentPaperId") REFERENCES "StudentPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionResult" ADD CONSTRAINT "QuestionResult_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskCard" ADD CONSTRAINT "TaskCard_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskCard" ADD CONSTRAINT "TaskCard_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfidenceBand" ADD CONSTRAINT "ConfidenceBand_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PracticeResult" ADD CONSTRAINT "PracticeResult_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GardenState" ADD CONSTRAINT "GardenState_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyStudyPlan" ADD CONSTRAINT "DailyStudyPlan_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklySheet" ADD CONSTRAINT "WeeklySheet_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Homework" ADD CONSTRAINT "Homework_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Homework" ADD CONSTRAINT "Homework_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PTMReport" ADD CONSTRAINT "PTMReport_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PTMReport" ADD CONSTRAINT "PTMReport_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomPaper" ADD CONSTRAINT "CustomPaper_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionReport" ADD CONSTRAINT "QuestionReport_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
