-- Curriculum tree, academic years, and per-classroom teacher scope.
--
-- Three changes in one migration because they are one change: the curriculum
-- gains a Unit level and an academic year, every node gains the dotted keys that
-- make content mapping idempotent, and a teacher's subject scope moves from the
-- whole school onto the individual classroom.
--
-- Ordered expand → backfill → contract. Every column that ends up NOT NULL is
-- added nullable, filled from data already present, and only then tightened, so
-- the previous version of the application keeps running against the database
-- throughout the expand phase.
--
-- The one fact that cannot be derived from existing rows is WHICH UNIT a chapter
-- belongs to — 'Real Numbers' sits under 'Number Systems' because the CBSE
-- syllabus says so, and nothing in the old schema recorded it. That mapping is
-- carried literally in step 5b, generated from prisma/curriculum.ts, and it is
-- the reason this migration is hand-written rather than generated.

-- ═══════════════════════ 1. New tables ═══════════════════════

-- CreateTable
CREATE TABLE "ClassroomTeacherScope" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "classroomId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "unitId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassroomTeacherScope_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TenantGradeOffering" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "academicYearId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantGradeOffering_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TenantChapterOffering" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantChapterOffering_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AcademicYear" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "startsOn" TIMESTAMP(3),
    "endsOn" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AcademicYear_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Unit" (
    "id" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "conceptKey" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "visibility" "ContentVisibility" NOT NULL DEFAULT 'GLOBAL',
    "ownerTenantId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Unit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClassroomTeacherScope_tenantId_classroomId_idx" ON "ClassroomTeacherScope"("tenantId", "classroomId");

-- CreateIndex
CREATE INDEX "ClassroomTeacherScope_membershipId_idx" ON "ClassroomTeacherScope"("membershipId");

-- CreateIndex
CREATE INDEX "ClassroomTeacherScope_subjectId_idx" ON "ClassroomTeacherScope"("subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassroomTeacherScope_classroomId_membershipId_subjectId_un_key" ON "ClassroomTeacherScope"("classroomId", "membershipId", "subjectId", "unitId");

-- CreateIndex
CREATE INDEX "TenantGradeOffering_tenantId_academicYearId_idx" ON "TenantGradeOffering"("tenantId", "academicYearId");

-- CreateIndex
CREATE UNIQUE INDEX "TenantGradeOffering_tenantId_academicYearId_board_grade_key" ON "TenantGradeOffering"("tenantId", "academicYearId", "board", "grade");

-- CreateIndex
CREATE INDEX "TenantChapterOffering_tenantId_idx" ON "TenantChapterOffering"("tenantId");

-- CreateIndex
CREATE INDEX "TenantChapterOffering_topicId_idx" ON "TenantChapterOffering"("topicId");

-- CreateIndex
CREATE UNIQUE INDEX "TenantChapterOffering_tenantId_topicId_key" ON "TenantChapterOffering"("tenantId", "topicId");

-- CreateIndex
CREATE UNIQUE INDEX "AcademicYear_label_key" ON "AcademicYear"("label");

-- CreateIndex
CREATE UNIQUE INDEX "AcademicYear_slug_key" ON "AcademicYear"("slug");

-- CreateIndex
CREATE INDEX "Unit_subjectId_order_idx" ON "Unit"("subjectId", "order");

-- CreateIndex
CREATE INDEX "Unit_conceptKey_idx" ON "Unit"("conceptKey");

-- CreateIndex
CREATE UNIQUE INDEX "Unit_key_key" ON "Unit"("key");

-- CreateIndex
CREATE UNIQUE INDEX "Unit_subjectId_slug_key" ON "Unit"("subjectId", "slug");

-- ═══════════════ 2. Slug derivation, for the backfill only ═══════════════
--
-- Mirrors `curriculumSlug()` in @cwy/config. Created in pg_temp and gone when
-- this migration's session ends: a permanent copy would be a second definition
-- of the rule, free to drift from the TypeScript one, and a slug that disagrees
-- by a single character detaches content from its chapter silently.
CREATE FUNCTION pg_temp.cwy_curriculum_slug(raw text) RETURNS text AS $fn$
  SELECT left(
    trim(both '-' from
      regexp_replace(
        regexp_replace(lower(trim(raw)), '&', ' and ', 'g'),
        '[^a-z0-9]+', '-', 'g'
      )
    ), 80);
$fn$ LANGUAGE sql IMMUTABLE;

-- Grade enum → the '10' / '12' segment of a key.
CREATE FUNCTION pg_temp.cwy_grade_segment(g "Grade") RETURNS text AS $fn$
  SELECT CASE g WHEN 'TEN' THEN '10' WHEN 'TWELVE' THEN '12' END;
$fn$ LANGUAGE sql IMMUTABLE;

-- ═══════════════ 3. The first academic year ═══════════════
--
-- Everything that exists today was authored for the current year, so that is
-- what it backfills to.
INSERT INTO "AcademicYear" ("id", "label", "slug", "isActive", "createdAt", "updatedAt")
VALUES ('acy_2026_27', '2026-27', '2026-27', true, NOW(), NOW())
ON CONFLICT ("slug") DO NOTHING;

-- ═══════════════ 4. Expand: the new columns, nullable ═══════════════

-- AlterTable
ALTER TABLE "Paper" ADD COLUMN     "classroomId" TEXT;

-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "conceptKey" TEXT;

-- AlterTable
ALTER TABLE "SubTopic" ADD COLUMN     "conceptKey" TEXT,
ADD COLUMN     "key" TEXT,
ADD COLUMN     "order" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "ownerTenantId" TEXT,
ADD COLUMN     "slug" TEXT,
ADD COLUMN     "visibility" "ContentVisibility" NOT NULL DEFAULT 'GLOBAL';

-- AlterTable
ALTER TABLE "Subject" ADD COLUMN     "academicYearId" TEXT,
ADD COLUMN     "conceptKey" TEXT,
ADD COLUMN     "key" TEXT,
ADD COLUMN     "order" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "ownerTenantId" TEXT,
ADD COLUMN     "slug" TEXT,
ADD COLUMN     "visibility" "ContentVisibility" NOT NULL DEFAULT 'GLOBAL';

-- AlterTable
ALTER TABLE "Topic" ADD COLUMN     "conceptKey" TEXT,
ADD COLUMN     "key" TEXT,
ADD COLUMN     "ownerTenantId" TEXT,
ADD COLUMN     "slug" TEXT,
ADD COLUMN     "unitId" TEXT,
ADD COLUMN     "visibility" "ContentVisibility" NOT NULL DEFAULT 'GLOBAL';

-- AlterTable (the old free-text academicYear column survives until step 6)
ALTER TABLE "Classroom" ADD COLUMN     "academicYearId" TEXT,
ADD COLUMN     "code" TEXT;

-- ═══════════════════════ 5. Backfill ═══════════════════════

-- 5a. Subjects: bound to the year, slug from the name, keys from the path.
UPDATE "Subject" SET
  "academicYearId" = 'acy_2026_27',
  "slug"           = pg_temp.cwy_curriculum_slug("name"),
  "key"            = lower("board"::text) || '.2026-27.' || pg_temp.cwy_grade_segment("grade")
                     || '.' || pg_temp.cwy_curriculum_slug("name"),
  "conceptKey"     = lower("board"::text) || '.' || pg_temp.cwy_grade_segment("grade")
                     || '.' || pg_temp.cwy_curriculum_slug("name")
WHERE "key" IS NULL;

-- 5b. The chapter → unit mapping, generated from prisma/curriculum.ts.
CREATE TEMP TABLE cwy_unit_map (
  board         text,
  grade         text,
  subject_slug  text,
  chapter_slug  text,
  unit_name     text,
  unit_slug     text,
  unit_order    integer,
  chapter_order integer
);
INSERT INTO cwy_unit_map VALUES
  ('CBSE', 'TEN', 'mathematics', 'real-numbers', 'Number Systems', 'number-systems', 0, 0),
  ('CBSE', 'TEN', 'mathematics', 'polynomials', 'Algebra', 'algebra', 1, 1),
  ('CBSE', 'TEN', 'mathematics', 'pair-of-linear-equations-in-two-variables', 'Algebra', 'algebra', 1, 2),
  ('CBSE', 'TEN', 'mathematics', 'quadratic-equations', 'Algebra', 'algebra', 1, 3),
  ('CBSE', 'TEN', 'mathematics', 'arithmetic-progressions', 'Algebra', 'algebra', 1, 4),
  ('CBSE', 'TEN', 'mathematics', 'coordinate-geometry', 'Coordinate Geometry', 'coordinate-geometry', 2, 5),
  ('CBSE', 'TEN', 'mathematics', 'triangles', 'Geometry', 'geometry', 3, 6),
  ('CBSE', 'TEN', 'mathematics', 'circles', 'Geometry', 'geometry', 3, 7),
  ('CBSE', 'TEN', 'mathematics', 'introduction-to-trigonometry', 'Trigonometry', 'trigonometry', 4, 8),
  ('CBSE', 'TEN', 'mathematics', 'some-applications-of-trigonometry', 'Trigonometry', 'trigonometry', 4, 9),
  ('CBSE', 'TEN', 'mathematics', 'areas-related-to-circles', 'Mensuration', 'mensuration', 5, 10),
  ('CBSE', 'TEN', 'mathematics', 'surface-areas-and-volumes', 'Mensuration', 'mensuration', 5, 11),
  ('CBSE', 'TEN', 'mathematics', 'statistics', 'Statistics and Probability', 'statistics-and-probability', 6, 12),
  ('CBSE', 'TEN', 'mathematics', 'probability', 'Statistics and Probability', 'statistics-and-probability', 6, 13),
  ('CBSE', 'TWELVE', 'mathematics', 'relations-and-functions', 'Relations and Functions', 'relations-and-functions', 0, 0),
  ('CBSE', 'TWELVE', 'mathematics', 'inverse-trigonometric-functions', 'Relations and Functions', 'relations-and-functions', 0, 1),
  ('CBSE', 'TWELVE', 'mathematics', 'matrices', 'Algebra', 'algebra', 1, 2),
  ('CBSE', 'TWELVE', 'mathematics', 'determinants', 'Algebra', 'algebra', 1, 3),
  ('CBSE', 'TWELVE', 'mathematics', 'continuity-and-differentiability', 'Calculus', 'calculus', 2, 4),
  ('CBSE', 'TWELVE', 'mathematics', 'application-of-derivatives', 'Calculus', 'calculus', 2, 5),
  ('CBSE', 'TWELVE', 'mathematics', 'integrals', 'Calculus', 'calculus', 2, 6),
  ('CBSE', 'TWELVE', 'mathematics', 'application-of-integrals', 'Calculus', 'calculus', 2, 7),
  ('CBSE', 'TWELVE', 'mathematics', 'differential-equations', 'Calculus', 'calculus', 2, 8),
  ('CBSE', 'TWELVE', 'mathematics', 'vector-algebra', 'Vectors and Three-Dimensional Geometry', 'vectors-and-three-dimensional-geometry', 3, 9),
  ('CBSE', 'TWELVE', 'mathematics', 'three-dimensional-geometry', 'Vectors and Three-Dimensional Geometry', 'vectors-and-three-dimensional-geometry', 3, 10),
  ('CBSE', 'TWELVE', 'mathematics', 'linear-programming', 'Linear Programming', 'linear-programming', 4, 11),
  ('CBSE', 'TWELVE', 'mathematics', 'probability', 'Probability', 'probability', 5, 12),
  ('ICSE', 'TEN', 'mathematics', 'goods-and-services-tax-gst', 'Commercial Mathematics', 'commercial-mathematics', 0, 0),
  ('ICSE', 'TEN', 'mathematics', 'banking', 'Commercial Mathematics', 'commercial-mathematics', 0, 1),
  ('ICSE', 'TEN', 'mathematics', 'shares-and-dividends', 'Commercial Mathematics', 'commercial-mathematics', 0, 2),
  ('ICSE', 'TEN', 'mathematics', 'linear-inequations', 'Algebra', 'algebra', 1, 3),
  ('ICSE', 'TEN', 'mathematics', 'quadratic-equations-in-one-variable', 'Algebra', 'algebra', 1, 4),
  ('ICSE', 'TEN', 'mathematics', 'ratio-and-proportion', 'Algebra', 'algebra', 1, 5),
  ('ICSE', 'TEN', 'mathematics', 'factorisation-of-polynomials', 'Algebra', 'algebra', 1, 6),
  ('ICSE', 'TEN', 'mathematics', 'matrices', 'Algebra', 'algebra', 1, 7),
  ('ICSE', 'TEN', 'mathematics', 'arithmetic-progression', 'Algebra', 'algebra', 1, 8),
  ('ICSE', 'TEN', 'mathematics', 'geometric-progression', 'Algebra', 'algebra', 1, 9),
  ('ICSE', 'TEN', 'mathematics', 'coordinate-geometry', 'Algebra', 'algebra', 1, 10),
  ('ICSE', 'TEN', 'mathematics', 'reflection', 'Geometry', 'geometry', 2, 11),
  ('ICSE', 'TEN', 'mathematics', 'similarity', 'Geometry', 'geometry', 2, 12),
  ('ICSE', 'TEN', 'mathematics', 'loci', 'Geometry', 'geometry', 2, 13),
  ('ICSE', 'TEN', 'mathematics', 'circles', 'Geometry', 'geometry', 2, 14),
  ('ICSE', 'TEN', 'mathematics', 'constructions', 'Geometry', 'geometry', 2, 15),
  ('ICSE', 'TEN', 'mathematics', 'mensuration', 'Mensuration', 'mensuration', 3, 16),
  ('ICSE', 'TEN', 'mathematics', 'trigonometric-identities', 'Trigonometry', 'trigonometry', 4, 17),
  ('ICSE', 'TEN', 'mathematics', 'heights-and-distances', 'Trigonometry', 'trigonometry', 4, 18),
  ('ICSE', 'TEN', 'mathematics', 'statistics', 'Statistics', 'statistics', 5, 19),
  ('ICSE', 'TEN', 'mathematics', 'probability', 'Probability', 'probability', 6, 20),
  ('ICSE', 'TWELVE', 'mathematics', 'relations-and-functions', 'Relations and Functions', 'relations-and-functions', 0, 0),
  ('ICSE', 'TWELVE', 'mathematics', 'inverse-trigonometric-functions', 'Relations and Functions', 'relations-and-functions', 0, 1),
  ('ICSE', 'TWELVE', 'mathematics', 'matrices', 'Algebra', 'algebra', 1, 2),
  ('ICSE', 'TWELVE', 'mathematics', 'determinants', 'Algebra', 'algebra', 1, 3),
  ('ICSE', 'TWELVE', 'mathematics', 'continuity-and-differentiability', 'Calculus', 'calculus', 2, 4),
  ('ICSE', 'TWELVE', 'mathematics', 'applications-of-derivatives', 'Calculus', 'calculus', 2, 5),
  ('ICSE', 'TWELVE', 'mathematics', 'integrals', 'Calculus', 'calculus', 2, 6),
  ('ICSE', 'TWELVE', 'mathematics', 'differential-equations', 'Calculus', 'calculus', 2, 7),
  ('ICSE', 'TWELVE', 'mathematics', 'probability', 'Probability', 'probability', 3, 8),
  ('ICSE', 'TWELVE', 'mathematics', 'vectors', 'Vectors and Three-Dimensional Geometry', 'vectors-and-three-dimensional-geometry', 4, 9),
  ('ICSE', 'TWELVE', 'mathematics', 'three-dimensional-geometry', 'Vectors and Three-Dimensional Geometry', 'vectors-and-three-dimensional-geometry', 4, 10),
  ('ICSE', 'TWELVE', 'mathematics', 'applications-of-integrals', 'Applications of Integrals', 'applications-of-integrals', 5, 11),
  ('ICSE', 'TWELVE', 'mathematics', 'application-of-calculus-in-commerce-and-economics', 'Application of Calculus in Commerce and Economics', 'application-of-calculus-in-commerce-and-economics', 6, 12),
  ('ICSE', 'TWELVE', 'mathematics', 'linear-regression', 'Linear Regression', 'linear-regression', 7, 13),
  ('ICSE', 'TWELVE', 'mathematics', 'linear-programming', 'Linear Programming', 'linear-programming', 8, 14);

-- 5c. Create the units the mapping names. The id is derived from the unit's own
-- key so a re-run cannot mint a second copy.
INSERT INTO "Unit" ("id", "subjectId", "name", "slug", "key", "conceptKey", "order", "createdAt", "updatedAt")
SELECT
  'unt_' || md5(s."key" || '.' || m.unit_slug),
  s."id",
  m.unit_name,
  m.unit_slug,
  s."key" || '.' || m.unit_slug,
  s."conceptKey" || '.' || m.unit_slug,
  MIN(m.unit_order),
  NOW(),
  NOW()
FROM cwy_unit_map m
JOIN "Subject" s
  ON s."board"::text = m.board
 AND s."grade"::text = m.grade
 AND s."slug"        = m.subject_slug
GROUP BY s."id", s."key", s."conceptKey", m.unit_name, m.unit_slug
ON CONFLICT DO NOTHING;

-- 5d. Attach every existing chapter to its unit and give it its keys.
UPDATE "Topic" t SET
  "unitId"     = u."id",
  "slug"       = m.chapter_slug,
  "key"        = u."key" || '.' || m.chapter_slug,
  "conceptKey" = u."conceptKey" || '.' || m.chapter_slug,
  "order"      = m.chapter_order
FROM "Subject" s, cwy_unit_map m, "Unit" u
WHERE t."subjectId" = s."id"
  AND s."board"::text = m.board
  AND s."grade"::text = m.grade
  AND s."slug"        = m.subject_slug
  AND pg_temp.cwy_curriculum_slug(t."name") = m.chapter_slug
  AND u."subjectId" = s."id"
  AND u."slug"      = m.unit_slug;

-- A chapter the mapping does not name would reach the NOT NULL below with a
-- null unit. Failing here names the chapter; failing there names the column.
DO $chk$
DECLARE orphans text;
BEGIN
  SELECT string_agg("name", ', ') INTO orphans FROM "Topic" WHERE "unitId" IS NULL;
  IF orphans IS NOT NULL THEN
    RAISE EXCEPTION 'Chapters absent from prisma/curriculum.ts: %', orphans;
  END IF;
END $chk$;

-- 5e. Subtopics inherit their chapter's path.
UPDATE "SubTopic" st SET
  "slug"       = pg_temp.cwy_curriculum_slug(st."name"),
  "key"        = t."key" || '.' || pg_temp.cwy_curriculum_slug(st."name"),
  "conceptKey" = t."conceptKey" || '.' || pg_temp.cwy_curriculum_slug(st."name")
FROM "Topic" t
WHERE st."topicId" = t."id" AND st."key" IS NULL;

-- 5f. Tag every question with the concept its subtopic teaches. This is what
-- carries the bank across a syllabus roll-over without a link table.
UPDATE "Question" q SET "conceptKey" = st."conceptKey"
FROM "SubTopic" st
WHERE q."subtopicId" = st."id" AND q."conceptKey" IS NULL;

-- 5g. Classrooms: bind to the year and mint the roster-facing code.
UPDATE "Classroom" SET
  "academicYearId" = 'acy_2026_27',
  "code" = lower("board"::text) || '-grade-' || pg_temp.cwy_grade_segment("grade")
           || COALESCE('_' || pg_temp.cwy_curriculum_slug("section"), '')
WHERE "academicYearId" IS NULL;

-- ═══ 5h. Drop what these changes replace ═══
--
-- Before the contract step, not after: the Classroom uniqueness below covers
-- the free-text academicYear column, so dropping that column would take the
-- index with it and leave this statement with nothing to drop.

-- DropForeignKey
ALTER TABLE "TeacherAssignment" DROP CONSTRAINT "TeacherAssignment_membershipId_fkey";

-- DropForeignKey
ALTER TABLE "TeacherAssignment" DROP CONSTRAINT "TeacherAssignment_subjectId_fkey";

-- DropIndex
DROP INDEX "Classroom_tenantId_name_academicYear_key";

-- DropIndex
DROP INDEX "SubTopic_topicId_idx";

-- DropIndex
DROP INDEX "Subject_name_board_grade_key";

-- DropTable
DROP TABLE "TeacherAssignment";

-- ═══════════════════ 6. Contract: tighten ═══════════════════

ALTER TABLE "Subject"
  ALTER COLUMN "academicYearId" SET NOT NULL,
  ALTER COLUMN "slug" SET NOT NULL,
  ALTER COLUMN "key" SET NOT NULL,
  ALTER COLUMN "conceptKey" SET NOT NULL;

ALTER TABLE "Topic"
  ALTER COLUMN "unitId" SET NOT NULL,
  ALTER COLUMN "slug" SET NOT NULL,
  ALTER COLUMN "key" SET NOT NULL,
  ALTER COLUMN "conceptKey" SET NOT NULL;

ALTER TABLE "SubTopic"
  ALTER COLUMN "slug" SET NOT NULL,
  ALTER COLUMN "key" SET NOT NULL,
  ALTER COLUMN "conceptKey" SET NOT NULL;

ALTER TABLE "Question" ALTER COLUMN "conceptKey" SET NOT NULL;

ALTER TABLE "Classroom"
  ALTER COLUMN "academicYearId" SET NOT NULL,
  ALTER COLUMN "code" SET NOT NULL,
  DROP COLUMN "academicYear";

-- ═══════ 7. Indexes, keys and constraints ═══════

-- CreateIndex
CREATE INDEX "Classroom_tenantId_academicYearId_idx" ON "Classroom"("tenantId", "academicYearId");

-- CreateIndex
CREATE UNIQUE INDEX "Classroom_tenantId_academicYearId_code_key" ON "Classroom"("tenantId", "academicYearId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Classroom_tenantId_academicYearId_name_key" ON "Classroom"("tenantId", "academicYearId", "name");

-- CreateIndex
CREATE INDEX "Paper_classroomId_createdAt_idx" ON "Paper"("classroomId", "createdAt");

-- CreateIndex
CREATE INDEX "Question_conceptKey_idx" ON "Question"("conceptKey");

-- CreateIndex
CREATE INDEX "SubTopic_topicId_order_idx" ON "SubTopic"("topicId", "order");

-- CreateIndex
CREATE INDEX "SubTopic_conceptKey_idx" ON "SubTopic"("conceptKey");

-- CreateIndex
CREATE UNIQUE INDEX "SubTopic_key_key" ON "SubTopic"("key");

-- CreateIndex
CREATE UNIQUE INDEX "SubTopic_topicId_slug_key" ON "SubTopic"("topicId", "slug");

-- CreateIndex
CREATE INDEX "Subject_conceptKey_idx" ON "Subject"("conceptKey");

-- CreateIndex
CREATE INDEX "Subject_academicYearId_board_grade_idx" ON "Subject"("academicYearId", "board", "grade");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_key_key" ON "Subject"("key");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_academicYearId_board_grade_slug_key" ON "Subject"("academicYearId", "board", "grade", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_academicYearId_board_grade_name_key" ON "Subject"("academicYearId", "board", "grade", "name");

-- CreateIndex
CREATE INDEX "Topic_unitId_order_idx" ON "Topic"("unitId", "order");

-- CreateIndex
CREATE INDEX "Topic_conceptKey_idx" ON "Topic"("conceptKey");

-- CreateIndex
CREATE UNIQUE INDEX "Topic_key_key" ON "Topic"("key");

-- CreateIndex
CREATE UNIQUE INDEX "Topic_unitId_slug_key" ON "Topic"("unitId", "slug");

-- AddForeignKey
ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_academicYearId_fkey" FOREIGN KEY ("academicYearId") REFERENCES "AcademicYear"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomTeacherScope" ADD CONSTRAINT "ClassroomTeacherScope_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomTeacherScope" ADD CONSTRAINT "ClassroomTeacherScope_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomTeacherScope" ADD CONSTRAINT "ClassroomTeacherScope_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomTeacherScope" ADD CONSTRAINT "ClassroomTeacherScope_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomTeacherScope" ADD CONSTRAINT "ClassroomTeacherScope_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantGradeOffering" ADD CONSTRAINT "TenantGradeOffering_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantGradeOffering" ADD CONSTRAINT "TenantGradeOffering_academicYearId_fkey" FOREIGN KEY ("academicYearId") REFERENCES "AcademicYear"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantChapterOffering" ADD CONSTRAINT "TenantChapterOffering_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantChapterOffering" ADD CONSTRAINT "TenantChapterOffering_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subject" ADD CONSTRAINT "Subject_academicYearId_fkey" FOREIGN KEY ("academicYearId") REFERENCES "AcademicYear"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Unit" ADD CONSTRAINT "Unit_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Unit" ADD CONSTRAINT "Unit_ownerTenantId_fkey" FOREIGN KEY ("ownerTenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Topic" ADD CONSTRAINT "Topic_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subject" ADD CONSTRAINT "Subject_ownerTenantId_fkey" FOREIGN KEY ("ownerTenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Topic" ADD CONSTRAINT "Topic_ownerTenantId_fkey" FOREIGN KEY ("ownerTenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubTopic" ADD CONSTRAINT "SubTopic_ownerTenantId_fkey" FOREIGN KEY ("ownerTenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Exactly one year is current. A convention would be resolved arbitrarily the
-- day two rows claimed it, and "the active year" is read on every classroom
-- create.
CREATE UNIQUE INDEX "academic_year_single_active_idx"
  ON "AcademicYear" (("isActive")) WHERE "isActive";

-- The agreement `question_visibility_owner_chk` already enforces, applied to
-- every curriculum node. All four are GLOBAL today; the constraint is what stops
-- a future school-authored chapter from being global and owned at once, which
-- would make it invisible to queries written against either meaning.
ALTER TABLE "Subject"
  ADD CONSTRAINT "subject_visibility_owner_chk"
  CHECK (
    ("visibility" = 'GLOBAL' AND "ownerTenantId" IS NULL)
    OR ("visibility" = 'TENANT' AND "ownerTenantId" IS NOT NULL)
  );

ALTER TABLE "Unit"
  ADD CONSTRAINT "unit_visibility_owner_chk"
  CHECK (
    ("visibility" = 'GLOBAL' AND "ownerTenantId" IS NULL)
    OR ("visibility" = 'TENANT' AND "ownerTenantId" IS NOT NULL)
  );

ALTER TABLE "Topic"
  ADD CONSTRAINT "topic_visibility_owner_chk"
  CHECK (
    ("visibility" = 'GLOBAL' AND "ownerTenantId" IS NULL)
    OR ("visibility" = 'TENANT' AND "ownerTenantId" IS NOT NULL)
  );

ALTER TABLE "SubTopic"
  ADD CONSTRAINT "subtopic_visibility_owner_chk"
  CHECK (
    ("visibility" = 'GLOBAL' AND "ownerTenantId" IS NULL)
    OR ("visibility" = 'TENANT' AND "ownerTenantId" IS NOT NULL)
  );

DROP TABLE cwy_unit_map;
