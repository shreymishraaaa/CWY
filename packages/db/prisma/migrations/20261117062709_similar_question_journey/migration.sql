CREATE TYPE "AttemptJourney" AS ENUM ('SAME_QUESTION', 'SIMILAR_QUESTIONS');

ALTER TABLE "Attempt" ADD COLUMN     "servedQuestionId" TEXT;

ALTER TABLE "Question" ADD COLUMN     "variantGroupId" TEXT;

ALTER TABLE "StudentPaper" ADD COLUMN     "journey" "AttemptJourney" NOT NULL DEFAULT 'SAME_QUESTION';
ALTER TABLE "StudentPaper" ALTER COLUMN "journey" SET DEFAULT 'SIMILAR_QUESTIONS';

UPDATE "Attempt" SET "servedQuestionId" = "questionId" WHERE "servedQuestionId" IS NULL;

CREATE TABLE "QuestionVariantGroup" (
    "id" TEXT NOT NULL,
    "visibility" "ContentVisibility" NOT NULL DEFAULT 'GLOBAL',
    "ownerTenantId" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuestionVariantGroup_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "QuestionVariantGroup"
  ADD CONSTRAINT "variant_group_visibility_owner_chk"
  CHECK (
    ("visibility" = 'GLOBAL' AND "ownerTenantId" IS NULL)
    OR ("visibility" = 'TENANT' AND "ownerTenantId" IS NOT NULL)
  );

CREATE TABLE "LadderRung" (
    "studentPaperId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "attemptIndex" INTEGER NOT NULL,
    "servedQuestionId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LadderRung_pkey" PRIMARY KEY ("studentPaperId","questionId","attemptIndex")
);

CREATE INDEX "QuestionVariantGroup_ownerTenantId_idx" ON "QuestionVariantGroup"("ownerTenantId");

CREATE INDEX "LadderRung_servedQuestionId_idx" ON "LadderRung"("servedQuestionId");

CREATE INDEX "Attempt_servedQuestionId_idx" ON "Attempt"("servedQuestionId");

CREATE INDEX "Question_variantGroupId_idx" ON "Question"("variantGroupId");

ALTER TABLE "Question" ADD CONSTRAINT "Question_variantGroupId_fkey" FOREIGN KEY ("variantGroupId") REFERENCES "QuestionVariantGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "QuestionVariantGroup" ADD CONSTRAINT "QuestionVariantGroup_ownerTenantId_fkey" FOREIGN KEY ("ownerTenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LadderRung" ADD CONSTRAINT "LadderRung_studentPaperId_fkey" FOREIGN KEY ("studentPaperId") REFERENCES "StudentPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;
