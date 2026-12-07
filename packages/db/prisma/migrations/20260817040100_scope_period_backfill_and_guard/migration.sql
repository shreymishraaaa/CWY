INSERT INTO "StudentScopePeriod" ("id", "studentId", "board", "grade", "reason", "startedAt", "createdAt")
SELECT
  gen_random_uuid()::text,
  u."id",
  u."board",
  u."grade",
  'ONBOARDING',
  COALESCE(u."onboardedAt", u."createdAt"),
  NOW()
FROM "User" u
WHERE u."board" IS NOT NULL
  AND u."grade" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "StudentScopePeriod" p WHERE p."studentId" = u."id");

CREATE UNIQUE INDEX "student_scope_period_one_open_idx"
  ON "StudentScopePeriod" ("studentId")
  WHERE "endedAt" IS NULL;
