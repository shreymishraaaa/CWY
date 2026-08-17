-- AlterEnum
ALTER TYPE "AnswerMethod" ADD VALUE 'SKIPPED';

-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "aiHint" TEXT;

-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "strongHintText" TEXT;
