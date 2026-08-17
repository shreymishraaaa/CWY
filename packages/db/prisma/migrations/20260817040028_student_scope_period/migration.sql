-- CreateEnum
CREATE TYPE "ScopeChangeReason" AS ENUM ('ONBOARDING', 'CORRECTION', 'PROGRESSION');

-- DropIndex
DROP INDEX "Question_tags_gin_idx";

-- CreateTable
CREATE TABLE "StudentScopePeriod" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "reason" "ScopeChangeReason" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentScopePeriod_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StudentScopePeriod_studentId_startedAt_idx" ON "StudentScopePeriod"("studentId", "startedAt");

-- CreateIndex
CREATE INDEX "StudentScopePeriod_studentId_endedAt_idx" ON "StudentScopePeriod"("studentId", "endedAt");

-- AddForeignKey
ALTER TABLE "StudentScopePeriod" ADD CONSTRAINT "StudentScopePeriod_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
