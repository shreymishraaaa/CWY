/**
 * A question-bank sheet — the platform console's "Import a sheet".
 *
 * One question per row: its type, the question, up to four choices and which
 * is correct, the answer, marks, and the topic and sub-topic it is filed
 * under. Read here, in the browser, through the roster imports' tokenizer, so
 * a CSV file and a paste from Excel or Google Sheets are the same thing.
 * Nothing is uploaded: the rows become a draft set, reviewed in the editor
 * like a PDF's before anything is published.
 *
 * Topic and sub-topic are matched by name to the subject's own curriculum. A
 * row whose names match nothing still imports — untagged, for the reviewer to
 * file (or re-tag with AI) — because a typo must not cost the whole row.
 */
import {
  MAX_DRAFT_ROWS,
  isEnabledQuestionType,
  type ConceptOption,
  type CustomPaperItem,
} from '@cwy/config/contracts';
import {
  QUESTION_TYPE_LABEL,
  normalizeItem,
  type PaperQuestionType,
} from '@/components/teacher/paper/editorItems';
import { readDelimited, type ImportColumnGuide } from './rosterImport';

export const QUESTION_SHEET_COLUMNS = [
  'Type',
  'Question',
  'Option A',
  'Option B',
  'Option C',
  'Option D',
  'Correct option',
  'Answer',
  'Marks',
  'Topic',
  'Sub-topic',
] as const;

type Column = (typeof QUESTION_SHEET_COLUMNS)[number];

const CHOICE_LETTERS = ['A', 'B', 'C', 'D'] as const;

export const QUESTION_SHEET_GUIDE: Record<Column, ImportColumnGuide> = {
  Type: {
    required: false,
    example: 'MCQ',
    help: 'MCQ, Short, Medium or Long. Left blank: MCQ when choices are given, Short otherwise.',
  },
  Question: {
    required: true,
    example: 'Find the roots of x² − 5x + 6 = 0.',
    help: 'The question as the student reads it.',
  },
  'Option A': {
    required: false,
    example: 'x = 2, 3',
    help: 'Choices, for an MCQ only — at least two. Leave all four blank for a written answer.',
  },
  'Option B': { required: false, example: 'x = −2, −3', help: 'The second choice.' },
  'Option C': { required: false, example: 'x = 1, 6', help: 'The third choice, if any.' },
  'Option D': { required: false, example: 'x = −1, −6', help: 'The fourth choice, if any.' },
  'Correct option': {
    required: false,
    example: 'A',
    help: 'For an MCQ: A, B, C or D. Never shown to a student before they answer.',
  },
  Answer: {
    required: false,
    example: '',
    help: 'The model answer. Needed for Short, Medium and Long; for an MCQ the correct choice is used when blank.',
  },
  Marks: { required: false, example: '1', help: 'A number up to 100. Blank means 1.' },
  Topic: {
    required: false,
    example: 'Quadratic Equations',
    help: 'The topic (chapter) as the curriculum names it. Helps tell apart two sub-topics with one name.',
  },
  'Sub-topic': {
    required: false,
    example: 'Solution by Factorisation',
    help: 'The sub-topic it is filed under, as the curriculum names it. Unmatched rows import untagged, for you to file before publishing.',
  },
};

/** A row read from the sheet, and whether its topic names found a sub-topic. */
export interface SheetQuestion {
  line: number;
  item: CustomPaperItem;
  tagged: boolean;
}

/** Names compared the way a person reads them: case, spacing and punctuation aside. */
const key = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The sub-topic a row's names point at, or null when none — or more than one — does. */
export function matchConcept(
  concepts: readonly ConceptOption[],
  topic: string,
  subtopic: string,
): ConceptOption | null {
  if (!subtopic.trim()) return null;
  const named = concepts.filter((c) => key(c.name) === key(subtopic));
  const inTopic = topic.trim() ? named.filter((c) => key(c.chapterName) === key(topic)) : named;
  return inTopic.length === 1 ? inTopic[0]! : null;
}

function typeOf(cell: string, hasChoices: boolean): PaperQuestionType | null {
  const value = key(cell);
  if (!value) return hasChoices ? 'MCQ' : 'SHORT_DESC';
  const found = (Object.keys(QUESTION_TYPE_LABEL) as PaperQuestionType[]).find(
    (type) =>
      key(type) === value ||
      key(QUESTION_TYPE_LABEL[type]) === value ||
      key(type.replace('_DESC', '')) === value,
  );
  if (found) return found;
  if (['multiple choice question', 'objective'].includes(value)) return 'MCQ';
  return null;
}

/** "A"–"D", "1"–"4", or the correct choice's own text. */
function correctIndexOf(cell: string, options: readonly string[]): number | null {
  const value = cell.trim();
  if (!value) return null;
  const letter = CHOICE_LETTERS.indexOf(value.toUpperCase() as (typeof CHOICE_LETTERS)[number]);
  if (letter >= 0) return letter;
  if (/^[1-4]$/.test(value)) return Number(value) - 1;
  const byText = options.findIndex((option) => key(option) === key(value));
  return byText >= 0 ? byText : null;
}

/**
 * The sheet's rows as draft rows. Every malformed row is reported by its line —
 * none disappears without a message — and the rest still import.
 */
export function parseQuestionSheet(
  text: string,
  concepts: readonly ConceptOption[],
): { questions: SheetQuestion[]; errors: string[] } {
  const { records, error } = readDelimited(text);
  const questions: SheetQuestion[] = [];
  const errors: string[] = [];

  for (const [position, { line, cells }] of records.entries()) {
    if (position === 0 && /^type$/i.test(cells[0] ?? '') && /^question$/i.test(cells[1] ?? '')) {
      continue;
    }
    if (cells.length > QUESTION_SHEET_COLUMNS.length) {
      errors.push(
        `Row ${line}: more than ${QUESTION_SHEET_COLUMNS.length} columns. Quote a cell that contains a comma.`,
      );
      continue;
    }
    const cell = (column: Column) => (cells[QUESTION_SHEET_COLUMNS.indexOf(column)] ?? '').trim();

    const question = cell('Question');
    if (!question) {
      errors.push(`Row ${line}: the question is empty.`);
      continue;
    }
    // Choices keep their letters: a blank B cannot shift C into its place.
    const lettered = CHOICE_LETTERS.map((letter) => cell(`Option ${letter}`));
    const lastGiven = lettered.reduce((last, option, i) => (option ? i : last), -1);
    const options = lettered.slice(0, lastGiven + 1);
    const type = typeOf(cell('Type'), options.length > 0);
    if (!type || !isEnabledQuestionType(type)) {
      errors.push(`Row ${line}: type must be MCQ, Short, Medium or Long.`);
      continue;
    }

    const marksCell = cell('Marks');
    const marks = marksCell ? Number(marksCell) : 1;
    if (!Number.isFinite(marks) || marks <= 0 || marks > 100) {
      errors.push(`Row ${line}: marks must be a number from 1 to 100.`);
      continue;
    }

    let correctOptionIdx: number | null = null;
    let answer = cell('Answer');
    if (type === 'MCQ') {
      if (options.filter(Boolean).length < 2 || options.some((option) => !option)) {
        errors.push(
          `Row ${line}: an MCQ needs at least two choices, with none left blank between them.`,
        );
        continue;
      }
      correctOptionIdx = correctIndexOf(cell('Correct option'), options);
      if (correctOptionIdx === null || correctOptionIdx >= options.length) {
        errors.push(`Row ${line}: say which choice is correct — A, B, C or D.`);
        continue;
      }
      answer ||= options[correctOptionIdx]!;
    } else if (!answer) {
      errors.push(`Row ${line}: a written question needs its model answer.`);
      continue;
    }

    const concept = matchConcept(concepts, cell('Topic'), cell('Sub-topic'));
    questions.push({
      line,
      tagged: concept !== null,
      item: normalizeItem(
        {
          index: questions.length + 1,
          type,
          question,
          answer,
          marks,
          options: type === 'MCQ' ? options : null,
          correctOptionIdx,
          subtopicId: concept?.subtopicId ?? null,
          concept: concept?.name ?? '',
        },
        questions.length + 1,
      ),
    });
  }
  if (error) errors.push(error);
  return { questions, errors };
}

/**
 * The sets a sheet becomes. A draft holds at most `MAX_DRAFT_ROWS` rows — the
 * editor's and the publish transaction's size — so a longer sheet is several
 * sets, named "(1 of 3)" and so on, each reviewed and published on its own.
 */
export function sheetSets(
  title: string,
  questions: readonly SheetQuestion[],
): { title: string; items: CustomPaperItem[] }[] {
  const count = Math.ceil(questions.length / MAX_DRAFT_ROWS);
  return Array.from({ length: count }, (_, set) => ({
    title: count > 1 ? `${title} (${set + 1} of ${count})`.slice(0, 200) : title,
    items: questions
      .slice(set * MAX_DRAFT_ROWS, (set + 1) * MAX_DRAFT_ROWS)
      .map((q, i) => ({ ...q.item, index: i + 1 })),
  }));
}

/**
 * A sample to fill: the header and two rows filed under the subject's own
 * first sub-topic, so the names shown are ones that match.
 */
export function questionSheetSample(concepts: readonly ConceptOption[]): string[][] {
  const first = concepts[0];
  const topic = first?.chapterName ?? QUESTION_SHEET_GUIDE.Topic.example;
  const subtopic = first?.name ?? QUESTION_SHEET_GUIDE['Sub-topic'].example;
  return [
    [...QUESTION_SHEET_COLUMNS],
    [
      'MCQ',
      'Which of these is a prime number?',
      '21',
      '27',
      '29',
      '33',
      'C',
      '',
      '1',
      topic,
      subtopic,
    ],
    [
      'Short',
      'Explain why 1 is not a prime number.',
      '',
      '',
      '',
      '',
      '',
      'A prime has exactly two factors; 1 has only one.',
      '2',
      topic,
      subtopic,
    ],
  ];
}
