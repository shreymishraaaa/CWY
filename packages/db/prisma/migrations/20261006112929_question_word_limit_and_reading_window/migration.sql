-- Expand only: two nullable, display-only columns the paper editor sets.
-- Rows published before this keep null, which means "no limit" and "no
-- reading window" -- exactly how they behaved.
-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "answerUnlockSeconds" INTEGER,
ADD COLUMN     "wordLimit" INTEGER;
