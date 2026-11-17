-- The column's default goes back to the original flow. The previous migration
-- moved it to SIMILAR_QUESTIONS, which turned the new journey on for sittings
-- that instances still running the OLD code create during a rolling deploy —
-- and old code opens no rungs, so those sittings could stall at try 2. New
-- code now sets SIMILAR_QUESTIONS itself when it starts a sitting
-- (`NEW_SITTING_JOURNEY`). Both migrations ship together; a sitting created in
-- the instant between them is still served, because the exam opens a missing
-- try on demand.

-- AlterTable
ALTER TABLE "StudentPaper" ALTER COLUMN "journey" SET DEFAULT 'SAME_QUESTION';
