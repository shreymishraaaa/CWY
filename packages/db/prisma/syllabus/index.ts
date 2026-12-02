/**
 * Every subject's syllabus but Mathematics (../curriculum.ts), per board·grade.
 *
 * Each board's file is written from that board's official syllabus for the
 * session; this file only assembles them. Where a school timetables a subject
 * the board examines another way, the subject is BUILT from the board's own,
 * never written twice — a second copy of a chapter list is the one that drifts:
 *
 *   - CBSE Class 10 examines one Science (086). Its Physics, Chemistry and
 *     Biology are that Science's units, so a school splitting Science between
 *     three teachers gives each theirs.
 *   - Where the board examines Physics, Chemistry and Biology separately (CBSE
 *     12, ICSE 10, ISC 12), Science is the three side by side, one unit each.
 */
import type { Board, Grade } from '@cwy/config/contracts';
import type { SeedSubject } from '../curriculum';
import { CBSE_TEN } from './cbse-ten';
import { CBSE_TEN_HINDI } from './cbse-ten-hindi';
import { CBSE_TEN_MORE } from './cbse-ten-more';
import { CBSE_TWELVE } from './cbse-twelve';
import { CBSE_TWELVE_COMMERCE } from './cbse-twelve-commerce';
import { CBSE_TWELVE_ELECTIVES } from './cbse-twelve-electives';
import { CBSE_TWELVE_HUMANITIES } from './cbse-twelve-humanities';
import { ICSE_TEN } from './icse-ten';
import { ICSE_TWELVE } from './isc-twelve';

function subjectNamed(subjects: readonly SeedSubject[], name: string): SeedSubject {
  const subject = subjects.find((row) => row.name === name);
  if (!subject) throw new Error(`No ${name} in this syllabus.`);
  return subject;
}

/** Some of a subject's units, as a subject of its own. Throws on a unit it lacks. */
function unitsOf(source: SeedSubject, name: string, unitNames: readonly string[]): SeedSubject {
  return {
    name,
    units: unitNames.map((unitName) => {
      const unit = source.units.find((row) => row.name === unitName);
      if (!unit) throw new Error(`${source.name} has no unit ${unitName}.`);
      return unit;
    }),
  };
}

/** Science as the board's separate sciences side by side: one unit each. */
function scienceOf(subjects: readonly SeedSubject[]): SeedSubject {
  return {
    name: 'Science',
    units: ['Physics', 'Chemistry', 'Biology'].map((name) => ({
      name,
      chapters: subjectNamed(subjects, name).units.flatMap((unit) => unit.chapters),
    })),
  };
}

const CBSE_TEN_SCIENCE = subjectNamed(CBSE_TEN, 'Science');

/**
 * Names a subject was created under in the console before its syllabus was
 * written, so the syllabus-only seed fills that row (`alsoKnownAs`). Staging's
 * Class 10 English was made as "English - Language & Litrature"; its slug is
 * permanent, so the seed answers to it rather than making a second English.
 */
const ALSO_KNOWN_AS: Record<string, readonly string[]> = {
  'English Language and Literature': ['English - Language & Litrature'],
};
const withOtherNames = (subjects: readonly SeedSubject[]) =>
  subjects.map((subject) =>
    ALSO_KNOWN_AS[subject.name]
      ? { ...subject, alsoKnownAs: ALSO_KNOWN_AS[subject.name] }
      : subject,
  );

const SYLLABUS: Record<string, readonly SeedSubject[]> = {
  'CBSE:TEN': [
    unitsOf(CBSE_TEN_SCIENCE, 'Physics', ['Natural Phenomena', 'Effects of Current']),
    unitsOf(CBSE_TEN_SCIENCE, 'Chemistry', ['Chemical Substances - Nature and Behaviour']),
    unitsOf(CBSE_TEN_SCIENCE, 'Biology', ['World of Living', 'Natural Resources']),
    ...CBSE_TEN,
    ...withOtherNames(CBSE_TEN_MORE),
    ...CBSE_TEN_HINDI,
  ],
  'CBSE:TWELVE': [
    ...CBSE_TWELVE,
    scienceOf(CBSE_TWELVE),
    ...CBSE_TWELVE_HUMANITIES,
    ...CBSE_TWELVE_ELECTIVES,
    ...CBSE_TWELVE_COMMERCE,
  ],
  'ICSE:TEN': [...ICSE_TEN, scienceOf(ICSE_TEN)],
  'ICSE:TWELVE': [...ICSE_TWELVE, scienceOf(ICSE_TWELVE)],
};

/** The subjects written for one board·grade, beyond Mathematics; none for any other. */
export function syllabusOf(board: Board, grade: Grade): readonly SeedSubject[] {
  return SYLLABUS[`${board}:${grade}`] ?? [];
}

/**
 * Subjects left empty on purpose, per board·grade: ones the board does not
 * teach at that level. Each would stay a shell, so a school could still give a
 * teacher it; the syllabus test holds every other subject to having one. None
 * today — every subject has a syllabus on both boards at 10 and 12.
 */
export const NOT_OFFERED: Record<string, readonly string[]> = {};
