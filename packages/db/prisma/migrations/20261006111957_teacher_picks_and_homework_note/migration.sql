-- CreateEnum
CREATE TYPE "ResourcePickKind" AS ENUM ('VIDEO', 'PRACTICE');

-- AlterTable
ALTER TABLE "Homework" ADD COLUMN     "heldBack" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "message" TEXT;

-- CreateTable
CREATE TABLE "TeacherResourcePick" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "subtopicId" TEXT NOT NULL,
    "kind" "ResourcePickKind" NOT NULL,
    "url" TEXT NOT NULL,
    "pickedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherResourcePick_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeacherResourcePick_tenantId_subtopicId_idx" ON "TeacherResourcePick"("tenantId", "subtopicId");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherResourcePick_tenantId_subtopicId_kind_url_key" ON "TeacherResourcePick"("tenantId", "subtopicId", "kind", "url");

-- AddForeignKey
ALTER TABLE "TeacherResourcePick" ADD CONSTRAINT "TeacherResourcePick_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherResourcePick" ADD CONSTRAINT "TeacherResourcePick_subtopicId_fkey" FOREIGN KEY ("subtopicId") REFERENCES "SubTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;
