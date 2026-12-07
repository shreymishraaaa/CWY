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

CREATE UNIQUE INDEX "ClassMoveHold_membershipId_key" ON "ClassMoveHold"("membershipId");

CREATE INDEX "ClassMoveHold_tenantId_appliedAt_idx" ON "ClassMoveHold"("tenantId", "appliedAt");

CREATE INDEX "ClassMoveHold_appliedAt_effectiveAt_idx" ON "ClassMoveHold"("appliedAt", "effectiveAt");

CREATE INDEX "ClassMoveHold_studentPaperId_idx" ON "ClassMoveHold"("studentPaperId");

ALTER TABLE "ClassMoveHold" ADD CONSTRAINT "ClassMoveHold_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClassMoveHold" ADD CONSTRAINT "ClassMoveHold_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClassMoveHold" ADD CONSTRAINT "ClassMoveHold_toClassroomId_fkey" FOREIGN KEY ("toClassroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClassMoveHold" ADD CONSTRAINT "ClassMoveHold_studentPaperId_fkey" FOREIGN KEY ("studentPaperId") REFERENCES "StudentPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;
