-- A platform question-bank set is staged as a CustomPaper whose publish makes
-- questions only, no Paper. Expand-only: every existing draft — and any old
-- instance still writing drafts mid-deploy — is a PAPER by default.

-- AlterTable
ALTER TABLE "CustomPaper" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'PAPER';

-- Only CWY's own (isGlobal) drafts can be bank sets: a school has no shared
-- bank to publish into, so a BANK row there is a bug, refused here.
ALTER TABLE "CustomPaper" ADD CONSTRAINT "custom_paper_kind_chk"
  CHECK ("kind" IN ('PAPER', 'BANK') AND ("kind" = 'PAPER' OR "isGlobal"));
