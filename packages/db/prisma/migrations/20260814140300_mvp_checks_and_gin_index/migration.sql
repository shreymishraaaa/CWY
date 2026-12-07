ALTER TABLE "Paper"
  ADD CONSTRAINT "paper_grade_mvp_chk"
  CHECK ("grade" IN ('TEN', 'TWELVE'));

ALTER TABLE "Question"
  ADD CONSTRAINT "question_grade_mvp_chk"
  CHECK ("grade" IN ('TEN', 'TWELVE'));

ALTER TABLE "Subject"
  ADD CONSTRAINT "subject_grade_mvp_chk"
  CHECK ("grade" IN ('TEN', 'TWELVE'));

CREATE INDEX IF NOT EXISTS "Question_tags_gin_idx" ON "Question" USING GIN ("tags");
