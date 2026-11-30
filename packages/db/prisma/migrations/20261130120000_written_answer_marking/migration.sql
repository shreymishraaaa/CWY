-- Written answers: what the scan model read, and the marks a teacher gives.
-- Expand only: every column is nullable and nothing reads it as required.

-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "scanTranscript" TEXT,
ADD COLUMN     "teacherMarks" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "QuestionResult" ADD COLUMN     "markedAt" TIMESTAMP(3),
ADD COLUMN     "markedById" TEXT;

-- AddForeignKey
ALTER TABLE "QuestionResult" ADD CONSTRAINT "QuestionResult_markedById_fkey" FOREIGN KEY ("markedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
