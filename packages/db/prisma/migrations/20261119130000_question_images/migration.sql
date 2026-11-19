-- The pictures that are part of a question: figures cropped from an uploaded
-- paper, and images a teacher adds in the editor.
--
-- Expand only: a new column with a constant default, which PostgreSQL adds
-- without rewriting the table. Code from before ignores it. IF NOT EXISTS
-- because a development database may hold it from the unfinished first cut.
ALTER TABLE "Question" ADD COLUMN IF NOT EXISTS "images" JSONB[] DEFAULT ARRAY[]::JSONB[];
