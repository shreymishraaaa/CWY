-- CreateEnum
CREATE TYPE "AttemptJourney" AS ENUM ('SAME_QUESTION', 'SIMILAR_QUESTIONS');

-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "servedQuestionId" TEXT;

-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "variantGroupId" TEXT;

-- AlterTable
-- Hand-edited, in two steps on purpose. Adding the column with the old flow as
-- its default stamps every sitting that already exists SAME_QUESTION — one in
-- progress across this deploy must finish on the flow it began with, and a
-- submitted one was sat on that flow. Only then does the default move, so
-- every sitting created from here on runs the new journey.
ALTER TABLE "StudentPaper" ADD COLUMN     "journey" "AttemptJourney" NOT NULL DEFAULT 'SAME_QUESTION';
ALTER TABLE "StudentPaper" ALTER COLUMN "journey" SET DEFAULT 'SIMILAR_QUESTIONS';

-- Backfill (hand-added). Every attempt made before this column existed
-- answered the paper's own question. NOT NULL waits for the contract migration.
UPDATE "Attempt" SET "servedQuestionId" = "questionId" WHERE "servedQuestionId" IS NULL;

-- CreateTable
CREATE TABLE "QuestionVariantGroup" (
    "id" TEXT NOT NULL,
    "visibility" "ContentVisibility" NOT NULL DEFAULT 'GLOBAL',
    "ownerTenantId" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuestionVariantGroup_pkey" PRIMARY KEY ("id")
);

-- Hand-added: the same agreement `question_visibility_owner_chk` enforces on
-- its members. A GLOBAL group with an owner, or a TENANT one without, is an
-- unreachable state the database refuses rather than trusting every caller.
ALTER TABLE "QuestionVariantGroup"
  ADD CONSTRAINT "variant_group_visibility_owner_chk"
  CHECK (
    ("visibility" = 'GLOBAL' AND "ownerTenantId" IS NULL)
    OR ("visibility" = 'TENANT' AND "ownerTenantId" IS NOT NULL)
  );

-- CreateTable
CREATE TABLE "LadderRung" (
    "studentPaperId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "attemptIndex" INTEGER NOT NULL,
    "servedQuestionId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LadderRung_pkey" PRIMARY KEY ("studentPaperId","questionId","attemptIndex")
);

-- CreateIndex
CREATE INDEX "QuestionVariantGroup_ownerTenantId_idx" ON "QuestionVariantGroup"("ownerTenantId");

-- CreateIndex
CREATE INDEX "LadderRung_servedQuestionId_idx" ON "LadderRung"("servedQuestionId");

-- CreateIndex
CREATE INDEX "Attempt_servedQuestionId_idx" ON "Attempt"("servedQuestionId");

-- CreateIndex
CREATE INDEX "Question_variantGroupId_idx" ON "Question"("variantGroupId");

-- AddForeignKey
ALTER TABLE "Question" ADD CONSTRAINT "Question_variantGroupId_fkey" FOREIGN KEY ("variantGroupId") REFERENCES "QuestionVariantGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionVariantGroup" ADD CONSTRAINT "QuestionVariantGroup_ownerTenantId_fkey" FOREIGN KEY ("ownerTenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LadderRung" ADD CONSTRAINT "LadderRung_studentPaperId_fkey" FOREIGN KEY ("studentPaperId") REFERENCES "StudentPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;
