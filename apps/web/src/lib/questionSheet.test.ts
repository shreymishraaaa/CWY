import { describe, expect, it, vi } from 'vitest';
import { MAX_DRAFT_ROWS, type ConceptOption } from '@cwy/config/contracts';

// The sheet reuses the editor's row rules (`editorItems.ts`), which re-exports
// the API client's error helper — and the client reads `window.location` as it
// loads. Nothing here calls it.
vi.mock('@/lib/api', () => ({ apiErrorMessage: (err: unknown) => String(err) }));
import {
  QUESTION_SHEET_COLUMNS,
  matchConcept,
  parseQuestionSheet,
  questionSheetSample,
  sheetSets,
} from './questionSheet';
import { toCsv } from './rosterImport';

const ALGEBRA = { unitId: 'u_alg', unitName: 'Algebra' };
const GEOMETRY = { unitId: 'u_geo', unitName: 'Geometry' };

const concepts: ConceptOption[] = [
  {
    subtopicId: 'st_fact',
    name: 'Solution by Factorisation',
    chapterId: 'c_quad',
    chapterName: 'Quadratic Equations',
    ...ALGEBRA,
  },
  {
    subtopicId: 'st_root',
    name: 'Nature of Roots',
    chapterId: 'c_quad',
    chapterName: 'Quadratic Equations',
    ...ALGEBRA,
  },
  // The same sub-topic name under two topics — only the topic tells them apart.
  {
    subtopicId: 'st_def_a',
    name: 'Definitions',
    chapterId: 'c_tri',
    chapterName: 'Triangles',
    ...GEOMETRY,
  },
  {
    subtopicId: 'st_def_b',
    name: 'Definitions',
    chapterId: 'c_circ',
    chapterName: 'Circles',
    ...GEOMETRY,
  },
  // The same topic AND sub-topic name in two units — only the unit tells them apart.
  {
    subtopicId: 'st_prac_alg',
    name: 'Practice set',
    chapterId: 'c_rev_alg',
    chapterName: 'Revision',
    ...ALGEBRA,
  },
  {
    subtopicId: 'st_prac_geo',
    name: 'Practice set',
    chapterId: 'c_rev_geo',
    chapterName: 'Revision',
    ...GEOMETRY,
  },
];

type Column = (typeof QUESTION_SHEET_COLUMNS)[number];
/** A row by its column names, in the sheet's own order. */
const row = (fields: Partial<Record<Column, string>>) =>
  QUESTION_SHEET_COLUMNS.map((column) => fields[column] ?? '');
const header = [...QUESTION_SHEET_COLUMNS];
const sheet = (...rows: string[][]) => toCsv([header, ...rows]);

describe('reading a question-bank sheet', () => {
  it('reads an MCQ: choices by letter, the correct one, and its tag by name', () => {
    const { questions, errors } = parseQuestionSheet(
      sheet(
        row({
          Type: 'MCQ',
          Question: 'Roots of x² − 5x + 6 = 0?',
          'Option A': 'x = 2, 3',
          'Option B': 'x = −2, −3',
          'Correct option': 'A',
          Topic: 'quadratic equations',
          'Sub-topic': 'solution by  factorisation',
        }),
      ),
      concepts,
    );
    expect(errors).toEqual([]);
    expect(questions).toHaveLength(1);
    const [{ item, tagged }] = questions as [(typeof questions)[number]];
    expect(tagged).toBe(true);
    expect(item).toMatchObject({
      index: 1,
      type: 'MCQ',
      options: ['x = 2, 3', 'x = −2, −3'],
      correctOptionIdx: 0,
      // An MCQ's answer is its correct choice when the sheet leaves it blank.
      answer: 'x = 2, 3',
      marks: 1,
      subtopicId: 'st_fact',
      concept: 'Solution by Factorisation',
    });
  });

  it('reads a written question, and the correct option as a number or as its text', () => {
    const { questions } = parseQuestionSheet(
      sheet(
        row({
          Type: 'Long',
          Question: 'Prove √2 is irrational.',
          Answer: 'Assume p/q in lowest terms…',
          Marks: '5',
        }),
        row({ Question: 'Pick 4', 'Option A': '1', 'Option B': '4', 'Correct option': '2' }),
        row({
          Question: 'Pick nine',
          'Option A': 'six',
          'Option B': 'nine',
          'Correct option': 'Nine',
        }),
      ),
      concepts,
    );
    expect(questions.map((q) => [q.item.type, q.item.correctOptionIdx, q.item.marks])).toEqual([
      ['LONG_DESC', null, 5],
      ['MCQ', 1, 1],
      ['MCQ', 1, 1],
    ]);
    expect(questions[0]!.tagged).toBe(false);
  });

  it('reports each bad row by its line and keeps the rest', () => {
    const { questions, errors } = parseQuestionSheet(
      sheet(
        row({ Type: 'MCQ', 'Option A': 'a', 'Option B': 'b', 'Correct option': 'A' }),
        row({ Type: 'MCQ', Question: 'Only one choice', 'Option A': 'a', 'Correct option': 'A' }),
        row({
          Type: 'MCQ',
          Question: 'Gap in choices',
          'Option A': 'a',
          'Option C': 'c',
          'Correct option': 'A',
        }),
        row({ Type: 'MCQ', Question: 'No key', 'Option A': 'a', 'Option B': 'b' }),
        row({ Type: 'Short', Question: 'No answer' }),
        row({ Type: 'Essay', Question: 'Odd type', Answer: 'x' }),
        row({ Type: 'Short', Question: 'Bad marks', Answer: 'x', Marks: 'lots' }),
        row({ Type: 'Short', Question: 'Fine', Answer: 'yes', Marks: '2' }),
      ),
      concepts,
    );
    expect(questions.map((q) => q.item.question)).toEqual(['Fine']);
    expect(errors).toEqual([
      'Row 2: the question is empty.',
      'Row 3: an MCQ needs at least two choices, with none left blank between them.',
      'Row 4: an MCQ needs at least two choices, with none left blank between them.',
      'Row 5: say which choice is correct — A, B, C or D.',
      'Row 6: a written question needs its model answer.',
      'Row 7: type must be MCQ, Short, Medium or Long.',
      'Row 8: marks must be a number from 1 to 100.',
    ]);
  });

  it('reads a tab-separated paste from a spreadsheet the same as a CSV', () => {
    const paste = [
      header,
      row({
        Type: 'Short',
        Question: 'Define a polynomial, with commas, here.',
        Answer: 'An expression…',
        Marks: '2',
      }),
    ]
      .map((cells) => cells.join('\t'))
      .join('\n');
    const { questions, errors } = parseQuestionSheet(paste, concepts);
    expect(errors).toEqual([]);
    expect(questions[0]!.item.question).toBe('Define a polynomial, with commas, here.');
  });
});

describe('the columns a sheet carries', () => {
  it('files a row by its unit when topic and sub-topic are named alike in two units', () => {
    const { questions } = parseQuestionSheet(
      sheet(
        row({
          Question: 'Area of a circle of radius 7?',
          Answer: '154',
          Unit: 'geometry',
          Topic: 'Revision',
          'Sub-topic': 'Practice set',
        }),
        row({
          Question: 'Solve x + 1 = 3.',
          Answer: 'x = 2',
          Topic: 'Revision',
          'Sub-topic': 'Practice set',
        }),
      ),
      concepts,
    );
    expect(questions.map((q) => q.item.subtopicId)).toEqual(['st_prac_geo', null]);
  });

  it('still reads a sheet laid out before the Unit column, by its header', () => {
    const before = QUESTION_SHEET_COLUMNS.filter((column) => column !== 'Unit');
    const { questions, errors } = parseQuestionSheet(
      toCsv([
        before,
        before.map((column) =>
          column === 'Question'
            ? 'Discriminant of x² + 1?'
            : column === 'Answer'
              ? '−4'
              : column === 'Topic'
                ? 'Quadratic Equations'
                : column === 'Sub-topic'
                  ? 'Nature of Roots'
                  : '',
        ),
      ]),
      concepts,
    );
    expect(errors).toEqual([]);
    expect(questions[0]!.item.subtopicId).toBe('st_root');
  });

  it('still reads a sheet laid out before the Unit column with no header, by position', () => {
    // The eleven columns as they were: Type … Marks, Topic, Sub-topic.
    const old = [
      ['MCQ', 'Discriminant of x² + 1 is', '−4', '4', '0', '', 'A', '', '1'],
      ['', 'Solve x + 1 = 3.', '', '', '', '', '', 'x = 2', '2'],
    ].map((cells, i) =>
      i === 0
        ? [...cells, 'Quadratic Equations', 'Nature of Roots']
        : [...cells, 'Revision', 'Practice set'],
    );
    expect(old[0]).toHaveLength(QUESTION_SHEET_COLUMNS.length - 1);
    const { questions, errors } = parseQuestionSheet(toCsv(old), concepts);
    expect(errors).toEqual([]);
    expect(questions.map((q) => q.item.question)).toEqual([
      'Discriminant of x² + 1 is',
      'Solve x + 1 = 3.',
    ]);
    // Filed where it says; "Practice set" under "Revision" is in two units, so
    // without a unit it is left for the reviewer, as it always was.
    expect(questions.map((q) => q.item.subtopicId)).toEqual(['st_root', null]);
    expect(questions[0]!.item.correctOptionIdx).toBe(0);
  });

  it('reads columns in any order, and names a column it does not read', () => {
    const { questions, errors } = parseQuestionSheet(
      toCsv([
        ['Sub topic', 'Question', 'Answer', 'Notes'],
        ['Nature of Roots', 'Discriminant of x² + 1?', '−4', 'from the 2024 paper'],
      ]),
      concepts,
    );
    expect(errors).toEqual(['Column “Notes” is not one this sheet reads, so it was left out.']);
    expect(questions[0]!.item.subtopicId).toBe('st_root');
  });

  it('reads a sheet with no header in the order the guide lists', () => {
    const { questions } = parseQuestionSheet(
      toCsv([
        row({
          Question: 'Discriminant of x² + 1?',
          Answer: '−4',
          Unit: 'Algebra',
          'Sub-topic': 'Nature of Roots',
        }),
      ]),
      concepts,
    );
    expect(questions.map((q) => q.item.subtopicId)).toEqual(['st_root']);
  });
});

describe('filing a row by its names', () => {
  const place = (unit: string, topic: string, subtopic: string) => ({ unit, topic, subtopic });

  it('needs the topic only when a sub-topic name is shared', () => {
    expect(matchConcept(concepts, place('', '', 'Nature of Roots'))?.subtopicId).toBe('st_root');
    expect(matchConcept(concepts, place('', '', 'Definitions'))).toBeNull();
    expect(matchConcept(concepts, place('', 'Circles', 'Definitions'))?.subtopicId).toBe(
      'st_def_b',
    );
    expect(matchConcept(concepts, place('', 'Algebra', 'Nature of Roots'))).toBeNull();
    expect(matchConcept(concepts, place('', 'Quadratic Equations', ''))).toBeNull();
  });

  it('needs the unit only when the topic is named alike in two units', () => {
    expect(matchConcept(concepts, place('', 'Revision', 'Practice set'))).toBeNull();
    expect(matchConcept(concepts, place('Algebra', 'Revision', 'Practice set'))?.subtopicId).toBe(
      'st_prac_alg',
    );
    expect(matchConcept(concepts, place('Geometry', '', 'Nature of Roots'))).toBeNull();
  });
});

describe('a long sheet', () => {
  it(`becomes sets of at most ${MAX_DRAFT_ROWS}, each numbered from 1`, () => {
    const rows = Array.from({ length: MAX_DRAFT_ROWS * 2 + 5 }, (_, i) =>
      row({ Type: 'Short', Question: `Q${i + 1}`, Answer: 'a' }),
    );
    const { questions } = parseQuestionSheet(sheet(...rows), concepts);
    const sets = sheetSets('Algebra bank', questions);
    expect(sets.map((s) => [s.title, s.items.length])).toEqual([
      ['Algebra bank (1 of 3)', MAX_DRAFT_ROWS],
      ['Algebra bank (2 of 3)', MAX_DRAFT_ROWS],
      ['Algebra bank (3 of 3)', 5],
    ]);
    expect(sets[2]!.items.map((item) => item.index)).toEqual([1, 2, 3, 4, 5]);
    expect(sets[2]!.items[0]!.question).toBe(`Q${MAX_DRAFT_ROWS * 2 + 1}`);
    expect(sheetSets('One', questions.slice(0, 3))[0]!.title).toBe('One');
  });

  it('offers a sample that reads back cleanly, filed under a real sub-topic', () => {
    const { questions, errors } = parseQuestionSheet(
      toCsv(questionSheetSample(concepts)),
      concepts,
    );
    expect(errors).toEqual([]);
    expect(questions).toHaveLength(2);
    expect(questions.every((q) => q.tagged)).toBe(true);
  });
});
