-- Two things the Prisma schema language cannot express, carried over from the
-- pre-monorepo migration history.

-- 1. MVP requirement: explicit, named database-level CHECK constraints that
--    grade must be 10 or 12. The `Grade` enum type ALREADY rejects out-of-scope
--    values; these named constraints make the rule greppable and satisfy the PRD.
ALTER TABLE "Paper"
  ADD CONSTRAINT "paper_grade_mvp_chk"
  CHECK ("grade" IN ('TEN', 'TWELVE'));

ALTER TABLE "Question"
  ADD CONSTRAINT "question_grade_mvp_chk"
  CHECK ("grade" IN ('TEN', 'TWELVE'));

ALTER TABLE "Subject"
  ADD CONSTRAINT "subject_grade_mvp_chk"
  CHECK ("grade" IN ('TEN', 'TWELVE'));

-- 2. GIN index for array containment on Question.tags. The tag-driven drill
--    route filters with `tags has some`, and without GIN, Postgres scans the
--    entire Question table for every request.
CREATE INDEX IF NOT EXISTS "Question_tags_gin_idx" ON "Question" USING GIN ("tags");
