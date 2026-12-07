ALTER TYPE "AnswerMethod" ADD VALUE 'SKIPPED';

ALTER TABLE "Attempt" ADD COLUMN     "aiHint" TEXT;

ALTER TABLE "Question" ADD COLUMN     "strongHintText" TEXT;
