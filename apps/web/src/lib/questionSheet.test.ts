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

const concepts: ConceptOption[] = [
  {
    subtopicId: 'st_fact',
    name: 'Solution by Factorisation',
    chapterId: 'c_quad',
    chapterName: 'Quadratic Equations',
  },
  {
    subtopicId: 'st_root',
    name: 'Nature of Roots',
    chapterId: 'c_quad',
    chapterName: 'Quadratic Equations',
  },
  // The same sub-topic name under two topics — only the topic tells them apart.
  { subtopicId: 'st_def_a', name: 'Definitions', chapterId: 'c_tri', chapterName: 'Triangles' },
  { subtopicId: 'st_def_b', name: 'Definitions', chapterId: 'c_circ', chapterName: 'Circles' },
];

const header = [...QUESTION_SHEET_COLUMNS];
const sheet = (...rows: string[][]) => toCsv([header, ...rows]);

describe('reading a question-bank sheet', () => {
  it('reads an MCQ: choices by letter, the correct one, and its tag by name', () => {
    const { questions, errors } = parseQuestionSheet(
      sheet([
        'MCQ',
        'Roots of x² − 5x + 6 = 0?',
        'x = 2, 3',
        'x = −2, −3',
        '',
        '',
        'A',
        '',
        '',
        'quadratic equations',
        'solution by  factorisation',
      ]),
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
        [
          'Long',
          'Prove √2 is irrational.',
          '',
          '',
          '',
          '',
          '',
          'Assume p/q in lowest terms…',
          '5',
          '',
          '',
        ],
        ['', 'Pick 4', '1', '4', '', '', '2', '', '', '', ''],
        ['', 'Pick nine', 'six', 'nine', '', '', 'Nine', '', '', '', ''],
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
        ['MCQ', '', 'a', 'b', '', '', 'A', '', '', '', ''],
        ['MCQ', 'Only one choice', 'a', '', '', '', 'A', '', '', '', ''],
        ['MCQ', 'Gap in choices', 'a', '', 'c', '', 'A', '', '', '', ''],
        ['MCQ', 'No key', 'a', 'b', '', '', '', '', '', '', ''],
        ['Short', 'No answer', '', '', '', '', '', '', '', '', ''],
        ['Essay', 'Odd type', '', '', '', '', '', 'x', '', '', ''],
        ['Short', 'Bad marks', '', '', '', '', '', 'x', 'lots', '', ''],
        ['Short', 'Fine', '', '', '', '', '', 'yes', '2', '', ''],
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
      [
        'Short',
        'Define a polynomial, with commas, here.',
        '',
        '',
        '',
        '',
        '',
        'An expression…',
        '2',
        '',
        '',
      ],
    ]
      .map((row) => row.join('\t'))
      .join('\n');
    const { questions, errors } = parseQuestionSheet(paste, concepts);
    expect(errors).toEqual([]);
    expect(questions[0]!.item.question).toBe('Define a polynomial, with commas, here.');
  });
});

describe('filing a row by its names', () => {
  it('needs the topic only when a sub-topic name is shared', () => {
    expect(matchConcept(concepts, '', 'Nature of Roots')?.subtopicId).toBe('st_root');
    expect(matchConcept(concepts, '', 'Definitions')).toBeNull();
    expect(matchConcept(concepts, 'Circles', 'Definitions')?.subtopicId).toBe('st_def_b');
    expect(matchConcept(concepts, 'Algebra', 'Nature of Roots')).toBeNull();
    expect(matchConcept(concepts, 'Quadratic Equations', '')).toBeNull();
  });
});

describe('a long sheet', () => {
  it(`becomes sets of at most ${MAX_DRAFT_ROWS}, each numbered from 1`, () => {
    const rows = Array.from({ length: MAX_DRAFT_ROWS * 2 + 5 }, (_, i) => [
      'Short',
      `Q${i + 1}`,
      '',
      '',
      '',
      '',
      '',
      'a',
      '',
      '',
      '',
    ]);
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
