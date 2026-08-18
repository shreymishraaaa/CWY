-- A teacher's uploaded paper is set FOR a class.
--
-- Nullable, and not backfilled: rows created before this migration were uploaded
-- without an audience because there was nothing to name one with. Guessing a
-- classroom for them would be inventing the very fact the column exists to
-- record, so they stay null and read as "no class chosen".
ALTER TABLE "CustomPaper" ADD COLUMN "classroomId" TEXT;

CREATE INDEX "CustomPaper_classroomId_idx" ON "CustomPaper"("classroomId");

ALTER TABLE "CustomPaper" ADD CONSTRAINT "CustomPaper_classroomId_fkey"
  FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE SET NULL ON UPDATE CASCADE;
