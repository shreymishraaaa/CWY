ALTER TABLE "Attempt" ADD COLUMN     "scanTranscript" TEXT,
ADD COLUMN     "teacherMarks" DOUBLE PRECISION;

ALTER TABLE "QuestionResult" ADD COLUMN     "markedAt" TIMESTAMP(3),
ADD COLUMN     "markedById" TEXT;

ALTER TABLE "QuestionResult" ADD CONSTRAINT "QuestionResult_markedById_fkey" FOREIGN KEY ("markedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
