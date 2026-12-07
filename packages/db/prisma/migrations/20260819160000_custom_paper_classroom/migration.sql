ALTER TABLE "CustomPaper" ADD COLUMN "classroomId" TEXT;

CREATE INDEX "CustomPaper_classroomId_idx" ON "CustomPaper"("classroomId");

ALTER TABLE "CustomPaper" ADD CONSTRAINT "CustomPaper_classroomId_fkey"
  FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE SET NULL ON UPDATE CASCADE;
