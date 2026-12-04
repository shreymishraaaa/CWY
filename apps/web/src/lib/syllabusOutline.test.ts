import { describe, expect, it } from 'vitest';
import type { SyllabusSubjectDTO } from '@cwy/config/contracts';
import { filterSyllabus, syllabusTotals } from './syllabusOutline';

const node = (id: string, name: string) => ({ id, name });

const SYLLABUS: SyllabusSubjectDTO[] = [
  {
    ...node('s_maths', 'Mathematics'),
    units: [
      {
        ...node('u_num', 'Number Systems'),
        topics: [
          {
            ...node('t_real', 'Real Numbers'),
            subtopics: [
              node('st_fta', 'Fundamental Theorem of Arithmetic'),
              node('st_irr', 'Irrational Numbers'),
            ],
          },
        ],
      },
      {
        ...node('u_alg', 'Algebra'),
        topics: [
          {
            ...node('t_poly', 'Polynomials'),
            subtopics: [node('st_zero', 'Zeroes of a Polynomial')],
          },
          {
            ...node('t_quad', 'Quadratic Equations'),
            subtopics: [
              node('st_fact', 'Solution by Factorisation'),
              node('st_root', 'Nature of Roots'),
            ],
          },
        ],
      },
    ],
  },
  {
    ...node('s_french', 'French'),
    units: [
      {
        ...node('u_lit', 'Littérature'),
        topics: [{ ...node('t_poem', 'Poèmes'), subtopics: [node('st_theme', 'Thème')] }],
      },
    ],
  },
];

describe('the syllabus viewer', () => {
  it('counts every level', () => {
    expect(syllabusTotals(SYLLABUS)).toEqual({ subjects: 2, units: 3, topics: 4, subtopics: 6 });
  });

  it('shows everything for an empty search', () => {
    expect(filterSyllabus(SYLLABUS, '  ')).toEqual(SYLLABUS);
  });

  it('keeps a matching unit whole', () => {
    const [maths] = filterSyllabus(SYLLABUS, 'algebra');
    expect(maths!.units.map((unit) => unit.name)).toEqual(['Algebra']);
    expect(maths!.units[0]!.topics).toHaveLength(2);
  });

  it('keeps only the path to a matching sub-topic', () => {
    const found = filterSyllabus(SYLLABUS, 'roots');
    expect(found).toHaveLength(1);
    const [unit] = found[0]!.units;
    expect(unit!.name).toBe('Algebra');
    expect(unit!.topics.map((topic) => topic.name)).toEqual(['Quadratic Equations']);
    expect(unit!.topics[0]!.subtopics.map((subtopic) => subtopic.name)).toEqual([
      'Nature of Roots',
    ]);
  });

  it('reads past case and accents', () => {
    expect(filterSyllabus(SYLLABUS, 'LITTERATURE').map((subject) => subject.name)).toEqual([
      'French',
    ]);
  });

  it('finds nothing when nothing matches', () => {
    expect(filterSyllabus(SYLLABUS, 'trigonometry')).toEqual([]);
  });
});
