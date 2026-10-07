-- Boards and grades become data.
--
-- Hand-written in place of what `prisma migrate dev` generated: for an enum →
-- text change Prisma emits DROP COLUMN + ADD COLUMN, which would empty all 36
-- board/grade columns and silently drop every index built on them. Here each
-- column is converted IN PLACE, so every stored value and every index survives,
-- and an old instance still writing 'CBSE' / 'TEN' during a rolling deploy
-- writes a value the new column accepts (expand/contract, rule 10).

-- 1. The lookup tables, filled with the only codes any row can hold today.
CREATE TABLE "CurriculumBoard" (
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CurriculumBoard_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "CurriculumGrade" (
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CurriculumGrade_pkey" PRIMARY KEY ("code")
);

INSERT INTO "CurriculumBoard" ("code", "label", "sortOrder") VALUES
  ('CBSE', 'CBSE', 10),
  ('ICSE', 'ICSE', 20);

INSERT INTO "CurriculumGrade" ("code", "label", "sortOrder") VALUES
  ('TEN', 'Grade 10', 10),
  ('TWELVE', 'Grade 12', 12);

-- 2. The MVP grade checks go: a grade is now valid when it is a row above.
ALTER TABLE "Paper" DROP CONSTRAINT IF EXISTS "paper_grade_mvp_chk";
ALTER TABLE "Question" DROP CONSTRAINT IF EXISTS "question_grade_mvp_chk";
ALTER TABLE "Subject" DROP CONSTRAINT IF EXISTS "subject_grade_mvp_chk";
ALTER TABLE "StudentMembershipProfile" DROP CONSTRAINT IF EXISTS "student_profile_grade_mvp_chk";
ALTER TABLE "Classroom" DROP CONSTRAINT IF EXISTS "classroom_grade_mvp_chk";

-- 3. Enum → text, in place.
ALTER TABLE "Classroom"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "ConfidenceBand"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "CustomPaper"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "DailyStudyPlan"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "Homework"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "Notification"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "PTMReport"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "Paper"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "PeerPair"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "PracticeResult"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "Question"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "QuestionReport"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "ScaffoldLevel"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "StudentMembershipProfile"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "StudentScopePeriod"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "Subject"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "TenantGradeOffering"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;
ALTER TABLE "WeeklySheet"
  ALTER COLUMN "board" TYPE TEXT USING "board"::text,
  ALTER COLUMN "grade" TYPE TEXT USING "grade"::text;

-- 4. Nothing uses the enum types any more — except, when every migration runs
-- in ONE session (a fresh install, or Prisma's shadow database), the temporary
-- helper `20260819120000_curriculum_tree_and_classroom_scope` created in pg_temp
-- and never dropped, whose signature takes "Grade". It dies with its session;
-- here it is dropped first, or the type cannot be.
DROP FUNCTION IF EXISTS pg_temp.cwy_grade_segment("Grade");
DROP TYPE "Board";
DROP TYPE "Grade";

-- 5. Every board/grade column points at its row. ON UPDATE CASCADE is belt and
-- braces — codes are immutable by policy — and ON DELETE RESTRICT is what stops a
-- board or grade still in use from being removed.
ALTER TABLE "StudentScopePeriod" ADD CONSTRAINT "StudentScopePeriod_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentScopePeriod" ADD CONSTRAINT "StudentScopePeriod_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentMembershipProfile" ADD CONSTRAINT "StudentMembershipProfile_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentMembershipProfile" ADD CONSTRAINT "StudentMembershipProfile_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TenantGradeOffering" ADD CONSTRAINT "TenantGradeOffering_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TenantGradeOffering" ADD CONSTRAINT "TenantGradeOffering_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Subject" ADD CONSTRAINT "Subject_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Subject" ADD CONSTRAINT "Subject_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Question" ADD CONSTRAINT "Question_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Question" ADD CONSTRAINT "Question_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ScaffoldLevel" ADD CONSTRAINT "ScaffoldLevel_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ScaffoldLevel" ADD CONSTRAINT "ScaffoldLevel_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ConfidenceBand" ADD CONSTRAINT "ConfidenceBand_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ConfidenceBand" ADD CONSTRAINT "ConfidenceBand_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PracticeResult" ADD CONSTRAINT "PracticeResult_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PracticeResult" ADD CONSTRAINT "PracticeResult_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DailyStudyPlan" ADD CONSTRAINT "DailyStudyPlan_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DailyStudyPlan" ADD CONSTRAINT "DailyStudyPlan_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WeeklySheet" ADD CONSTRAINT "WeeklySheet_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WeeklySheet" ADD CONSTRAINT "WeeklySheet_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PeerPair" ADD CONSTRAINT "PeerPair_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PeerPair" ADD CONSTRAINT "PeerPair_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Homework" ADD CONSTRAINT "Homework_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Homework" ADD CONSTRAINT "Homework_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PTMReport" ADD CONSTRAINT "PTMReport_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PTMReport" ADD CONSTRAINT "PTMReport_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomPaper" ADD CONSTRAINT "CustomPaper_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomPaper" ADD CONSTRAINT "CustomPaper_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuestionReport" ADD CONSTRAINT "QuestionReport_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuestionReport" ADD CONSTRAINT "QuestionReport_grade_fkey" FOREIGN KEY ("grade") REFERENCES "CurriculumGrade"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
