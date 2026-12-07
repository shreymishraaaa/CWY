ALTER TABLE "Homework" ADD COLUMN     "draftedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "sentItems" JSONB[] DEFAULT ARRAY[]::JSONB[],
ADD COLUMN     "sentMessage" TEXT;

UPDATE "Homework"
SET "sentItems" = "items", "sentMessage" = "message"
WHERE "sentAt" IS NOT NULL;
