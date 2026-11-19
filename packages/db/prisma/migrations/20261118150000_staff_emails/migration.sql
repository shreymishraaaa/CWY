-- CreateEnum
CREATE TYPE "StaffEmailKind" AS ENUM ('REVIEW_WAITING', 'CLASS_WEEKLY', 'SCHOOL_WEEKLY', 'MAIL_FAILURE', 'SCHOOL_CREATED');

-- CreateTable
CREATE TABLE "StaffEmail" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "userId" TEXT NOT NULL,
    "kind" "StaffEmailKind" NOT NULL,
    "subject" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "StaffEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StaffEmail_dedupeKey_key" ON "StaffEmail"("dedupeKey");

-- CreateIndex
CREATE INDEX "StaffEmail_tenantId_kind_createdAt_idx" ON "StaffEmail"("tenantId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "StaffEmail_userId_createdAt_idx" ON "StaffEmail"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "StaffEmail" ADD CONSTRAINT "StaffEmail_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffEmail" ADD CONSTRAINT "StaffEmail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

