-- AlterTable
ALTER TABLE "Homework" ADD COLUMN     "draftedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "sentItems" JSONB[] DEFAULT ARRAY[]::JSONB[],
ADD COLUMN     "sentMessage" TEXT;

-- Backfill the sent copy. Until now Send overwrote the draft with what it sent,
-- so for a list that has been sent, `items` and `message` ARE the sent copy.
-- Without this, every list already on a child's Today would empty on deploy.
UPDATE "Homework"
SET "sentItems" = "items", "sentMessage" = "message"
WHERE "sentAt" IS NOT NULL;
