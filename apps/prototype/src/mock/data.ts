/**
 * The prototype's world.
 *
 * Everything here is fabricated, deterministic and built once at module load.
 * Deterministic matters more than it sounds: a demo that reshuffles its numbers
 * on every navigation reads as broken, so the pseudo-random generator below is
 * seeded from the id it is decorating rather than from `Math.random()`.
 *
 * The shapes are the product's own DTOs from `@cwy/config/contracts` wherever
 * one exists, so a screen that renders here renders against the real contract.
 */
import {
  conceptKey,
  curriculumKey,
  isEnabledQuestionType,
  classroomCode,
  classroomName,
  curriculumSlug,
  pickStudentLoginId,
  type AcademicYearDTO,
  type Attempt,
  type BinColor,
  type Board,
  type ClassroomDTO,
  type CurriculumSubjectDTO,
  type Grade,
  type Paper,
  type Question,
  type QuestionResult,
  type QuestionType,
  type SubjectDTO,
  type SubTopicDTO,
} from '@cwy/config/contracts';
import { ASSIST_FIELDS } from '@cwy/core/redaction';
import { SCHOOL_SLUG } from './personas';

// ─────────────────────────── deterministic noise ───────────────────────────

/** FNV-1a over a string, so every number below is a pure function of an id. */
function hash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A stable integer in [min, max] for this seed. */
export function pick(seed: string, min: number, max: number): number {
  return min + (hash(seed) % (max - min + 1));
}

export function pickOne<T>(seed: string, list: readonly T[]): T {
  return list[hash(seed) % list.length];
}

export const BIN_ORDER: BinColor[] = ['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK'];

export const ACADEMIC_YEAR: AcademicYearDTO = {
  id: 'ay_2026_27',
  label: '2026-27',
  slug: curriculumSlug('2026-27'),
  isActive: true,
};

export const ACADEMIC_YEARS: AcademicYearDTO[] = [
  // Published by CWY and open to schools, not yet the year new schools start
  // on — what a principal's "Start 2027-28" moves onto.
  {
    id: 'ay_2027_28',
    label: '2027-28',
    slug: curriculumSlug('2027-28'),
    isActive: false,
    subjectCount: 28,
    schoolCount: 0,
  },
  { ...ACADEMIC_YEAR, subjectCount: 28, schoolCount: 2 },
  {
    id: 'ay_2025_26',
    label: '2025-26',
    slug: curriculumSlug('2025-26'),
    isActive: false,
    subjectCount: 28,
    schoolCount: 0,
  },
];

// ─────────────────────────── the curriculum tree ───────────────────────────

interface ChapterPlan {
  name: string;
  subtopics: string[];
}
interface UnitPlan {
  name: string;
  chapters: ChapterPlan[];
}
interface SubjectPlan {
  name: string;
  units: UnitPlan[];
}

const ch = (name: string, ...subtopics: string[]): ChapterPlan => ({ name, subtopics });

const MATHS_TEN: SubjectPlan = {
  name: 'Mathematics',
  units: [
    {
      name: 'Number systems and algebra',
      chapters: [
        ch('Real numbers', 'Euclid’s division lemma', 'HCF and LCM', 'Irrational numbers'),
        ch('Polynomials', 'Zeroes of a polynomial', 'Division algorithm'),
        ch('Pair of linear equations', 'Graphical method', 'Substitution', 'Word problems'),
        ch('Quadratic equations', 'Factorisation', 'Discriminant and nature of roots'),
      ],
    },
    {
      name: 'Geometry and trigonometry',
      chapters: [
        ch('Triangles', 'Similarity criteria', 'Basic proportionality theorem'),
        ch('Introduction to trigonometry', 'Ratios of standard angles', 'Identities'),
        ch('Some applications of trigonometry', 'Heights and distances'),
        ch('Circles', 'Tangent properties', 'Number of tangents'),
      ],
    },
    {
      name: 'Mensuration and statistics',
      chapters: [
        ch('Surface areas and volumes', 'Combination of solids', 'Frustum of a cone'),
        ch('Statistics', 'Mean of grouped data', 'Median and mode', 'Ogive'),
        ch('Probability', 'Simple events', 'Deck and dice problems'),
      ],
    },
  ],
};

const SCIENCE_TEN: SubjectPlan = {
  name: 'Science',
  units: [
    {
      name: 'Chemistry',
      chapters: [
        ch('Chemical reactions and equations', 'Balancing equations', 'Types of reactions'),
        ch('Acids, bases and salts', 'pH scale', 'Salts of everyday use'),
        ch('Metals and non-metals', 'Reactivity series', 'Corrosion'),
      ],
    },
    {
      name: 'Physics',
      chapters: [
        ch('Light — reflection and refraction', 'Mirror formula', 'Refractive index'),
        ch('Electricity', 'Ohm’s law', 'Resistors in series and parallel', 'Heating effect'),
        ch('Magnetic effects of current', 'Right-hand rule', 'Electric motor'),
      ],
    },
    {
      name: 'Biology',
      chapters: [
        ch('Life processes', 'Nutrition', 'Respiration', 'Transportation'),
        ch('Heredity and evolution', 'Mendel’s laws', 'Sex determination'),
      ],
    },
  ],
};

const ENGLISH_TEN: SubjectPlan = {
  name: 'English',
  units: [
    {
      name: 'Reading and writing',
      chapters: [
        ch('Reading comprehension', 'Factual passages', 'Discursive passages'),
        ch('Writing skills', 'Formal letter', 'Analytical paragraph'),
      ],
    },
    {
      name: 'Literature',
      chapters: [
        ch('First Flight — prose', 'A Letter to God', 'Nelson Mandela'),
        ch('First Flight — poetry', 'Dust of Snow', 'Fire and Ice'),
      ],
    },
  ],
};

const SOCIAL_TEN: SubjectPlan = {
  name: 'Social Science',
  units: [
    {
      name: 'History and civics',
      chapters: [
        // Ids are positional: anything added goes at the END of its list, or
        // every id after it shifts and stored papers lose their tags.
        ch(
          'Nationalism in India',
          'Non-cooperation movement',
          'Civil disobedience',
          'Rowlatt Act and Jallianwala Bagh',
        ),
        ch('Federalism', 'Division of powers', 'Decentralisation in India'),
        ch('The rise of nationalism in Europe', 'The French Revolution and the idea of the nation'),
      ],
    },
    {
      name: 'Geography and economics',
      chapters: [
        ch('Resources and development', 'Land resources', 'Soil types'),
        ch('Sectors of the Indian economy', 'Primary to tertiary', 'Organised and unorganised'),
      ],
    },
  ],
};

const PHYSICS_TWELVE: SubjectPlan = {
  name: 'Physics',
  units: [
    {
      name: 'Electrostatics and current',
      chapters: [
        ch('Electric charges and fields', 'Coulomb’s law', 'Gauss’s law'),
        ch('Electrostatic potential', 'Equipotential surfaces', 'Capacitors in combination'),
        ch('Current electricity', 'Drift velocity', 'Kirchhoff’s rules', 'Potentiometer'),
      ],
    },
    {
      name: 'Optics and modern physics',
      chapters: [
        ch('Ray optics', 'Lens maker’s formula', 'Total internal reflection'),
        ch('Wave optics', 'Young’s double slit', 'Diffraction at a single slit'),
        ch('Dual nature of matter', 'Photoelectric effect', 'de Broglie wavelength'),
      ],
    },
  ],
};

const CHEMISTRY_TWELVE: SubjectPlan = {
  name: 'Chemistry',
  units: [
    {
      name: 'Physical chemistry',
      chapters: [
        ch('Solutions', 'Raoult’s law', 'Colligative properties'),
        ch('Electrochemistry', 'Nernst equation', 'Conductance'),
        ch('Chemical kinetics', 'Order of reaction', 'Arrhenius equation'),
      ],
    },
    {
      name: 'Organic chemistry',
      chapters: [
        ch('Haloalkanes and haloarenes', 'SN1 and SN2', 'Elimination reactions'),
        ch('Aldehydes, ketones and acids', 'Nucleophilic addition', 'Named reactions'),
      ],
    },
  ],
};

const MATHS_TWELVE: SubjectPlan = {
  name: 'Mathematics',
  units: [
    {
      name: 'Calculus',
      chapters: [
        ch('Continuity and differentiability', 'Chain rule', 'Logarithmic differentiation'),
        ch('Applications of derivatives', 'Maxima and minima', 'Rate of change'),
        ch('Integrals', 'Partial fractions', 'Definite integrals as limit of a sum'),
      ],
    },
    {
      name: 'Vectors and probability',
      chapters: [
        ch('Vector algebra', 'Scalar product', 'Vector product'),
        ch('Probability', 'Conditional probability', 'Bayes’ theorem'),
      ],
    },
  ],
};

const BIOLOGY_TWELVE: SubjectPlan = {
  name: 'Biology',
  units: [
    {
      name: 'Genetics and reproduction',
      chapters: [
        ch('Sexual reproduction in plants', 'Pollination', 'Double fertilisation'),
        ch('Molecular basis of inheritance', 'DNA replication', 'Transcription'),
      ],
    },
    {
      name: 'Biology and human welfare',
      chapters: [ch('Human health and disease', 'Immunity', 'Life-style diseases')],
    },
  ],
};

const PLANS: Record<Grade, SubjectPlan[]> = {
  TEN: [MATHS_TEN, SCIENCE_TEN, ENGLISH_TEN, SOCIAL_TEN],
  TWELVE: [PHYSICS_TWELVE, CHEMISTRY_TWELVE, MATHS_TWELVE, BIOLOGY_TWELVE],
};

export const BOARDS_LIST: readonly Board[] = ['CBSE', 'ICSE'];
export const GRADES_LIST: readonly Grade[] = ['TEN', 'TWELVE'];

const id = (...parts: string[]) => parts.map((p) => curriculumSlug(p)).join('_');

export interface MockSubtopic {
  id: string;
  name: string;
  chapterId: string;
  frequencyCount: number;
}
export interface MockChapter {
  id: string;
  name: string;
  unitId: string;
  subjectId: string;
  subtopics: MockSubtopic[];
}
export interface MockUnit {
  id: string;
  name: string;
  subjectId: string;
  chapters: MockChapter[];
}
export interface MockSubject extends SubjectDTO {
  units: MockUnit[];
}

function buildSubjects(board: Board, grade: Grade): MockSubject[] {
  return PLANS[grade].map((plan, si) => {
    const subjectId = id(board, grade, plan.name);
    const units: MockUnit[] = plan.units.map((unit, ui) => {
      const unitId = `${subjectId}__u${ui + 1}`;
      const chapters: MockChapter[] = unit.chapters.map((chapter, ci) => {
        const chapterId = `${unitId}__c${ci + 1}`;
        return {
          id: chapterId,
          name: chapter.name,
          unitId,
          subjectId,
          subtopics: chapter.subtopics.map((name, sti) => ({
            id: `${chapterId}__s${sti + 1}`,
            name,
            chapterId,
            frequencyCount: pick(`${chapterId}${name}freq`, 1, 14),
          })),
        };
      });
      return { id: unitId, name: unit.name, subjectId, chapters };
    });
    return {
      id: subjectId,
      name: plan.name,
      board,
      grade,
      languageCode: si === 2 && grade === 'TEN' ? 'en' : undefined,
      units,
    };
  });
}

/** Every subject in every scope, keyed `${board}:${grade}`. */
export const SUBJECTS_BY_SCOPE = new Map<string, MockSubject[]>();
for (const board of BOARDS_LIST) {
  for (const grade of GRADES_LIST) {
    SUBJECTS_BY_SCOPE.set(`${board}:${grade}`, buildSubjects(board, grade));
  }
}

export const ALL_SUBJECTS: MockSubject[] = [...SUBJECTS_BY_SCOPE.values()].flat();

export function subjectsFor(board?: string | null, grade?: string | null): MockSubject[] {
  if (!board || !grade) return ALL_SUBJECTS;
  return SUBJECTS_BY_SCOPE.get(`${board}:${grade}`) ?? [];
}

export const ALL_UNITS: MockUnit[] = ALL_SUBJECTS.flatMap((s) => s.units);
export const ALL_CHAPTERS: MockChapter[] = ALL_UNITS.flatMap((u) => u.chapters);
export const ALL_SUBTOPICS: MockSubtopic[] = ALL_CHAPTERS.flatMap((c) => c.subtopics);

/**
 * A watchable link for a sub-topic.
 *
 * The prototype has no video repository — that is `[backend]`, and pretending
 * otherwise would demo a library nobody has built. What it can honestly do is
 * send a teacher somewhere real: a search, scoped to the exact sub-topic, on a
 * full absolute URL.
 *
 * It replaced a bare id (`dQw4w9WgXcQ`) which every "Watch" link resolved
 * RELATIVE to the app and 404'd, and which was the same joke video on all 500
 * questions. A search URL at least differs per topic and opens something.
 */
export function videoSearchFor(
  subjectName: string,
  chapterName: string,
  subtopicName: string,
): string {
  const q = `${subtopicName} ${chapterName} ${subjectName} class 10 explained`;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
}

export const subjectById = new Map(ALL_SUBJECTS.map((s) => [s.id, s]));
export const chapterById = new Map(ALL_CHAPTERS.map((c) => [c.id, c]));
export const subtopicById = new Map(ALL_SUBTOPICS.map((s) => [s.id, s]));

export function scopeOf(subjectId: string): { board: Board; grade: Grade } {
  const subject = subjectById.get(subjectId);
  return { board: subject?.board ?? 'CBSE', grade: subject?.grade ?? 'TEN' };
}

/** The `key` / `conceptKey` pair every curriculum node carries. */
function keyed(
  board: Board,
  grade: Grade,
  path: { subject?: string; unit?: string; chapter?: string; subtopic?: string },
) {
  return {
    key: curriculumKey({ board, grade, yearSlug: ACADEMIC_YEAR.slug, ...path }),
    conceptKey: conceptKey({ board, grade, ...path }),
  };
}

/** `GET /curriculum/tree` for one scope. */
export function curriculumSubjects(board: Board, grade: Grade): CurriculumSubjectDTO[] {
  return subjectsFor(board, grade).map((subject, si) => ({
    id: subject.id,
    name: subject.name,
    slug: curriculumSlug(subject.name),
    order: si + 1,
    ...keyed(board, grade, { subject: curriculumSlug(subject.name) }),
    units: subject.units.map((unit, ui) => ({
      id: unit.id,
      name: unit.name,
      slug: curriculumSlug(unit.name),
      order: ui + 1,
      ...keyed(board, grade, {
        subject: curriculumSlug(subject.name),
        unit: curriculumSlug(unit.name),
      }),
      chapters: unit.chapters.map((chapter, ci) => ({
        id: chapter.id,
        name: chapter.name,
        slug: curriculumSlug(chapter.name),
        order: ci + 1,
        subtopicCount: chapter.subtopics.length,
        ...keyed(board, grade, {
          subject: curriculumSlug(subject.name),
          unit: curriculumSlug(unit.name),
          chapter: curriculumSlug(chapter.name),
        }),
      })),
    })),
  }));
}

export function subtopicDTOs(chapterId: string): SubTopicDTO[] {
  const chapter = chapterById.get(chapterId);
  if (!chapter) return [];
  const subject = subjectById.get(chapter.subjectId)!;
  const unit = subject.units.find((u) => u.id === chapter.unitId)!;
  return chapter.subtopics.map((st, i) => ({
    id: st.id,
    name: st.name,
    slug: curriculumSlug(st.name),
    order: i + 1,
    ...keyed(subject.board, subject.grade, {
      subject: curriculumSlug(subject.name),
      unit: curriculumSlug(unit.name),
      chapter: curriculumSlug(chapter.name),
      subtopic: curriculumSlug(st.name),
    }),
  }));
}

// ─────────────────────────── the question bank ───────────────────────────

const QUESTION_TYPES: QuestionType[] = ['MCQ', 'SHORT_DESC', 'MEDIUM_DESC', 'LONG_DESC'];

const STEMS: Record<QuestionType, string> = {
  MCQ: 'Which of the following is true about %s?',
  SHORT_DESC: 'Define %s and give one example.',
  MEDIUM_DESC: 'Explain %s with a labelled diagram where relevant.',
  LONG_DESC: 'Derive the result for %s and state the assumptions you make.',
  AUDIO: 'Read aloud and explain %s.',
};

const MARKS: Record<QuestionType, number> = {
  MCQ: 1,
  SHORT_DESC: 2,
  MEDIUM_DESC: 3,
  LONG_DESC: 5,
  AUDIO: 2,
};

export interface MockQuestion extends Question {
  correctOptionIdx?: number;
  correctAnswer: string;
  frequencyCount: number;
  workedExamples: { step: string; explanation: string }[];
  commonErrors: { description: string; frequency: number }[];
  /**
   * Where the marks are, step by step — the client's "expected standard".
   *
   * `markingScheme` exists in the schema, feeds the AI grading prompt, and is
   * **redacted from every client payload** in the product, which is why it was
   * missing here entirely. It is safe on this surface for one reason: the class
   * report is a TEACHER's document, read after the paper is closed. It must
   * never be handed to a student mid-paper — that is an answer key.
   */
  markingScheme: { step: string; marks: number }[];
  tags: string[];
}

/**
 * Split a question's marks across three steps of work.
 *
 * Whole marks, adding back to `maxMarks` exactly, with the remainder going to
 * the step that carries the method — a scheme whose parts do not total the
 * question is the first thing a teacher spots. A half-mark question the
 * teacher sets in the editor is one step worth exactly that.
 */
export function markingSchemeFor(
  subtopicName: string,
  maxMarks: number,
): { step: string; marks: number }[] {
  const topic = subtopicName.toLowerCase();
  if (maxMarks <= 1) {
    return [{ step: `Correct answer, with ${topic} identified`, marks: maxMarks }];
  }
  const closing = Math.max(1, Math.floor(maxMarks / 3));
  const opening = Math.max(1, Math.floor(maxMarks / 3));
  return [
    { step: `States the definition of ${topic}`, marks: opening },
    {
      step: 'Applies it to the given data — this is where the marks go',
      marks: maxMarks - opening - closing,
    },
    { step: 'Closes with the result, units stated', marks: closing },
  ].filter((r) => r.marks > 0);
}

function buildQuestion(subtopic: MockSubtopic, index: number): MockQuestion {
  const chapter = chapterById.get(subtopic.chapterId)!;
  const subject = subjectById.get(chapter.subjectId)!;
  const qid = `q_${subtopic.id}_${index}`;
  // Every sub-topic's first question is an MCQ: papers carry MCQs only, and a
  // rolled type left whole subjects (English, once) with none — every one of
  // their papers empty. The second stays rolled, so the bank still holds the
  // written questions a teacher sees marked "not offered".
  const type =
    index === 1 ? 'MCQ' : QUESTION_TYPES[pick(`${qid}type`, 0, QUESTION_TYPES.length - 1)];
  const isMcq = type === 'MCQ';
  return {
    id: qid,
    subtopicId: subtopic.id,
    board: subject.board,
    grade: subject.grade,
    type,
    allocatedSeconds: MARKS[type] * 60,
    maxMarks: MARKS[type],
    text: STEMS[type].replace('%s', subtopic.name.toLowerCase()),
    options: isMcq
      ? [
          `It follows directly from ${subtopic.name.toLowerCase()}`,
          'It holds only for positive integers',
          'It is independent of the given data',
          'None of the above',
        ]
      : undefined,
    correctOptionIdx: isMcq ? pick(`${qid}ans`, 0, 3) : undefined,
    correctAnswer: isMcq
      ? 'Option A'
      : `A complete answer states the definition of ${subtopic.name.toLowerCase()}, applies it to the given data, and closes with the result.`,
    tipsText: `Start from the definition of ${subtopic.name.toLowerCase()} before substituting any numbers.`,
    strongHintText: `Write down what is given and what is asked. The step students miss here is the unit conversion, then apply ${subtopic.name.toLowerCase()} directly.`,
    theoryRef: `${subject.name} · ${chapter.name} · ${subtopic.name}`,
    videoRef: videoSearchFor(subject.name, chapter.name, subtopic.name),
    topicName: chapter.name,
    subtopicName: subtopic.name,
    frequencyCount: subtopic.frequencyCount,
    workedExamples: [
      { step: 'Read the given', explanation: 'List every quantity the question hands you.' },
      {
        step: 'Choose the relation',
        explanation: `${subtopic.name} is the relation that connects them.`,
      },
      { step: 'Substitute and solve', explanation: 'Keep units consistent throughout.' },
    ],
    markingScheme: markingSchemeFor(subtopic.name, MARKS[type]),
    commonErrors: [
      { description: 'Skipped the unit conversion', frequency: pick(`${qid}e1`, 3, 19) },
      {
        description: 'Used the formula without checking the condition',
        frequency: pick(`${qid}e2`, 2, 14),
      },
    ],
    tags: [curriculumSlug(chapter.name), curriculumSlug(subtopic.name)],
  };
}

export const ALL_QUESTIONS: MockQuestion[] = ALL_SUBTOPICS.flatMap((st) => [
  buildQuestion(st, 1),
  buildQuestion(st, 2),
]);

export const questionById = new Map(ALL_QUESTIONS.map((q) => [q.id, q]));

export function questionsForScope(board: Board, grade: Grade): MockQuestion[] {
  return ALL_QUESTIONS.filter((q) => q.board === board && q.grade === grade);
}

/**
 * A question as a student may receive it: no answer key, and none of the
 * learning support the attempt ladder is meant to unlock.
 *
 * Every caller mirrors a product route that uses `stripQuestionForExam` (exam,
 * practice, scaffold), so this strips the product's own `ASSIST_FIELDS` rather
 * than a list of its own. It used to keep five of them — hints, theory, video
 * and `markingScheme` — so every paper shipped its hints up front and, from the
 * day the scheme was mocked, the marking scheme to a student mid-paper.
 */
export function stripQuestion(q: MockQuestion): Question {
  const { correctOptionIdx: _idx, correctAnswer: _ans, frequencyCount: _f, tags: _t, ...rest } = q;
  const safe: Record<string, unknown> = { ...rest };
  for (const field of ASSIST_FIELDS) delete safe[field];
  return safe as unknown as Question;
}

// ─────────────────────────── papers ───────────────────────────

export interface MockPaper extends Paper {
  examYear: number | null;
  source: 'pyq' | 'teacher' | 'challenge' | 'diagnostic';
  subjectName: string;
  createdAt: string;
  classroomId: string | null;
}

function buildPaper(args: {
  suffix: string;
  title: string;
  subject: MockSubject;
  examYear: number | null;
  source: MockPaper['source'];
  count: number;
  mode: Paper['mode'];
  createdAt: string;
  classroomId?: string | null;
}): MockPaper {
  // A paper carries only what papers may (MCQ, for now) — the product's own
  // rule, applied where papers are built, as the seed applies it. The bank
  // keeps every type.
  const pool = ALL_QUESTIONS.filter(
    (q) =>
      isEnabledQuestionType(q.type) &&
      args.subject.units.some((u) =>
        u.chapters.some((c) => c.subtopics.some((s) => s.id === q.subtopicId)),
      ),
  );
  const questions = pool.slice(0, args.count);
  return {
    id: `paper_${args.subject.id}_${args.suffix}`,
    title: args.title,
    subjectId: args.subject.id,
    subjectName: args.subject.name,
    board: args.subject.board,
    grade: args.subject.grade,
    questionIds: questions.map((q) => q.id),
    totalMarks: questions.reduce((sum, q) => sum + q.maxMarks, 0),
    totalSeconds: questions.reduce((sum, q) => sum + q.allocatedSeconds, 0),
    timerMode: args.mode === 'EXAM' ? 'ENFORCED' : 'ADVISORY',
    mode: args.mode,
    examYear: args.examYear,
    source: args.source,
    createdAt: args.createdAt,
    classroomId: args.classroomId ?? null,
  };
}

export const ALL_PAPERS: MockPaper[] = ALL_SUBJECTS.flatMap((subject) => [
  buildPaper({
    suffix: 'pyq2025',
    title: `${subject.name} — board paper 2025`,
    subject,
    examYear: 2025,
    source: 'pyq',
    count: 12,
    mode: 'EXAM',
    createdAt: '2026-04-02T04:30:00.000Z',
  }),
  buildPaper({
    suffix: 'pyq2024',
    title: `${subject.name} — board paper 2024`,
    subject,
    examYear: 2024,
    source: 'pyq',
    count: 12,
    mode: 'EXAM',
    createdAt: '2026-04-02T04:30:00.000Z',
  }),
  buildPaper({
    suffix: 'pyq2023',
    title: `${subject.name} — board paper 2023`,
    subject,
    examYear: 2023,
    source: 'pyq',
    count: 10,
    mode: 'EXAM',
    createdAt: '2026-04-02T04:30:00.000Z',
  }),
  buildPaper({
    suffix: 'mini',
    title: `${subject.name} — 20-minute mini test`,
    subject,
    examYear: null,
    source: 'challenge',
    count: 6,
    mode: 'MINI_TEST',
    createdAt: '2026-07-19T06:00:00.000Z',
  }),
  buildPaper({
    suffix: 'teacher1',
    title: `${subject.name} — unit test 2 (class)`,
    subject,
    examYear: null,
    source: 'teacher',
    count: 8,
    mode: 'EXAM',
    createdAt: '2026-08-11T05:15:00.000Z',
    classroomId: 'class_cbse_10_a',
  }),
]);

export const paperById = new Map(ALL_PAPERS.map((p) => [p.id, p]));

/**
 * Papers a teacher published in the prototype.
 *
 * Kept out of `ALL_PAPERS` on purpose: the teacher's own list is cut from
 * `papersFor(…, 'teacher')`, so a published paper in there would come back as
 * a second, seeded copy of itself. Registered in `paperById` and `questionById`
 * instead, which is everywhere an exam, a session or a report reads.
 */
export const PUBLISHED_PAPERS: MockPaper[] = [];

/** Make a published paper sittable. Idempotent — a re-publish replaces, never duplicates. */
export function registerPaper(paper: MockPaper, questions: MockQuestion[]): void {
  for (const q of questions) questionById.set(q.id, q);
  paperById.set(paper.id, paper);
  const at = PUBLISHED_PAPERS.findIndex((p) => p.id === paper.id);
  if (at === -1) PUBLISHED_PAPERS.unshift(paper);
  else PUBLISHED_PAPERS[at] = paper;
}

/** The paper `/start` and the dashboard's "take a paper" button both open. */
export const REFERENCE_PAPER = ALL_PAPERS.find((p) => p.id.includes('mathematics_pyq2025'))!;

export function papersFor(board: string, grade: string, source?: MockPaper['source']): MockPaper[] {
  return ALL_PAPERS.filter(
    (p) => p.board === board && p.grade === grade && (!source || p.source === source),
  );
}

// ─────────────────────────── people ───────────────────────────

const FIRST_NAMES = [
  'Aarav',
  'Ananya',
  'Ishaan',
  'Diya',
  'Vihaan',
  'Meera',
  'Kabir',
  'Saanvi',
  'Arjun',
  'Aditi',
  'Rohan',
  'Nitya',
  'Dhruv',
  'Kavya',
  'Reyansh',
  'Anika',
  'Yash',
  'Tara',
  'Neel',
  'Rhea',
  'Aryan',
  'Myra',
  'Vivaan',
  'Sara',
  'Aditya',
  'Pari',
  'Kian',
  'Zoya',
];
const LAST_NAMES = [
  'Sharma',
  'Verma',
  'Nair',
  'Iyer',
  'Reddy',
  'Gupta',
  'Khan',
  'Bose',
  'Menon',
  'Rao',
];

export interface MockStudent {
  id: string;
  membershipId: string;
  name: string;
  rollNumber: string;
  admissionNumber: string;
  classroomId: string;
  board: Board;
  grade: Grade;
  section: string;
  /** Generated by the product's own generator — what the student types. */
  loginId: string;
}

/**
 * Every sign-in ID issued so far in the mock school, normalized. Shared with the
 * handlers, so a student added in the prototype clashes with these exactly as
 * one added to a real school would.
 */
export const ISSUED_LOGIN_IDS = new Set<string>();

/** Issue a sign-in ID through the SAME generator the API uses — never a copy. */
export function issueLoginId(input: {
  name: string;
  rollNumber: string;
  grade: Grade;
  section: string | null;
}): string {
  const loginId = pickStudentLoginId({ ...input, schoolSlug: SCHOOL_SLUG }, (id) =>
    ISSUED_LOGIN_IDS.has(id),
  );
  ISSUED_LOGIN_IDS.add(loginId);
  return loginId;
}

export const STUDENTS: MockStudent[] = FIRST_NAMES.map((first, i) => {
  const name = `${first} ${LAST_NAMES[i % LAST_NAMES.length]}`;
  const section = i < 20 ? 'A' : 'B';
  const rollNumber = String(i + 1).padStart(2, '0');
  return {
    id: i === 2 ? 'user_school_student' : `student_${i + 1}`,
    membershipId: `mem_student_${i + 1}`,
    name,
    rollNumber,
    admissionNumber: `DPS/2026/${1200 + i}`,
    classroomId: i < 20 ? 'class_cbse_10_a' : 'class_cbse_10_b',
    board: 'CBSE',
    grade: 'TEN',
    section,
    loginId: issueLoginId({ name, rollNumber, grade: 'TEN', section }),
  };
});

export const studentById = new Map(STUDENTS.map((s) => [s.id, s]));

export interface MockStaff {
  userId: string;
  membershipId: string;
  name: string;
  email: string;
  role: 'SCHOOL_ADMIN' | 'TEACHER' | 'COUNSELLOR';
  subjects: string[];
  joinedAt: string;
  classroomCount: number;
  pendingPasswordChange: boolean;
  /** Added by CWY — nobody inside the school can suspend, re-role or reset them. */
  provisionedByPlatform?: boolean;
  status?: 'ACTIVE' | 'SUSPENDED' | 'LEFT';
}

export const STAFF: MockStaff[] = [
  {
    userId: 'user_school_admin',
    membershipId: 'mem_school_admin',
    name: 'Rakesh Menon',
    email: 'principal@dpsrkp.edu.in',
    role: 'SCHOOL_ADMIN',
    subjects: [],
    joinedAt: '2026-04-01T04:00:00.000Z',
    classroomCount: 0,
    pendingPasswordChange: false,
    // The school's first admin, created by CWY with the school.
    provisionedByPlatform: true,
  },
  {
    userId: 'user_school_teacher',
    membershipId: 'mem_school_teacher',
    name: 'Priya Nair',
    email: 'priya.nair@dpsrkp.edu.in',
    role: 'TEACHER',
    subjects: ['Mathematics'],
    joinedAt: '2026-04-03T04:00:00.000Z',
    classroomCount: 2,
    pendingPasswordChange: false,
  },
  {
    userId: 'user_teacher_2',
    membershipId: 'mem_teacher_2',
    name: 'Sunil Kulkarni',
    email: 'sunil.k@dpsrkp.edu.in',
    role: 'TEACHER',
    subjects: ['Science'],
    joinedAt: '2026-04-03T04:00:00.000Z',
    classroomCount: 3,
    pendingPasswordChange: false,
  },
  {
    userId: 'user_teacher_3',
    membershipId: 'mem_teacher_3',
    name: 'Fatima Sheikh',
    email: 'fatima.s@dpsrkp.edu.in',
    role: 'TEACHER',
    subjects: ['English'],
    joinedAt: '2026-04-05T04:00:00.000Z',
    classroomCount: 2,
    pendingPasswordChange: true,
  },
  {
    userId: 'user_teacher_4',
    membershipId: 'mem_teacher_4',
    name: 'Harpreet Singh',
    email: 'harpreet.s@dpsrkp.edu.in',
    role: 'TEACHER',
    subjects: ['Social Science'],
    joinedAt: '2026-04-05T04:00:00.000Z',
    classroomCount: 1,
    pendingPasswordChange: false,
  },
  {
    userId: 'user_counsellor',
    membershipId: 'mem_counsellor',
    name: 'Leela Krishnan',
    email: 'leela.k@dpsrkp.edu.in',
    role: 'COUNSELLOR',
    subjects: [],
    joinedAt: '2026-04-10T04:00:00.000Z',
    classroomCount: 0,
    pendingPasswordChange: false,
  },
];

// ─────────────────────────── classrooms ───────────────────────────

function classroom(args: {
  id: string;
  board: Board;
  grade: Grade;
  section: string;
  teachers: { staff: MockStaff; subject: MockSubject; unitId?: string | null }[];
}): ClassroomDTO {
  return {
    id: args.id,
    code: classroomCode(args.board, args.grade, args.section),
    name: classroomName(args.board, args.grade, args.section),
    board: args.board,
    grade: args.grade,
    section: args.section,
    academicYear: { id: ACADEMIC_YEAR.id, label: ACADEMIC_YEAR.label },
    studentCount: STUDENTS.filter((s) => s.classroomId === args.id).length,
    teacherCount: args.teachers.length,
    scope: args.teachers.map((t) => ({
      membershipId: t.staff.membershipId,
      teacherName: t.staff.name,
      subjectId: t.subject.id,
      subjectName: t.subject.name,
      unitId: t.unitId ?? null,
      unitName: t.unitId ? (ALL_UNITS.find((u) => u.id === t.unitId)?.name ?? null) : null,
    })),
    // CLASS_TEACHER_OF (below) is the mock's one record of who looks after a
    // room; the handlers fill this from it on every read, so a change made in
    // the prototype shows everywhere at once.
    classTeacher: null,
  };
}

const cbse10 = subjectsFor('CBSE', 'TEN');
const cbse12 = subjectsFor('CBSE', 'TWELVE');
const subjectNamed = (list: MockSubject[], name: string) => list.find((s) => s.name === name)!;

export const CLASSROOMS: ClassroomDTO[] = [
  classroom({
    id: 'class_cbse_10_a',
    board: 'CBSE',
    grade: 'TEN',
    section: 'A',
    teachers: [
      { staff: STAFF[1], subject: subjectNamed(cbse10, 'Mathematics') },
      { staff: STAFF[2], subject: subjectNamed(cbse10, 'Science') },
      { staff: STAFF[3], subject: subjectNamed(cbse10, 'English') },
      { staff: STAFF[4], subject: subjectNamed(cbse10, 'Social Science') },
    ],
  }),
  classroom({
    id: 'class_cbse_10_b',
    board: 'CBSE',
    grade: 'TEN',
    section: 'B',
    teachers: [
      { staff: STAFF[1], subject: subjectNamed(cbse10, 'Mathematics') },
      { staff: STAFF[4], subject: subjectNamed(cbse10, 'Social Science') },
    ],
  }),
  classroom({
    id: 'class_cbse_12_a',
    board: 'CBSE',
    grade: 'TWELVE',
    section: 'A',
    teachers: [{ staff: STAFF[2], subject: subjectNamed(cbse12, 'Physics') }],
  }),
];

/**
 * The class teacher, per classroom.
 *
 * Not a role — a person holds exactly one role per workspace and both of these
 * people are TEACHER. It is a relationship to ONE classroom, which is why it is
 * keyed by classroom rather than kept on the staff record: Priya Nair is the
 * class teacher of 10-A and merely the Mathematics teacher of 10-B, and those
 * two facts have to be able to disagree.
 */
export const CLASS_TEACHER_OF: Record<string, string> = {
  class_cbse_10_a: 'mem_school_teacher', // Priya Nair
  class_cbse_10_b: 'mem_teacher_4', // Harpreet Singh
  class_cbse_12_a: 'mem_teacher_2', // Sunil Kulkarni
};

/**
 * Which subjects this teacher may read reports for, in this board and grade.
 *
 * A class teacher answers for the whole class — at a PTM they are asked about
 * every subject, so a report they cannot open is a conversation they cannot
 * have. A subject teacher reads their own subjects and nothing else: another
 * subject's marks are not theirs to act on.
 *
 * Computed per classroom, never school-wide. Being the class teacher of 10-A
 * says nothing about 10-B, where the same person may hold one subject or none.
 */
export function readableSubjectIds(
  membershipId: string | null | undefined,
  board: Board,
  grade: Grade,
): Set<string> {
  const subjectIds = new Set<string>();
  if (!membershipId) return subjectIds;

  for (const room of CLASSROOMS) {
    if (room.board !== board || room.grade !== grade) continue;
    const isClassTeacher = CLASS_TEACHER_OF[room.id] === membershipId;
    for (const entry of room.scope) {
      if (isClassTeacher || entry.membershipId === membershipId) subjectIds.add(entry.subjectId);
    }
  }
  return subjectIds;
}

/** Is this teacher the class teacher of any room in this scope? */
export function classTeacherRooms(
  membershipId: string | null | undefined,
  board: Board,
  grade: Grade,
): ClassroomDTO[] {
  if (!membershipId) return [];
  return CLASSROOMS.filter(
    (room) =>
      room.board === board && room.grade === grade && CLASS_TEACHER_OF[room.id] === membershipId,
  );
}

// ─────────────────────────── every school the mock runs ───────────────────────────

/**
 * One school's console data — what `/tenant-admin/*` answers for.
 *
 * The product resolves which school from the URL (a school's own console) or
 * from the slug platform support sends (Schools → Manage). The mock once
 * answered Delhi Public School for both, so managing any other school showed
 * DPS's roster under its name. Each school is its own record now; the handlers
 * pick one per request (`school()` in handlers.ts).
 */
export interface MockSchool {
  slug: string;
  name: string;
  classrooms: ClassroomDTO[];
  students: MockStudent[];
  staff: MockStaff[];
  /** Classroom id → the class teacher's membership id. */
  classTeacherOf: Record<string, string>;
}

/** The school the personas belong to: the same arrays every other mock reads. */
export const DPS_SCHOOL: MockSchool = {
  slug: SCHOOL_SLUG,
  name: 'Delhi Public School, R. K. Puram',
  classrooms: CLASSROOMS,
  students: STUDENTS,
  staff: STAFF,
  classTeacherOf: CLASS_TEACHER_OF,
};

const NPS_SLUG = 'nps-indiranagar';
const NPS_ISSUED = new Set<string>();

/** A second, smaller school — so Manage on it shows ITS people, not DPS's. */
function npsSchool(): MockSchool {
  const staff: MockStaff[] = [
    {
      userId: 'user_nps_admin',
      membershipId: 'mem_nps_admin',
      name: 'Kavitha Rao',
      email: 'principal@npsindiranagar.edu.in',
      role: 'SCHOOL_ADMIN',
      subjects: [],
      joinedAt: '2026-05-14T04:00:00.000Z',
      classroomCount: 0,
      pendingPasswordChange: false,
      provisionedByPlatform: true,
    },
    {
      userId: 'user_nps_teacher',
      membershipId: 'mem_nps_teacher',
      name: 'Arjun Hegde',
      email: 'arjun.hegde@npsindiranagar.edu.in',
      role: 'TEACHER',
      subjects: ['Mathematics'],
      joinedAt: '2026-05-16T04:00:00.000Z',
      classroomCount: 1,
      pendingPasswordChange: false,
    },
  ];
  const maths = cbse10.find((s) => s.name === 'Mathematics')!;
  const room = (section: string): ClassroomDTO => ({
    id: `class_nps_10_${section.toLowerCase()}`,
    code: classroomCode('CBSE', 'TEN', section),
    name: classroomName('CBSE', 'TEN', section),
    board: 'CBSE',
    grade: 'TEN',
    section,
    academicYear: { id: ACADEMIC_YEAR.id, label: ACADEMIC_YEAR.label },
    studentCount: 0,
    teacherCount: section === 'A' ? 1 : 0,
    scope:
      section === 'A'
        ? [
            {
              membershipId: 'mem_nps_teacher',
              teacherName: 'Arjun Hegde',
              subjectId: maths.id,
              subjectName: maths.name,
              unitId: null,
              unitName: null,
            },
          ]
        : [],
    classTeacher: null,
  });
  const classrooms = [room('A'), room('B')];
  const names = ['Ananya Kulkarni', 'Rohan Shetty', 'Meghana Gowda', 'Vikram Bhat', 'Sneha Pai'];
  const students: MockStudent[] = names.map((name, i) => {
    const section = i < 3 ? 'A' : 'B';
    const rollNumber = String((i % 3) + 1).padStart(2, '0');
    const loginId = pickStudentLoginId(
      { name, rollNumber, grade: 'TEN', section, schoolSlug: NPS_SLUG },
      (id) => NPS_ISSUED.has(id),
    );
    NPS_ISSUED.add(loginId);
    return {
      id: `student_nps_${i + 1}`,
      membershipId: `mem_student_nps_${i + 1}`,
      name,
      rollNumber,
      admissionNumber: `NPS/2026/${300 + i}`,
      classroomId: `class_nps_10_${section.toLowerCase()}`,
      board: 'CBSE',
      grade: 'TEN',
      section,
      loginId,
    };
  });
  for (const classroom of classrooms) {
    classroom.studentCount = students.filter((s) => s.classroomId === classroom.id).length;
  }
  return {
    slug: NPS_SLUG,
    name: 'National Public School, Indiranagar',
    classrooms,
    students,
    staff,
    classTeacherOf: { class_nps_10_a: 'mem_nps_teacher' },
  };
}

export const NPS_SCHOOL: MockSchool = npsSchool();

/** Every school with console data. Any other slug gets an honest empty one. */
export const MOCK_SCHOOLS: MockSchool[] = [DPS_SCHOOL, NPS_SCHOOL];

// ───────────────────── one student's assessment history ─────────────────────

/**
 * How a child stands on one chapter: it is not the same for every chapter.
 *
 * This is the difference between a demo and noise. A flat pick across the five
 * bands gave every child the same 20% chance of every band on every question,
 * which reads plausibly on ONE paper and falls apart the moment anything looks
 * across papers: every child averaged 59-67%, every child had every topic come
 * back in every paper, and "students needing most attention" listed the whole
 * class with every chapter against each name. There was no signal to find,
 * because none had been put there.
 *
 * So each child gets a couple of chapters they are genuinely shaky on and a
 * few they are strong on, derived from their id — deterministic, like
 * everything else in this mock, and the same on every reload.
 */
type ChapterStanding = 'SHAKY' | 'STEADY' | 'STRONG';

function standingOn(studentId: string, chapterId: string): ChapterStanding {
  const roll = hash(`${studentId}~${chapterId}~standing`) % 10;
  if (roll < 2) return 'SHAKY';
  if (roll < 7) return 'STEADY';
  return 'STRONG';
}

/** Band odds per standing, in `BIN_ORDER` — Green, Purple, Blue, Orange, Pink. */
const BAND_ODDS: Record<ChapterStanding, number[]> = {
  SHAKY: [5, 10, 20, 35, 30],
  STEADY: [20, 20, 20, 20, 20],
  STRONG: [40, 25, 20, 10, 5],
};

/** The bin a given student/question pair settled in — stable, not random. */
export function binFor(studentId: string, questionId: string): BinColor {
  // A paper a teacher published here is read from what the student actually
  // did — callers ask `answeredQuestion` first, so Pink is only a fallback.
  const live = livePaperOf(questionId);
  if (live) return liveResultOn(studentId, live, questionId)?.finalBin ?? 'PINK';
  const question = questionById.get(questionId);
  const subtopic = question ? subtopicById.get(question.subtopicId) : undefined;
  // A question whose chapter cannot be resolved keeps the old flat behaviour
  // rather than silently favouring Green.
  if (!subtopic) return BIN_ORDER[pick(`${studentId}:${questionId}`, 0, BIN_ORDER.length - 1)];

  const odds = BAND_ODDS[standingOn(studentId, subtopic.chapterId)];
  const total = odds.reduce((sum, w) => sum + w, 0);
  let roll = hash(`${studentId}:${questionId}`) % total;
  for (let i = 0; i < odds.length; i += 1) {
    if (roll < odds[i]) return BIN_ORDER[i];
    roll -= odds[i];
  }
  return BIN_ORDER[BIN_ORDER.length - 1];
}

export const BIN_MARK_FRACTION: Record<BinColor, number> = {
  GREEN: 1,
  PURPLE: 1,
  BLUE: 0.5,
  ORANGE: 0.25,
  PINK: 0,
};

export const BIN_ATTEMPTS: Record<BinColor, number> = {
  GREEN: 1,
  PURPLE: 1,
  BLUE: 2,
  ORANGE: 3,
  PINK: 3,
};

export interface MockStudentPaper {
  id: string;
  paperId: string;
  studentId: string;
  status: 'in_progress' | 'submitted';
  startedAt: string;
  submittedAt: string | null;
}

/** Submitted papers exist for every student, so any report link resolves. */
export function studentPaperId(studentId: string, paperId: string): string {
  return `sp_${studentId}__${paperId}`;
}

export const STUDENT_PAPERS = new Map<string, MockStudentPaper>();

/**
 * Resolve a student-paper id.
 *
 * Synthesised on demand rather than seeded: every roster row links to a report
 * for every paper, so pre-building the cross product would be thousands of rows
 * to serve the handful anybody clicks. An id of the form
 * `sp_<studentId>__<paperId>` is a submitted attempt by definition — which is
 * what makes any report link in the prototype resolve.
 */
export function getStudentPaper(spId: string): MockStudentPaper | null {
  const live = STUDENT_PAPERS.get(spId);
  if (live) return live;
  // `sp_live_…` ids only exist for a session started in this tab; treating a
  // stale one as submitted would show a finished paper nobody sat.
  if (spId.startsWith('sp_live_')) return null;
  const match = /^sp_(.+)__(paper_.+)$/.exec(spId);
  if (!match || !paperById.has(match[2])) return null;
  return {
    id: spId,
    paperId: match[2],
    studentId: match[1],
    status: 'submitted',
    startedAt: '2026-08-12T04:30:00.000Z',
    submittedAt: '2026-08-12T06:10:00.000Z',
  };
}

/** The id of a session started in this tab. */
export const liveSessionId = (studentId: string, paperId: string): string =>
  `sp_live_${studentId}__${paperId}`;

/** A session created live in the prototype (start a paper, take a diagnostic). */
export function openSession(paperId: string, studentId: string): MockStudentPaper {
  const spId = liveSessionId(studentId, paperId);
  const existing = STUDENT_PAPERS.get(spId);
  if (existing) return existing;
  const session: MockStudentPaper = {
    id: spId,
    paperId,
    studentId,
    status: 'in_progress',
    startedAt: new Date().toISOString(),
    submittedAt: null,
  };
  STUDENT_PAPERS.set(spId, session);
  saveSittings();
  return session;
}

/**
 * Whether a question in this band ran past its time. Purple is right-but-slow
 * by definition; Orange took three attempts to get there. Read by the sheet's
 * "Speed up" column and by the PTM report's time pressure, so they agree.
 */
export const ranOverTime = (bin: BinColor): boolean => bin === 'PURPLE' || bin === 'ORANGE';

// ─────────────── what a live session actually earned ───────────────

/**
 * Every attempt and every closed question of a session started in this tab,
 * as the grader decided them.
 *
 * A live session used to read its outcome from `binFor` like a seeded one, so
 * the report a student landed on after submitting showed rolled bins — not the
 * Green they had just earned — and a resumed paper came back blank. Keyed on
 * the attempt's natural key, so a re-sent attempt replaces itself (rule 3).
 */
const LIVE_LOG = new Map<string, Attempt[]>();
const LIVE_RESULTS = new Map<string, Map<string, QuestionResult>>();

export function recordLiveAttempt(attempt: Attempt, result?: QuestionResult): void {
  const log = (LIVE_LOG.get(attempt.studentPaperId) ?? []).filter(
    (a) => !(a.questionId === attempt.questionId && a.attemptIndex === attempt.attemptIndex),
  );
  LIVE_LOG.set(attempt.studentPaperId, [...log, attempt]);
  if (result) {
    const closed = LIVE_RESULTS.get(result.studentPaperId) ?? new Map<string, QuestionResult>();
    closed.set(result.questionId, result);
    LIVE_RESULTS.set(result.studentPaperId, closed);
  }
  saveSittings();
}

// ─────────────── sittings kept across page loads ───────────────
//
// Switching persona is a full page load, so a sitting held only in memory was
// gone by the time the teacher looked: their analytics could never show the
// paper a student had just sat. Live sittings — started here, `sp_live_…` —
// are kept under one key, and "Reset demo data" clears it with the rest.

const SITTINGS_KEY = 'cwy_prototype_sittings';

interface StoredSittings {
  sessions: MockStudentPaper[];
  attempts: [string, Attempt[]][];
  results: [string, QuestionResult[]][];
}

/** Write every live sitting. Call after any change to one. */
export function saveSittings(): void {
  try {
    const state: StoredSittings = {
      sessions: [...STUDENT_PAPERS.values()].filter((sp) => sp.id.startsWith('sp_live_')),
      attempts: [...LIVE_LOG],
      results: [...LIVE_RESULTS].map(([spId, closed]) => [spId, [...closed.values()]]),
    };
    localStorage.setItem(SITTINGS_KEY, JSON.stringify(state));
  } catch {
    // No storage (a test, a locked-down browser): it lasts this page load.
  }
}

function loadSittings(): void {
  try {
    const raw = localStorage.getItem(SITTINGS_KEY);
    if (!raw) return;
    const state = JSON.parse(raw) as Partial<StoredSittings>;
    for (const sp of state.sessions ?? []) STUDENT_PAPERS.set(sp.id, sp);
    for (const [spId, attempts] of state.attempts ?? []) LIVE_LOG.set(spId, attempts);
    for (const [spId, results] of state.results ?? []) {
      LIVE_RESULTS.set(spId, new Map(results.map((r) => [r.questionId, r])));
    }
  } catch {
    // Unreadable or absent: start clean.
  }
}
loadSittings();

/**
 * A paper a teacher published in this prototype. Its results are what its
 * students actually did — never rolled — so the teacher's analytics move the
 * moment a student sits it, and a student who has not sat it shows as such.
 */
export const isLivePaper = (paperId: string): boolean => paperId.startsWith('paper_custom_');

/** The live paper a question belongs to — published question ids are `<paperId>_q<n>`. */
function livePaperOf(questionId: string): string | null {
  const paperId = /^(paper_custom_.+)_q\d+$/.exec(questionId)?.[1];
  return paperId && isLivePaper(paperId) ? paperId : null;
}

/** What a student's sitting of a live paper closed this question as, if anything yet. */
function liveResultOn(studentId: string, paperId: string, questionId: string): QuestionResult | null {
  const sp = STUDENT_PAPERS.get(liveSessionId(studentId, paperId));
  if (!sp) return null;
  return resultsFor(sp).find((r) => r.questionId === questionId) ?? null;
}

const isLive = (sp: MockStudentPaper): boolean => sp.id.startsWith('sp_live_');

/**
 * A live session's results: what was closed, and — once submitted — Pink for
 * every question never answered, which is what submitting does to them.
 */
function liveResults(sp: MockStudentPaper): QuestionResult[] {
  const closed = LIVE_RESULTS.get(sp.id);
  return (paperById.get(sp.paperId)?.questionIds ?? []).flatMap((questionId) => {
    const result = closed?.get(questionId);
    if (result) return [result];
    if (sp.status !== 'submitted') return [];
    return [
      {
        studentPaperId: sp.id,
        questionId,
        finalBin: 'PINK' as const,
        earnedMarks: 0,
        attemptsUsed: 0,
        overTime: false,
        scaffoldActive: true,
      },
    ];
  });
}

export function resultsFor(sp: MockStudentPaper): QuestionResult[] {
  if (isLive(sp)) return liveResults(sp);
  if (sp.status !== 'submitted') return [];
  const paper = paperById.get(sp.paperId);
  if (!paper) return [];
  return paper.questionIds.map((qid) => {
    const bin = binFor(sp.studentId, qid);
    const q = questionById.get(qid)!;
    return {
      studentPaperId: sp.id,
      questionId: qid,
      finalBin: bin,
      earnedMarks: Math.round(q.maxMarks * BIN_MARK_FRACTION[bin]),
      attemptsUsed: BIN_ATTEMPTS[bin],
      overTime: ranOverTime(bin),
      scaffoldActive: bin === 'PINK',
    };
  });
}

/**
 * How long one attempt on a question takes.
 *
 * Seeded on the question, not the student: in this mock every child spends the
 * same time per attempt, and what separates a fast child from a slow one is how
 * many attempts their band buys them. That is enough to make the class time
 * average move with the band split, which is what the report is reading it for.
 */
export function attemptSeconds(questionId: string, attemptIndex: number): number {
  const q = questionById.get(questionId)!;
  return pick(`${questionId}${attemptIndex}sec`, 20, q.allocatedSeconds + 40);
}

/**
 * Every second one student spent on one question, across all their attempts.
 *
 * The single definition of "time taken". The mastery sheet reaches it by summing
 * the attempts it already has; the class report has no attempt list, so it asks
 * here. A test pins that the two agree — a class average that disagrees with the
 * sheets under it is the one number a teacher checks by hand.
 */
export function secondsSpentOn(studentId: string, questionId: string): number {
  const attempts = BIN_ATTEMPTS[binFor(studentId, questionId)];
  let total = 0;
  for (let i = 0; i < attempts; i += 1) total += attemptSeconds(questionId, i);
  return total;
}

export function attemptsFor(sp: MockStudentPaper): Attempt[] {
  if (isLive(sp)) return LIVE_LOG.get(sp.id) ?? [];
  return resultsFor(sp).flatMap((result) => {
    const q = questionById.get(result.questionId)!;
    return Array.from({ length: result.attemptsUsed }, (_, i) => ({
      id: `att_${sp.id}_${result.questionId}_${i + 1}`,
      studentPaperId: sp.id,
      questionId: result.questionId,
      attemptIndex: i + 1,
      submittedAnswer:
        q.type === 'MCQ'
          ? String(pick(`${result.questionId}${i}`, 0, 3))
          : 'Student’s written answer',
      answerMethod: q.type === 'MCQ' ? ('OPTION' as const) : ('TYPED' as const),
      isCorrect: i + 1 === result.attemptsUsed && result.finalBin !== 'PINK',
      secondsTaken: attemptSeconds(result.questionId, i),
      partialMarks: null,
      aiHint: i + 1 < result.attemptsUsed ? q.tipsText : null,
    }));
  });
}

/**
 * One student in the roster is deliberately mid-paper.
 *
 * Every teacher surface needs an "in progress" row to draw, or the state is
 * dead code in a demo — so roll 07 stopped five questions in. The rule lives
 * here rather than inline in the screen that first needed it, because the
 * student matrix, the class action plan and that student's own action plan all
 * have to agree about which questions were never attempted. When they disagree
 * the report contradicts the register beside it, which is the first thing a
 * teacher checks by hand.
 */
export const IN_PROGRESS_ROLL = '07';
export const IN_PROGRESS_AFTER = 4;

/** Did this student reach the question at `index` in the paper? */
export function answeredQuestion(
  student: MockStudent,
  index: number,
  /** Pass it: a live paper's question is answered only if the student closed it. */
  questionId?: string,
): boolean {
  const live = questionId ? livePaperOf(questionId) : null;
  if (live) return liveResultOn(student.id, live, questionId!) !== null;
  return !(student.rollNumber === IN_PROGRESS_ROLL && index > IN_PROGRESS_AFTER);
}

/** Did this student finish the paper at all? */
export function submittedPaper(student: MockStudent, paperId?: string): boolean {
  if (paperId && isLivePaper(paperId)) {
    return STUDENT_PAPERS.get(liveSessionId(student.id, paperId))?.status === 'submitted';
  }
  return student.rollNumber !== IN_PROGRESS_ROLL;
}

export function questionsOf(paperId: string): MockQuestion[] {
  const paper = paperById.get(paperId);
  return (paper?.questionIds ?? []).map((qid) => questionById.get(qid)!).filter(Boolean);
}

/** Day keys for the last `n` days, oldest first — for the garden strip. */
export function recentDayKeys(n: number): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}
