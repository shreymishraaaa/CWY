-- AlterTable
ALTER TABLE "Classroom" ADD COLUMN     "classTeacherMembershipId" TEXT;

-- AlterTable
ALTER TABLE "CustomPaper" ADD COLUMN     "examYear" INTEGER,
ADD COLUMN     "isGlobal" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Paper" ADD COLUMN     "withdrawnAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "currentAcademicYearId" TEXT;

-- AlterTable
ALTER TABLE "TenantMembership" ADD COLUMN     "provisionedByPlatform" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "TenantBoard" (
    "tenantId" TEXT NOT NULL,
    "board" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantBoard_pkey" PRIMARY KEY ("tenantId","board")
);

-- CreateTable
CREATE TABLE "ClassBook" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "classroomId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "s3Key" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedByMembershipId" TEXT,
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClassBook_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClassBook_s3Key_key" ON "ClassBook"("s3Key");

-- CreateIndex
CREATE INDEX "ClassBook_tenantId_classroomId_removedAt_idx" ON "ClassBook"("tenantId", "classroomId", "removedAt");

-- CreateIndex
CREATE INDEX "CustomPaper_isGlobal_board_grade_idx" ON "CustomPaper"("isGlobal", "board", "grade");

-- AddForeignKey
ALTER TABLE "Tenant" ADD CONSTRAINT "Tenant_currentAcademicYearId_fkey" FOREIGN KEY ("currentAcademicYearId") REFERENCES "AcademicYear"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantBoard" ADD CONSTRAINT "TenantBoard_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantBoard" ADD CONSTRAINT "TenantBoard_board_fkey" FOREIGN KEY ("board") REFERENCES "CurriculumBoard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_classTeacherMembershipId_fkey" FOREIGN KEY ("classTeacherMembershipId") REFERENCES "TenantMembership"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassBook" ADD CONSTRAINT "ClassBook_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassBook" ADD CONSTRAINT "ClassBook_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassBook" ADD CONSTRAINT "ClassBook_uploadedByMembershipId_fkey" FOREIGN KEY ("uploadedByMembershipId") REFERENCES "TenantMembership"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ─── Backfills ──────────────────────────────────────────────────────────────

-- A school's boards were implied by what it offered; now they are stated, so
-- its curriculum selection can be held to them.
INSERT INTO "TenantBoard" ("tenantId", "board")
SELECT DISTINCT "tenantId", "board" FROM "TenantGradeOffering"
ON CONFLICT DO NOTHING;

-- Every school is on the year the platform has active today.
UPDATE "Tenant"
SET "currentAcademicYearId" = (SELECT "id" FROM "AcademicYear" WHERE "isActive" LIMIT 1)
WHERE "currentAcademicYearId" IS NULL;

-- A school admin nobody in the school created was put in by a CWY operator:
-- the first admin at onboarding, or a replacement. Those are protected now.
UPDATE "TenantMembership" m
SET "provisionedByPlatform" = true
FROM "Tenant" t
WHERE m."tenantId" = t."id"
  AND t."type" = 'SCHOOL'
  AND m."role" = 'SCHOOL_ADMIN'
  AND m."createdByMembershipId" IS NULL;

-- A roll number is unique within a CLASS, not a school: Roll 1 sits in 10-A and
-- in 10-B. The sign-in ID (TenantLoginIdentifier, unique per school) is what
-- must not repeat, and it now carries the roll and, on a clash, the class.
DROP INDEX IF EXISTS "student_profile_roll_number_uq";
