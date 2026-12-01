-- A scanned answer can run over several pages. Expand only: the new column
-- defaults to empty, and `s3Key` keeps holding the first page, so an instance
-- still on the previous code reads and writes scans as it did.

-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "scanKeys" TEXT[] DEFAULT ARRAY[]::TEXT[];
