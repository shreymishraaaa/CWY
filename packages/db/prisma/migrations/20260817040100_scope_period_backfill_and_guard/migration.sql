-- Hand-authored: neither of these is expressible in schema.prisma.

-- 1. Backfill. Every student who already answered the questionnaire gets the
--    period they are currently in, opened at the moment they onboarded. Without
--    this, existing students have board/grade but no history, and the first
--    scope change would have nothing to close.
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

-- 2. At most one open period per student. Prisma cannot express a partial
--    unique index, and without it a retried or concurrent scope change could
--    leave two periods open — which would make "which cohort is this student in
--    right now" ambiguous at exactly the moment it matters.
CREATE UNIQUE INDEX "student_scope_period_one_open_idx"
  ON "StudentScopePeriod" ("studentId")
  WHERE "endedAt" IS NULL;
