import type { PrismaClient, Prisma } from '@prisma/client';
import type { Board, Grade } from '@cwy/config';
import {
  academicYearSlug,
  conceptKey,
  curriculumKey,
  curriculumSlug,
  isValidCurriculumSlug,
} from '@cwy/config';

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

function slugOf(name: string, explicit?: string): string {
  const slug = explicit ? explicit.trim().toLowerCase() : curriculumSlug(name);
  if (!isValidCurriculumSlug(slug)) {
    throw new Error(`"${name}" does not yield a usable curriculum slug (got "${slug}").`);
  }
  return slug;
}

type Db = PrismaClient | Prisma.TransactionClient;

export interface CurriculumNode {
  id: string;
  key: string;
  conceptKey: string;
}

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

export async function ensureAcademicYear(
  db: PrismaClient | Prisma.TransactionClient,
  label: string,
  isActive = false,
): Promise<{ id: string; label: string; slug: string; isActive: boolean }> {
  const slug = academicYearSlug(label);
  return db.academicYear.upsert({
    where: { slug },
    create: { label: label.trim(), slug, isActive },
    update: { label: label.trim() },
    select: { id: true, label: true, slug: true, isActive: true },
  });
}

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

export function ownYearIdOf(tenant: {
  type: string;
  currentAcademicYearId?: string | null;
}): string | null {
  return tenant.type === 'SCHOOL' ? (tenant.currentAcademicYearId ?? null) : null;
}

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
