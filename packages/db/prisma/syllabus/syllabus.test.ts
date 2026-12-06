import { describe, expect, it } from 'vitest';
import { curriculumSlug } from '@cwy/config/contracts';
import { CURRICULUM, SUBJECT_SHELLS, type SeedSubject } from '../curriculum';
import { NOT_OFFERED, syllabusOf } from './index';

const cohorts = CURRICULUM.map((c) => ({
  cohort: `${c.board}:${c.grade}`,
  subjects: [...c.subjects, ...syllabusOf(c.board, c.grade)],
}));

const collisions = (names: readonly string[]) => {
  const slugs = names.map(curriculumSlug);
  return names.filter((_, i) => slugs.indexOf(slugs[i]!) !== i);
};

const everyName = (subject: SeedSubject) => [
  subject.name,
  ...subject.units.flatMap((unit) => [
    unit.name,
    ...unit.chapters.flatMap((chapter) => [chapter.name, ...chapter.subtopics]),
  ]),
];

describe.each(cohorts)('$cohort', ({ cohort, subjects }) => {
  it('writes each subject once, under names no other subject answers to', () => {
    const names = subjects.flatMap((subject) => [subject.name, ...(subject.alsoKnownAs ?? [])]);
    expect(collisions(names)).toEqual([]);
  });

  it('writes a syllabus for every shell subject the board teaches at this level', () => {
    const empty = SUBJECT_SHELLS.filter(
      (name) => !subjects.some((subject) => subject.name === name && subject.units.length > 0),
    );
    expect(empty).toEqual(NOT_OFFERED[cohort] ?? []);
  });

  it('gives every unit a topic and every topic its sub-topics', () => {
    for (const subject of subjects) {
      for (const unit of subject.units) {
        expect(unit.chapters.length, `${subject.name} › ${unit.name}`).toBeGreaterThan(0);
        for (const chapter of unit.chapters) {
          expect(chapter.subtopics.length, `${subject.name} › ${chapter.name}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('never gives two siblings the same slug', () => {
    for (const subject of subjects) {
      expect(collisions(subject.units.map((unit) => unit.name)), subject.name).toEqual([]);
      for (const unit of subject.units) {
        expect(
          collisions(unit.chapters.map((chapter) => chapter.name)),
          `${subject.name} › ${unit.name}`,
        ).toEqual([]);
        for (const chapter of unit.chapters) {
          expect(collisions(chapter.subtopics), `${subject.name} › ${chapter.name}`).toEqual([]);
        }
      }
    }
  });

  it('keeps every name trimmed, and short enough to slug whole', () => {
    for (const name of subjects.flatMap(everyName)) {
      expect(name, name).toBe(name.trim());
      expect(curriculumSlug(name).length, name).toBeGreaterThan(0);
      expect(curriculumSlug(name).length, name).toBeLessThan(80);
    }
  });
});
