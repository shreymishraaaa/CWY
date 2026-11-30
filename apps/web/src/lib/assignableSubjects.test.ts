import { describe, expect, it } from 'vitest';
import type { CurriculumSubjectDTO } from '@cwy/config/contracts';
import { assignableSubjects, hasSyllabus } from './assignableSubjects';

const node = (id: string) => ({ id, name: id, slug: id, key: id, conceptKey: id, order: 0 });
const subject = (id: string, units: Record<string, string[]> = {}): CurriculumSubjectDTO => ({
  ...node(id),
  units: Object.entries(units).map(([unitId, chapters]) => ({
    ...node(unitId),
    chapters: chapters.map((chapterId) => ({ ...node(chapterId), subtopicCount: 0 })),
  })),
});
const ids = (rows: CurriculumSubjectDTO[]) =>
  rows.map((row) => `${row.id}[${row.units.map((unit) => unit.id).join(',')}]`);

const maths = subject('maths', { algebra: ['linear'], geometry: ['triangles', 'circles'] });

describe('assignableSubjects', () => {
  it('offers a subject CWY has not written a syllabus for yet', () => {
    expect(ids(assignableSubjects([maths, subject('physics')], new Set(['linear'])))).toEqual([
      'maths[algebra]',
      'physics[]',
    ]);
  });

  it('offers a subject whose units are written but whose topics are not', () => {
    const chemistry = subject('chemistry', { organic: [], inorganic: [] });
    expect(ids(assignableSubjects([chemistry], new Set()))).toEqual([
      'chemistry[organic,inorganic]',
    ]);
  });

  it('keeps a subject or unit back once the school has unticked all of its topics', () => {
    expect(ids(assignableSubjects([maths], new Set()))).toEqual([]);
    expect(ids(assignableSubjects([maths], new Set(['circles'])))).toEqual(['maths[geometry]']);
  });

  it('keeps an empty unit beside written ones the school still runs', () => {
    const science = subject('science', { physics: ['motion'], biology: [] });
    expect(ids(assignableSubjects([science], new Set(['motion'])))).toEqual([
      'science[physics,biology]',
    ]);
  });

  it('unticks nothing for a workspace that follows the whole tree', () => {
    expect(ids(assignableSubjects([maths, subject('physics')], null))).toEqual([
      'maths[algebra,geometry]',
      'physics[]',
    ]);
  });
});

describe('hasSyllabus', () => {
  it('is whether any topic is written under the subject', () => {
    expect(hasSyllabus(maths)).toBe(true);
    expect(hasSyllabus(subject('physics'))).toBe(false);
    expect(hasSyllabus(subject('chemistry', { organic: [] }))).toBe(false);
  });
});
