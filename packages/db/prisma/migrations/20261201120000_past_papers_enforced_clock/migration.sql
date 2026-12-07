UPDATE "Paper"
SET "timerMode" = 'ENFORCED'
WHERE "examYear" IS NOT NULL
  AND "timerMode" = 'ADVISORY';
