-- AlterEnum
ALTER TYPE "JobType" ADD VALUE 'ANSWER_REVIEW';

-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" TEXT,
ADD COLUMN     "teacherBin" "BinColor";

-- AddForeignKey
ALTER TABLE "Attempt" ADD CONSTRAINT "Attempt_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
