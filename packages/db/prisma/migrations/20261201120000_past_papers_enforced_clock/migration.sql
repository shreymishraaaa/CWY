-- A past board paper is sat against its clock (`timerModeForPaper` in
-- packages/config/src/contracts/paperClock.ts): at the end of its time the exam
-- submits it. Past papers published before that rule kept the advisory clock
-- they were created with; this brings them onto it. Data only — no column
-- changes, so an instance still running the previous code is unaffected.
UPDATE "Paper"
SET "timerMode" = 'ENFORCED'
WHERE "examYear" IS NOT NULL
  AND "timerMode" = 'ADVISORY';
