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

export async function seedYear(db: PrismaClient): Promise<SeedYear> {
  let year: SeedYear | null = null;
  for (const spec of ACADEMIC_YEARS) {
    const row = await ensureAcademicYear(db, spec.label, spec.isActive);
    if (spec.isActive) year = { id: row.id, slug: row.slug, label: row.label };
  }
  if (!year) throw new Error('No active academic year in ACADEMIC_YEARS.');
  return year;
}

export type SubjectListMode = 'lay-out' | 'fill-existing';

export interface SyncReport extends SyncedNodeCounts {
  offered: number;
  notHere: string[];
  unwritten: string[];
}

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
