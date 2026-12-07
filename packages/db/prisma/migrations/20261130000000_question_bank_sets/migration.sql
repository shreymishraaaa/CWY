ALTER TABLE "CustomPaper" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'PAPER';

ALTER TABLE "CustomPaper" ADD CONSTRAINT "custom_paper_kind_chk"
  CHECK ("kind" IN ('PAPER', 'BANK') AND ("kind" = 'PAPER' OR "isGlobal"));
