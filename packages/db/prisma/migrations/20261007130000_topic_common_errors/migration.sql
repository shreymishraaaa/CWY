-- CreateTable
CREATE TABLE "TopicCommonErrors" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "conceptKey" TEXT NOT NULL,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "sampleSize" INTEGER NOT NULL DEFAULT 0,
    "studentCount" INTEGER NOT NULL DEFAULT 0,
    "model" TEXT,
    "refreshedAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TopicCommonErrors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TopicCommonErrors_tenantId_conceptKey_key" ON "TopicCommonErrors"("tenantId", "conceptKey");

-- AddForeignKey
ALTER TABLE "TopicCommonErrors" ADD CONSTRAINT "TopicCommonErrors_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
