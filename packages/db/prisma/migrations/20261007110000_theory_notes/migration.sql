-- CreateEnum
CREATE TYPE "TheoryNoteLevel" AS ENUM ('CHAPTER', 'SUBTOPIC');

-- CreateTable
CREATE TABLE "TheoryNote" (
    "id" TEXT NOT NULL,
    "conceptKey" TEXT NOT NULL,
    "level" "TheoryNoteLevel" NOT NULL,
    "content" JSONB NOT NULL,
    "fileName" TEXT,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TheoryNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TheoryNote_conceptKey_key" ON "TheoryNote"("conceptKey");
