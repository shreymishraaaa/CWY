/**
 * Writing the curriculum tree — the part of the seed that only ever adds.
 *
 * Shared by the full seed (seed.ts) and the syllabus-only one
 * (seed-syllabus.ts). The second exists for an installation people already
 * use: the full seed also re-creates the bundled Mathematics questions, and
 * deleting one cascades to every student's result and review card on it. This
 * writes subjects, units, topics and sub-topics, and offers new topics to the
 * schools that follow them — nothing else, and nothing is deleted.
 */
import type { PrismaClient } from '@prisma/client';
import { curriculumSlug } from '@cwy/config';
import {
  ensureAcademicYear,
  syncCurriculum,
  type CurriculumSubjectInput,
  type SyncedNodeCounts,
} from '../../src/curriculum';
import { offerChapterToFollowers } from '../../src/offerings';
import { ACADEMIC_YEARS, CURRICULUM, SUBJECT_SHELLS } from '../curriculum';
import { syllabusOf } from './index';

export interface SeedYear {
  id: string;
  slug: string;
  label: string;
}

/**
 * The academic year the seed writes into: every year in ACADEMIC_YEARS made
 * sure of, and the one marked active there returned. Its slug is a segment of
 * every key below it, so it exists before anything else is written. Which year
 * is CURRENT in the database is never moved by this (`ensureAcademicYear`).
 */
export async function seedYear(db: PrismaClient): Promise<SeedYear> {
  let year: SeedYear | null = null;
  for (const spec of ACADEMIC_YEARS) {
    const row = await ensureAcademicYear(db, spec.label, spec.isActive);
    if (spec.isActive) year = { id: row.id, slug: row.slug, label: row.label };
  }
  if (!year) throw new Error('No active academic year in ACADEMIC_YEARS.');
  return year;
}

/**
 * What a run may do to a board·grade's LIST of subjects, as opposed to what is
 * inside one.
 *
 *   - `lay-out` — the full seed, building an installation: every shell
 *     (`SUBJECT_SHELLS`) is created, then every other subject written for the
 *     board·grade, in that order.
 *   - `fill-existing` — the syllabus-only seed, on an installation in use: only
 *     subjects that already exist are written into, matched on their slug or an
 *     `alsoKnownAs` name, and each keeps the name and place an operator gave it.
 *     A subject an operator removed stays removed; one they added is filled if a
 *     syllabus is written for it. Staging had both, and laying the list out
 *     again would have re-created four removed subjects and re-ordered the rest.
 */
export type SubjectListMode = 'lay-out' | 'fill-existing';

export interface SyncReport extends SyncedNodeCounts {
  /** New topics offered to schools (`offerChapterToFollowers`). */
  offered: number;
  /** Written subjects this installation has no row for — `fill-existing` only. */
  notHere: string[];
  /** Subjects it has that no syllabus is written for — `fill-existing` only. */
  unwritten: string[];
}

/**
 * Every board·grade's subjects, each with the syllabus written for it —
 * Mathematics in curriculum.ts, the rest in this folder — or as an empty shell
 * where none is (`lay-out` only). Shells go through the same `syncCurriculum` as
 * a written syllabus, so their key and conceptKey are derived by the one rule.
 *
 * A topic this run CREATES reaches every school that runs its board·grade, by
 * `offerChapterToFollowers` — the curriculum console's moment for one new
 * topic, here for many. Without it, a subject whose syllabus arrives by seed
 * would reach no school onboarded before it: invisible to its students, and
 * read by the classroom editor as a subject the school had unticked. Only
 * CREATED topics: offering every topic on every run would re-tick the ones a
 * school chose to skip.
 */
export async function syncEverySubject(
  db: PrismaClient,
  year: SeedYear,
  mode: SubjectListMode,
): Promise<SyncReport> {
  const total: SyncReport = {
    subjects: 0,
    units: 0,
    chapters: 0,
    subtopics: 0,
    offered: 0,
    notHere: [],
    unwritten: [],
  };
  const shells: readonly string[] = SUBJECT_SHELLS;

  for (const c of CURRICULUM) {
    const label = `${c.board} ${c.grade}`;
    const written = [...c.subjects, ...syllabusOf(c.board, c.grade)];
    const cohort = { academicYearId: year.id, board: c.board, grade: c.grade };

    let subjects: CurriculumSubjectInput[];
    if (mode === 'lay-out') {
      subjects = [
        ...SUBJECT_SHELLS.map(
          (name) => written.find((subject) => subject.name === name) ?? { name, units: [] },
        ),
        ...written.filter((subject) => !shells.includes(subject.name)),
      ];
    } else {
      // CWY's own subjects only; a school's own is never the seed's to fill.
      const existing = await db.subject.findMany({
        where: { ...cohort, ownerTenantId: null },
        select: { name: true, slug: true },
      });
      subjects = [];
      for (const subject of written) {
        const slugs = [subject.name, ...(subject.alsoKnownAs ?? [])].map(curriculumSlug);
        const row = existing.find((each) => slugs.includes(each.slug));
        if (!row) {
          total.notHere.push(`${label} ${subject.name}`);
          continue;
        }
        // The row's own name and slug, so its key is the one upserted and the
        // name an operator gave it stands.
        subjects.push({ name: row.name, slug: row.slug, units: subject.units });
      }
      const filled = new Set(subjects.map((subject) => subject.slug));
      total.unwritten.push(
        ...existing.filter((row) => !filled.has(row.slug)).map((row) => `${label} ${row.name}`),
      );
    }

    const before = await db.topic.findMany({ where: { subject: cohort }, select: { id: true } });
    const counts = await syncCurriculum(
      db,
      year,
      { board: c.board, grade: c.grade, subjects },
      { keepSubjectOrder: mode === 'fill-existing' },
    );
    const created = await db.topic.findMany({
      where: { subject: cohort, id: { notIn: before.map((topic) => topic.id) } },
      orderBy: { order: 'asc' },
      select: { id: true },
    });
    for (const topic of created) {
      total.offered += await offerChapterToFollowers(db, topic.id);
    }

    total.subjects += counts.subjects;
    total.units += counts.units;
    total.chapters += counts.chapters;
    total.subtopics += counts.subtopics;
  }
  return total;
}
