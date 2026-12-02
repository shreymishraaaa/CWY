/**
 * Curriculum persistence — the one implementation of "write this tree".
 *
 * Lives in `@cwy/db` rather than `@cwy/core` for a dependency reason, not a
 * taste one: the seed script sits inside this package, and `core` depends on
 * `db`, so anything the seed and the API must share has to live at or below
 * this level. Splitting it would put the same upsert in two places, and two
 * copies of a key-derivation rule is precisely the failure that makes content
 * silently not appear.
 *
 * Everything here is IDEMPOTENT on the node key. Re-running the seed, replaying
 * an import, or an admin repeating an authoring step converges on the same rows
 * — no duplicate chapters, and no orphaned questions, because a question is
 * bound to a chapter by `conceptKey` rather than by a row id that a re-run
 * would change.
 */
import type { PrismaClient, Prisma } from '@prisma/client';
import type { Board, Grade } from '@cwy/config';
import {
  academicYearSlug,
  conceptKey,
  curriculumKey,
  curriculumSlug,
  isValidCurriculumSlug,
} from '@cwy/config';

/** The shape a caller describes a tree in — seed data, or an authoring request. */
/**
 * A subtopic is usually just a name; the object form exists for the rare case
 * where an author needs to pin a slug that the name would not produce.
 */
export type CurriculumSubTopicInput = string | { name: string; slug?: string };

export interface CurriculumChapterInput {
  name: string;
  slug?: string;
  subtopics: CurriculumSubTopicInput[];
}
export interface CurriculumUnitInput {
  name: string;
  slug?: string;
  chapters: CurriculumChapterInput[];
}
export interface CurriculumSubjectInput {
  name: string;
  slug?: string;
  languageCode?: string;
  units: CurriculumUnitInput[];
}
export interface CurriculumInput {
  board: Board;
  grade: Grade;
  subjects: CurriculumSubjectInput[];
}

/** Slug the caller gave, or one derived from the display name. */
function slugOf(name: string, explicit?: string): string {
  const slug = explicit ? explicit.trim().toLowerCase() : curriculumSlug(name);
  if (!isValidCurriculumSlug(slug)) {
    throw new Error(`"${name}" does not yield a usable curriculum slug (got "${slug}").`);
  }
  return slug;
}

type Db = PrismaClient | Prisma.TransactionClient;

/** A node's identity, as every caller needs it: the row, and what it teaches. */
export interface CurriculumNode {
  id: string;
  key: string;
  conceptKey: string;
}

// ── Node primitives ─────────────────────────────────────────────────────────
//
// One upsert per level, each deriving its own keys from its parent's. Callers
// that need a whole tree compose them through `syncCurriculum`; callers that
// need one path — a teacher's uploaded paper materializing a chapter — compose
// them through `ensureUploadChapter`. Neither builds a key itself.

export async function upsertSubject(
  db: Db,
  academicYear: { id: string; slug: string },
  input: { board: Board; grade: Grade; name: string; slug?: string; languageCode?: string },
  options: { order?: number } = {},
): Promise<CurriculumNode> {
  const slug = slugOf(input.name, input.slug);
  const path = {
    board: input.board,
    grade: input.grade,
    yearSlug: academicYear.slug,
    subject: slug,
  };
  return db.subject.upsert({
    where: { key: curriculumKey(path) },
    create: {
      academicYearId: academicYear.id,
      name: input.name,
      slug,
      key: curriculumKey(path),
      conceptKey: conceptKey(path),
      languageCode: input.languageCode ?? 'en',
      board: input.board,
      grade: input.grade,
      order: options.order ?? 0,
    },
    update:
      options.order === undefined
        ? { name: input.name }
        : { name: input.name, order: options.order },
    select: { id: true, key: true, conceptKey: true },
  });
}

export async function upsertUnit(
  db: Db,
  subject: CurriculumNode,
  name: string,
  options: { slug?: string; order?: number } = {},
): Promise<CurriculumNode> {
  const slug = slugOf(name, options.slug);
  const key = `${subject.key}.${slug}`;
  const row = await db.unit.upsert({
    where: { key },
    create: {
      subjectId: subject.id,
      name,
      slug,
      key,
      conceptKey: `${subject.conceptKey}.${slug}`,
      order: options.order ?? 0,
    },
    update: options.order === undefined ? { name } : { name, order: options.order },
    select: { id: true, key: true, conceptKey: true },
  });
  return row;
}

export async function upsertChapter(
  db: Db,
  unit: CurriculumNode & { subjectId: string },
  name: string,
  options: { slug?: string; order?: number } = {},
): Promise<CurriculumNode> {
  const slug = slugOf(name, options.slug);
  const key = `${unit.key}.${slug}`;
  return db.topic.upsert({
    where: { key },
    create: {
      unitId: unit.id,
      subjectId: unit.subjectId,
      name,
      slug,
      key,
      conceptKey: `${unit.conceptKey}.${slug}`,
      order: options.order ?? 0,
    },
    // `unitId` is updatable: moving a chapter between units is a real syllabus
    // revision, and it does not change the chapter's own key.
    update:
      options.order === undefined
        ? { name, unitId: unit.id }
        : { name, order: options.order, unitId: unit.id },
    select: { id: true, key: true, conceptKey: true },
  });
}

export async function upsertSubTopic(
  db: Db,
  chapter: CurriculumNode,
  name: string,
  options: { slug?: string; order?: number } = {},
): Promise<CurriculumNode> {
  const slug = slugOf(name, options.slug);
  const key = `${chapter.key}.${slug}`;
  return db.subTopic.upsert({
    where: { key },
    create: {
      topicId: chapter.id,
      name,
      slug,
      key,
      conceptKey: `${chapter.conceptKey}.${slug}`,
      order: options.order ?? 0,
    },
    update:
      options.order === undefined
        ? { name, topicId: chapter.id }
        : { name, order: options.order, topicId: chapter.id },
    select: { id: true, key: true, conceptKey: true },
  });
}

/**
 * The chapter a teacher's uploaded paper hangs off.
 *
 * An upload is not syllabus — it is one teacher's paper, which may cut across
 * chapters or across none — so it lands in a per-subject 'Uploaded papers' unit
 * rather than being wedged into the printed syllabus. It still gets real keys,
 * because the questions inside it are tagged by conceptKey like everything else
 * and must survive the year roll-over the same way.
 *
 * Idempotent on the paper title: re-publishing finds the same chapter.
 */
// Exported so the concept picker can leave these out: a paper's own sub-topics
// are not syllabus, and tagging a new question with one would file it under
// somebody's old test.
export const UPLOAD_UNIT_NAME = 'Uploaded papers';

export async function ensureUploadChapter(
  db: Db,
  subjectId: string,
  chapterName: string,
  subtopicNames: string[],
): Promise<{ chapter: CurriculumNode; subtopics: Map<string, CurriculumNode> }> {
  const subject = await db.subject.findUniqueOrThrow({
    where: { id: subjectId },
    select: { id: true, key: true, conceptKey: true },
  });
  const unit = await upsertUnit(db, subject, UPLOAD_UNIT_NAME);
  const chapter = await upsertChapter(db, { ...unit, subjectId: subject.id }, chapterName);

  const subtopics = new Map<string, CurriculumNode>();
  for (const [order, name] of subtopicNames.entries()) {
    subtopics.set(name, await upsertSubTopic(db, chapter, name, { order }));
  }
  return { chapter, subtopics };
}

export interface SyncedNodeCounts {
  subjects: number;
  units: number;
  chapters: number;
  subtopics: number;
}

/**
 * Create the academic year if absent and return it. `label` is what a school
 * writes; the slug is the key segment, so '2026-27' and '2026 - 27' converge.
 */
export async function ensureAcademicYear(
  db: PrismaClient | Prisma.TransactionClient,
  label: string,
  isActive = false,
): Promise<{ id: string; label: string; slug: string; isActive: boolean }> {
  const slug = academicYearSlug(label);
  return db.academicYear.upsert({
    where: { slug },
    create: { label: label.trim(), slug, isActive },
    // `isActive` is deliberately NOT updated here. Which year is current is a
    // decision made by the activation endpoint, which also has to clear the
    // previous one; a seed re-run must not quietly move it.
    update: { label: label.trim() },
    select: { id: true, label: true, slug: true, isActive: true },
  });
}

/**
 * The year everything new is created into.
 *
 * A partial unique index guarantees at most one row is active, so this cannot
 * quietly pick between two. It throws rather than returning null: a workspace
 * with no active year cannot create a classroom or enrol anyone, and a null
 * threaded through those call sites would surface as a foreign-key error far
 * from the cause.
 */
export async function getActiveAcademicYear(
  db: Db,
): Promise<{ id: string; label: string; slug: string }> {
  const year = await db.academicYear.findFirst({
    where: { isActive: true },
    select: { id: true, label: true, slug: true },
  });
  if (!year) throw new Error('No active academic year. Run the seed, or activate one.');
  return year;
}

/**
 * Which academic year a workspace is IN — the one question every tenant-scoped
 * "this year" read asks, answered here and nowhere else.
 *
 * A SCHOOL's year is `Tenant.currentAcademicYearId`, set when the school is
 * created; the global active year is only the fallback for a row that
 * predates the column. Neither console can change a year: opening the next
 * one, making it current and moving a school onto it were taken out, so a
 * school stays on the year it was created in. A school that moved before then
 * keeps the year it moved to, and its earlier classes stay archived and
 * read-only.
 *
 * Every other workspace (CWY's own first-party one) follows the global active
 * year.
 *
 * Returns the year id, or null for "the global active year". Pure, so the
 * synchronous where-fragments in ./offerings and the async lookup below read
 * the rule from one place.
 */
export function ownYearIdOf(tenant: {
  type: string;
  currentAcademicYearId?: string | null;
}): string | null {
  return tenant.type === 'SCHOOL' ? (tenant.currentAcademicYearId ?? null) : null;
}

/** The academic year a workspace is in. See `ownYearIdOf`. */
export async function academicYearOfTenant(
  db: Db,
  tenantId: string,
): Promise<{ id: string; label: string; slug: string }> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: {
      type: true,
      currentAcademicYearId: true,
      currentAcademicYear: { select: { id: true, label: true, slug: true } },
    },
  });
  if (tenant && ownYearIdOf(tenant) && tenant.currentAcademicYear) {
    return tenant.currentAcademicYear;
  }
  return getActiveAcademicYear(db);
}

/**
 * Write one board·grade subtree for one academic year, upserting every node on
 * its key.
 *
 * Additive: a node that has been removed from the input is left in place rather
 * than deleted, because student history, task cards and papers hang off it.
 * Retiring a chapter is an explicit archival action, not a side effect of
 * editing a syllabus file.
 *
 * `keepSubjectOrder` leaves each subject where it is in its list — for filling
 * subjects an operator has already arranged, rather than laying a list out.
 */
export async function syncCurriculum(
  db: Db,
  academicYear: { id: string; slug: string },
  input: CurriculumInput,
  options: { keepSubjectOrder?: boolean } = {},
): Promise<SyncedNodeCounts> {
  const counts: SyncedNodeCounts = { subjects: 0, units: 0, chapters: 0, subtopics: 0 };
  const { board, grade } = input;

  for (const [subjectOrder, subjectInput] of input.subjects.entries()) {
    const subject = await upsertSubject(
      db,
      academicYear,
      { board, grade, ...subjectInput },
      { order: options.keepSubjectOrder ? undefined : subjectOrder },
    );
    counts.subjects += 1;

    // A chapter's `order` is its sequence within the SUBJECT, not within its
    // unit: Scaffold Mode's "everything you were taught before this" walks the
    // subject in teaching order and would otherwise restart at each unit.
    let chapterOrder = 0;

    for (const [unitOrder, unitInput] of subjectInput.units.entries()) {
      const unit = await upsertUnit(db, subject, unitInput.name, {
        slug: unitInput.slug,
        order: unitOrder,
      });
      counts.units += 1;

      for (const chapterInput of unitInput.chapters) {
        const chapter = await upsertChapter(
          db,
          { ...unit, subjectId: subject.id },
          chapterInput.name,
          { slug: chapterInput.slug, order: chapterOrder },
        );
        counts.chapters += 1;
        chapterOrder += 1;

        for (const [subtopicOrder, raw] of chapterInput.subtopics.entries()) {
          const subtopicInput = typeof raw === 'string' ? { name: raw } : raw;
          await upsertSubTopic(db, chapter, subtopicInput.name, {
            slug: subtopicInput.slug,
            order: subtopicOrder,
          });
          counts.subtopics += 1;
        }
      }
    }
  }

  return counts;
}
