-- A class move waiting for a student to finish a test (ClassMoveHold).
--
-- Expand only: a new table nothing existing reads or writes.

-- CreateTable
CREATE TABLE "ClassMoveHold" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "toClassroomId" TEXT NOT NULL,
    "studentPaperId" TEXT NOT NULL,
    "requestedByUserId" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveAt" TIMESTAMP(3),
    "appliedAt" TIMESTAMP(3),

    CONSTRAINT "ClassMoveHold_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClassMoveHold_membershipId_key" ON "ClassMoveHold"("membershipId");

-- CreateIndex
CREATE INDEX "ClassMoveHold_tenantId_appliedAt_idx" ON "ClassMoveHold"("tenantId", "appliedAt");

-- CreateIndex
CREATE INDEX "ClassMoveHold_appliedAt_effectiveAt_idx" ON "ClassMoveHold"("appliedAt", "effectiveAt");

-- CreateIndex
CREATE INDEX "ClassMoveHold_studentPaperId_idx" ON "ClassMoveHold"("studentPaperId");

-- AddForeignKey
ALTER TABLE "ClassMoveHold" ADD CONSTRAINT "ClassMoveHold_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassMoveHold" ADD CONSTRAINT "ClassMoveHold_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassMoveHold" ADD CONSTRAINT "ClassMoveHold_toClassroomId_fkey" FOREIGN KEY ("toClassroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassMoveHold" ADD CONSTRAINT "ClassMoveHold_studentPaperId_fkey" FOREIGN KEY ("studentPaperId") REFERENCES "StudentPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;

