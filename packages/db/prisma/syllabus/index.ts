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

export function syllabusOf(board: Board, grade: Grade): readonly SeedSubject[] {
  return SYLLABUS[`${board}:${grade}`] ?? [];
}

export const NOT_OFFERED: Record<string, readonly string[]> = {};
