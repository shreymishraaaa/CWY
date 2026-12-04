import { describe, expect, it } from 'vitest';
import type { ConceptOption, CustomPaperItem } from '@cwy/config/contracts';
import {
  applyTeamDraft,
  bankQuestionFrom,
  commonErrorsToMistakes,
  explanationToSupport,
  fitScheme,
  itemInSourceNotation,
  partsToDraft,
  placeOf,
  questionFieldsFromItem,
  similarAsItem,
  supportToExplanation,
  tagConcept,
  type BankRow,
} from './paperAuthoring';
import { schemeTotal } from '@cwy/config/contracts';

const NUMBER_SYSTEMS = { unitId: 'u_numbers', unitName: 'Number Systems' };
const ALGEBRA = { unitId: 'u_algebra', unitName: 'Algebra' };

const CONCEPTS: ConceptOption[] = [
  {
    subtopicId: 'st1',
    name: 'Euclid’s division lemma',
    chapterId: 'c1',
    chapterName: 'Real numbers',
    ...NUMBER_SYSTEMS,
  },
  {
    subtopicId: 'st2',
    name: 'HCF and LCM',
    chapterId: 'c1',
    chapterName: 'Real numbers',
    ...NUMBER_SYSTEMS,
  },
  {
    subtopicId: 'st3',
    name: 'Irrational numbers',
    chapterId: 'c1',
    chapterName: 'Real numbers',
    ...NUMBER_SYSTEMS,
  },
  {
    subtopicId: 'st4',
    name: 'Zeroes of a polynomial',
    chapterId: 'c2',
    chapterName: 'Polynomials',
    ...ALGEBRA,
  },
  {
    subtopicId: 'st5',
    name: 'Nature of roots',
    chapterId: 'c3',
    chapterName: 'Quadratic equations',
    ...ALGEBRA,
  },
];

const item = (over: Partial<CustomPaperItem> = {}): CustomPaperItem => ({
  index: 1,
  type: 'SHORT_DESC',
  question: 'Find the HCF of 12 and 18.',
  answer: '',
  marks: 2,
  lightHint: '',
  strongHint: '',
  concept: '',
  options: null,
  correctOptionIdx: null,
  explanation: '',
  markingScheme: [],
  mistakes: [],
  ...over,
});

describe('concept tagging', () => {
  it('tags the sub-topic the question names, and says it is sure', () => {
    const tag = tagConcept(
      'Find the HCF and LCM of 12 and 18 using prime factorisation.',
      CONCEPTS,
    );
    expect(tag?.subtopicId).toBe('st2');
  });

  it('matches part of a word — "rational" finds Irrational numbers', () => {
    expect(tagConcept('Prove that root 2 is not a rational number.', CONCEPTS)?.subtopicId).toBe(
      'st3',
    );
  });

  it('is not fooled by little words — "of" is not a topic', () => {
    const tag = tagConcept('What is the value of the discriminant of the roots?', CONCEPTS);
    expect(tag?.subtopicId).toBe('st5');
  });

  it('owns up when nothing in the question names a sub-topic, instead of guessing', () => {
    expect(tagConcept('Describe the water cycle.', CONCEPTS)).toBeNull();
  });

  it('stays inside the topic the teacher named', () => {
    const tag = tagConcept('Find the zeroes and the HCF.', CONCEPTS, 'c2');
    expect(tag?.subtopicId).toBe('st4');
  });
});

describe('the marking scheme', () => {
  it('fits a drafted scheme to the question, half marks included', () => {
    for (const marks of [1, 2, 2.5, 3, 5]) {
      const fitted = fitScheme(
        [
          { step: 'method', marks: 1 },
          { step: 'substitution', marks: 2 },
          { step: 'answer', marks: 1 },
        ],
        marks,
      );
      expect(schemeTotal(fitted)).toBe(marks);
      expect(fitted.every((s) => s.marks > 0 && (s.marks * 2) % 1 === 0)).toBe(true);
    }
  });

  it('leaves a scheme that already adds up alone', () => {
    const steps = [
      { step: 'a', marks: 1 },
      { step: 'b', marks: 1 },
    ];
    expect(fitScheme(steps, 2)).toEqual(steps);
  });
});

describe('drafting TEAM', () => {
  const draft = {
    lightHint: 'Think about common factors.',
    strongHint: 'List the prime factors of both numbers.',
    explanation: 'HCF\n1. Factorise — 12 = 2²·3',
    answer: '6',
    markingScheme: [{ step: 'prime factors', marks: 3 }],
    mistakes: ['Gives the LCM instead'],
  };

  it('fills only what is blank, and leaves what the teacher wrote', () => {
    const mine = item({ lightHint: 'My hint', answer: 'Six' });
    const parts = partsToDraft(mine, ['T', 'E', 'A', 'M'], 'fill');
    const out = applyTeamDraft(mine, draft, parts, 'fill');
    // One hint per question: the teacher's is the whole of T, so T is skipped.
    expect(out.lightHint).toBe('My hint');
    expect(out.strongHint).toBe('');
    expect(out.answer).toBe('Six');
    // Scheme was blank, so it is written — and fitted to the question's 2 marks.
    expect(schemeTotal(out.markingScheme)).toBe(2);
    expect(out.aiDrafted).toEqual(['E', 'A', 'M']);
  });

  it('asks for nothing when there is nothing blank to fill', () => {
    const full = applyTeamDraft(item(), draft, ['T', 'E', 'A', 'M'], 'fill');
    expect(partsToDraft(full, ['T', 'E', 'A', 'M'], 'fill')).toEqual([]);
  });

  it('rewrites a part when asked to, and marks it a draft', () => {
    const mine = item({ lightHint: 'Mine', strongHint: 'Mine too' });
    const out = applyTeamDraft(mine, draft, partsToDraft(mine, ['T'], 'rewrite'), 'rewrite');
    expect(out.lightHint).toBe(draft.lightHint);
    expect(out.aiDrafted).toEqual(['T']);
  });

  it('never guesses an MCQ key — the answer is the option the teacher marked', () => {
    const mcq = item({ type: 'MCQ', options: ['4', '6', '36'], correctOptionIdx: 1 });
    expect(applyTeamDraft(mcq, draft, ['A'], 'fill').answer).toBe('6');
    const unmarked = item({ type: 'MCQ', options: ['4', '6'], correctOptionIdx: null });
    expect(applyTeamDraft(unmarked, draft, ['A'], 'fill').answer).toBe('');
  });
});

describe('explanation and mistakes, round trip', () => {
  it('stores the first line as theory and each further line as a worked step', () => {
    const support = explanationToSupport(
      'Euclid’s division lemma\n1. Divide — 18 = 12 × 1 + 6\n2. Repeat until the remainder is 0',
      'fallback',
    );
    expect(support.theoryRef).toBe('Euclid’s division lemma');
    expect(support.workedExamples).toEqual([
      { step: 'Divide', explanation: '18 = 12 × 1 + 6' },
      { step: 'Step 2', explanation: 'Repeat until the remainder is 0' },
    ]);
    expect(supportToExplanation(support.theoryRef, support.workedExamples)).toBe(
      'Euclid’s division lemma\n1. Divide — 18 = 12 × 1 + 6\n2. Repeat until the remainder is 0',
    );
  });

  // The paper solver often answers on one line. Stored as it came, the whole
  // worked solution became theoryRef — revealed before the last try at that
  // very question. These are the model's own words from a live upload.
  it('splits the model’s one-line explanation into the idea and its steps', () => {
    const support = explanationToSupport(
      'Concept: Factorisation of quadratic equations. 1. Factorise: x² − 5x + 6 = (x − 2)(x − 3) = 0. 2. Set factors to zero: x − 2 = 0 or x − 3 = 0. 3. Roots are x = 2 and x = 3. 4. Option A is correct.',
      'fallback',
    );
    expect(support.theoryRef).toBe('Concept: Factorisation of quadratic equations.');
    expect(support.workedExamples.map((s) => s.explanation)).toEqual([
      'Factorise: x² − 5x + 6 = (x − 2)(x − 3) = 0.',
      'Set factors to zero: x − 2 = 0 or x − 3 = 0.',
      'Roots are x = 2 and x = 3.',
      'Option A is correct.',
    ]);
  });

  it('splits only at the next number in the sequence, never inside a step', () => {
    const support = explanationToSupport(
      'Order of operations. 1. Divide 12 by 2. 2. Multiply the result by 3. 3. The answer is 18.',
      'fallback',
    );
    expect(support.theoryRef).toBe('Order of operations.');
    expect(support.workedExamples.map((s) => s.explanation)).toEqual([
      'Divide 12 by 2.',
      'Multiply the result by 3.',
      'The answer is 18.',
    ]);
  });

  it('leaves a one-line explanation without a numbered sequence as the theory', () => {
    expect(explanationToSupport('Euclid’s division lemma', 'fallback')).toEqual({
      theoryRef: 'Euclid’s division lemma',
      workedExamples: [],
    });
    expect(explanationToSupport('Use Table 1. It lists the values.', 'fallback').theoryRef).toBe(
      'Use Table 1. It lists the values.',
    );
  });

  it('falls back to the sub-topic for the theory when the teacher wrote none', () => {
    expect(explanationToSupport('', 'HCF and LCM').theoryRef).toBe('HCF and LCM');
  });

  it('reads the seed’s bare-string common errors and the object form alike', () => {
    expect(commonErrorsToMistakes(['a', { description: 'b', weight: 1 }, 7])).toEqual(['a', 'b']);
  });
});

describe('a row in its question’s notation', () => {
  // The row from the report: a plain-text paper whose similar question's
  // explanation came back with "$32 - 22 = 10$".
  const knockout: CustomPaperItem = {
    index: 1,
    type: 'MCQ',
    question: 'Knockout tournament with 34 teams. Byes:',
    options: ['30', '2', '14', '32'],
    correctOptionIdx: 0,
    answer: '$30$',
    lightHint: 'Find the power of $2$ above the number of teams.',
    explanation: 'Byes = next power of 2 − teams\n1. Subtract — $64 - 34 = 30$.',
    mistakes: ['Using $2^5$ instead of $2^6$'],
    similar: [
      {
        question: 'Knockout tournament with $22$ teams. Byes:',
        options: ['$10$', '$12$', '$6$', '$22$'],
        correctOptionIdx: 0,
        answer: '$10$',
        explanation:
          'Calculating byes in a knockout tournament.\n1. Identify the next power of 2 greater than 22, which is 32.\n2. Subtract the number of teams from 32: $32 - 22 = 10$.',
      },
    ],
  };

  it('takes the $ signs out of every field of a plain-text row and its similar questions', () => {
    const clean = itemInSourceNotation(knockout);
    expect(clean.answer).toBe('30');
    expect(clean.lightHint).toBe('Find the power of 2 above the number of teams.');
    expect(clean.explanation).toBe('Byes = next power of 2 − teams\n1. Subtract — 64 - 34 = 30.');
    expect(clean.mistakes).toEqual(['Using 2⁵ instead of 2⁶']);
    const [similar] = clean.similar!;
    expect(similar!.question).toBe('Knockout tournament with 22 teams. Byes:');
    expect(similar!.options).toEqual(['10', '12', '6', '22']);
    expect(similar!.explanation).toBe(
      'Calculating byes in a knockout tournament.\n1. Identify the next power of 2 greater than 22, which is 32.\n2. Subtract the number of teams from 32: 32 - 22 = 10.',
    );
    expect(JSON.stringify(clean)).not.toContain('$');
  });

  it('never changes the question or its options — they are the source', () => {
    const clean = itemInSourceNotation(knockout);
    expect(clean.question).toBe(knockout.question);
    expect(clean.options).toEqual(knockout.options);
  });

  it('keeps a LaTeX row’s maths, unwrapping only bare numbers', () => {
    const clean = itemInSourceNotation({
      ...knockout,
      question: 'Solve $x^2 - 9 = 0$.',
      explanation: 'Difference of squares: $a^2 - b^2$\n1. Roots — $x = 3$ or $-3$.',
    });
    expect(clean.explanation).toBe('Difference of squares: $a^2 - b^2$\n1. Roots — $x = 3$ or -3.');
  });
});

describe('an editor row as a Question', () => {
  const place = {
    boardLabel: 'CBSE',
    gradeLabel: '10',
    subjectName: 'Mathematics',
    chapterName: 'Real numbers',
    subtopicName: 'HCF and LCM',
  };

  it('carries every TEAM part and the teacher’s settings', () => {
    const fields = questionFieldsFromItem(
      item({
        answer: 'HCF = 6',
        lightHint: 'L',
        strongHint: 'S',
        explanation: 'Prime factorisation\n1. Factorise — both numbers',
        markingScheme: [
          { step: 'prime factors of both', marks: 1 },
          { step: 'HCF = 6', marks: 1 },
        ],
        mistakes: ['Gives the LCM'],
        allocatedSeconds: 150,
        videoRef: 'https://youtu.be/dQw4w9WgXcQ',
      }),
      'SHORT_DESC',
      place,
    );
    expect(fields).toMatchObject({
      allocatedSeconds: 150,
      wordLimit: 40,
      tipsText: 'L',
      strongHintText: 'S',
      theoryRef: 'Prime factorisation',
      markingScheme: 'A1: prime factors of both. A1: HCF = 6.',
      commonErrors: [{ description: 'Gives the LCM', weight: 1 }],
      videoRef: 'https://youtu.be/dQw4w9WgXcQ',
    });
  });

  it('falls back to the model answer for the scheme, and a sub-topic search for the video', () => {
    const fields = questionFieldsFromItem(item({ answer: 'HCF = 6' }), 'SHORT_DESC', place);
    expect(fields.markingScheme).toBe('HCF = 6');
    expect(fields.videoRef).toContain('search_query=CBSE');
    expect(fields.allocatedSeconds).toBe(180);
    expect(fields.videos).toEqual([]);
  });

  const found = {
    id: 'dQw4w9WgXcQ',
    title: 'HCF by prime factorisation',
    channel: 'Maths',
    thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
    durationSeconds: 512,
  };

  it('stores the row’s videos, read back through the same rule as a save', () => {
    const fields = questionFieldsFromItem(
      item({
        answer: 'HCF = 6',
        videos: [found, found, { ...found, id: 'abcdefghijk', thumbnailUrl: 'https://x.test/a' }],
      }),
      'SHORT_DESC',
      place,
    );
    expect(fields.videos).toEqual([found]);
  });

  it('gives a similar question its row’s videos', () => {
    const row = item({ answer: 'HCF = 6', videos: [found] });
    const similar = similarAsItem(row, { question: 'Find the HCF of 8 and 20.', answer: '4' });
    expect(questionFieldsFromItem(similar, 'SHORT_DESC', place).videos).toEqual([found]);
  });

  const pic = (n: number, extra: object = {}) => ({
    key: `local/tenants/t1/question-images/u1/${n}.png`,
    width: 400,
    height: 300,
    alt: null,
    ...extra,
  });

  it('publishes the row’s pictures without what they were cut from', () => {
    const fields = questionFieldsFromItem(
      item({
        answer: '42 cm²',
        images: [pic(1, { source: { key: 'page.png', box: [0, 0, 500, 500], rotate: 0 } })],
      }),
      'SHORT_DESC',
      place,
    );
    expect(fields.images).toEqual([pic(1)]);
  });

  it('publishes an option’s picture only with an MCQ that still has that option', () => {
    const row = item({
      type: 'MCQ',
      answer: 'B',
      options: ['A', 'B'],
      correctOptionIdx: 1,
      images: [pic(1), pic(2, { option: 1 }), pic(3, { option: 3 })],
    });
    expect(questionFieldsFromItem(row, 'MCQ', place).images).toEqual([
      pic(1),
      pic(2, { option: 1 }),
    ]);
    expect(questionFieldsFromItem(row, 'SHORT_DESC', place).images).toEqual([pic(1)]);
  });

  it('gives a similar question its row’s figure, never its option pictures', () => {
    const row = item({
      type: 'MCQ',
      answer: 'B',
      options: ['A', 'B'],
      correctOptionIdx: 1,
      images: [pic(1), pic(2, { option: 0 })],
    });
    const similar = similarAsItem(row, {
      question: 'In the same figure, find angle Q.',
      answer: '40°',
      options: ['40°', '50°'],
      correctOptionIdx: 0,
    });
    expect(questionFieldsFromItem(similar, 'MCQ', place).images).toEqual([pic(1)]);
  });

  // As a live upload drafted them: a new triangle with its own lengths, which
  // the row's figure (labelled 6 cm and 8 cm) would only contradict.
  it('shows a self-contained similar question no figure', () => {
    const row = item({ answer: 'AC = 10 cm', images: [pic(1)] });
    const similar = similarAsItem(row, {
      question: 'In a right triangle PQR, right-angled at Q, PQ = 9 cm and QR = 12 cm. Find PR.',
      answer: '15 cm',
    });
    expect(similar.images).toEqual([]);
    expect(
      similarAsItem(row, {
        question: 'In the figure shown above, find the area of ΔABC.',
        answer: '24',
      }).images,
    ).toEqual([pic(1)]);
  });

  // "Identify the asana" about a different asana: its own picture, never the
  // row's — which shows the row's asana, and would give the row's answer.
  it('shows a similar question with a picture of its own that picture, not the row’s', () => {
    const row = item({
      type: 'MCQ',
      answer: 'Shavasana',
      options: ['Shavasana', 'Padmasana'],
      correctOptionIdx: 0,
      images: [pic(1), pic(2, { option: 0 })],
    });
    const similar = similarAsItem(row, {
      question: 'Identify the asana shown in the picture.',
      answer: 'Vrikshasana',
      options: ['Tadasana', 'Vrikshasana'],
      correctOptionIdx: 1,
      images: [pic(9)],
    });
    // Neither the row's figure nor the row's option picture comes with it.
    expect(questionFieldsFromItem(similar, 'MCQ', place).images).toEqual([pic(9)]);
  });

  // "Which of these is Vajrasana?" over four pictures: the choices are its own.
  it('publishes a similar question’s picture choices with it, each with its choice', () => {
    const labels = ['Figure (a)', 'Figure (b)', 'Figure (c)'];
    const row = item({
      type: 'MCQ',
      question: 'Which of these is Shavasana?',
      answer: 'Figure (a)',
      options: labels,
      correctOptionIdx: 0,
      images: [pic(1, { option: 0 }), pic(2, { option: 1 }), pic(3, { option: 2 })],
    });
    const drawn = [pic(7, { option: 0 }), pic(8, { option: 1 }), pic(9, { option: 2 })];
    const similar = similarAsItem(row, {
      question: 'Which of these is Vajrasana?',
      answer: 'Figure (b)',
      options: labels,
      correctOptionIdx: 1,
      images: [...drawn, pic(6, { option: 5 })],
    });
    // A picture for a choice it does not have is not published.
    expect(questionFieldsFromItem(similar, 'MCQ', place).images).toEqual(drawn);
  });

  it('places a tagged row by its tag, and an untagged one by its concept', () => {
    expect(placeOf('CBSE', 'TEN', 'Mathematics', 'Paper title', CONCEPTS[0], 'x')).toMatchObject({
      gradeLabel: '10',
      chapterName: CONCEPTS[0]!.chapterName,
      subtopicName: CONCEPTS[0]!.name,
    });
    expect(placeOf('ICSE', 'G9', 'Mathematics', '', undefined, 'Byes')).toEqual({
      boardLabel: 'ICSE',
      gradeLabel: '9',
      subjectName: 'Mathematics',
      chapterName: '',
      subtopicName: 'Byes',
    });
  });
});

describe('a bank question back in the editor', () => {
  const row: BankRow = {
    id: 'q1',
    type: 'SHORT_DESC',
    prompt: 'Find the HCF of 12 and 18.',
    maxMarks: 2,
    allocatedSeconds: 180,
    options: null,
    correctOptionIdx: null,
    correctAnswer: '6',
    tipsText: 'L',
    strongHintText: null,
    theoryRef: 'HCF',
    workedExamples: [{ step: 'Solution', explanation: '12 = 2²·3\n18 = 2·3²' }],
    markingScheme: 'M1: prime factors. A1: HCF = 6.',
    commonErrors: ['gives the LCM'],
    videoRef: 'https://www.youtube.com/results?search_query=hcf',
    videos: [],
    images: [],
    wordLimit: null,
    ownerTenantId: null,
    subtopic: {
      id: 'st2',
      name: 'HCF and LCM',
      topic: { id: 'c1', name: 'Real numbers', unit: { name: 'Number Systems' } },
    },
  };

  it('arrives with every TEAM part written, and no generated video', () => {
    const b = bankQuestionFrom(row);
    expect(b.unitName).toBe('Number Systems');
    expect(b.markingScheme).toEqual([
      { step: 'prime factors', marks: 1 },
      { step: 'HCF = 6', marks: 1 },
    ]);
    expect(b.explanation).toBe('HCF\n1. Solution — 12 = 2²·3 18 = 2·3²');
    expect(b.mistakes).toEqual(['gives the LCM']);
    expect(b.videoRef).toBeNull();
    expect(b.videos).toEqual([]);
    expect(b.authored).toBe(false);
  });
});
