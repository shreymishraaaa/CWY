CREATE TABLE "TenantSubTopicExclusion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "subtopicId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantSubTopicExclusion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TenantSubTopicExclusion_tenantId_idx" ON "TenantSubTopicExclusion"("tenantId");

CREATE INDEX "TenantSubTopicExclusion_subtopicId_idx" ON "TenantSubTopicExclusion"("subtopicId");

CREATE UNIQUE INDEX "TenantSubTopicExclusion_tenantId_subtopicId_key" ON "TenantSubTopicExclusion"("tenantId", "subtopicId");

ALTER TABLE "TenantSubTopicExclusion" ADD CONSTRAINT "TenantSubTopicExclusion_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TenantSubTopicExclusion" ADD CONSTRAINT "TenantSubTopicExclusion_subtopicId_fkey" FOREIGN KEY ("subtopicId") REFERENCES "SubTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;
