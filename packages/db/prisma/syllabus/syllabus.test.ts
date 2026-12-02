/**
 * The syllabus the seed writes, checked before it reaches a database.
 *
 * Every node is upserted on a key built from its slug path, so two siblings
 * whose names slug alike are ONE row: a topic silently merged into its
 * neighbour, and every question tagged to either filed under one. That is
 * asserted here rather than found on staging.
 */
import { describe, expect, it } from 'vitest';
import { curriculumSlug } from '@cwy/config/contracts';
import { CURRICULUM, SUBJECT_SHELLS, type SeedSubject } from '../curriculum';
import { NOT_OFFERED, syllabusOf } from './index';

const cohorts = CURRICULUM.map((c) => ({
  cohort: `${c.board}:${c.grade}`,
  subjects: [...c.subjects, ...syllabusOf(c.board, c.grade)],
}));

/** Names among `names` whose slug an earlier one already has. */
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
  // A subject's other names are matched against an installation's rows too, so
  // one shared with another subject would write two syllabi into one row.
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
      // The slug is cut at 80; a longer one would make two long names alike.
      expect(curriculumSlug(name).length, name).toBeLessThan(80);
    }
  });
});
