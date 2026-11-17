-- The YouTube videos found for each question when its paper is uploaded.
--
-- Expand only: a new column with a constant default, which PostgreSQL adds
-- without rewriting the table. Code from before ignores it; a question it
-- never searched for keeps the live sub-topic search on "videoRef".
ALTER TABLE "Question" ADD COLUMN "videos" JSONB[] DEFAULT ARRAY[]::JSONB[];
