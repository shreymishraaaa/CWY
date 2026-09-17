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
  classroomCode,
  classroomName,
  curriculumSlug,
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
  ACADEMIC_YEAR,
  { id: 'ay_2025_26', label: '2025-26', slug: curriculumSlug('2025-26'), isActive: false },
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
        ch('Nationalism in India', 'Non-cooperation movement', 'Civil disobedience'),
        ch('Federalism', 'Division of powers', 'Decentralisation in India'),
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
  tags: string[];
}

function buildQuestion(subtopic: MockSubtopic, index: number): MockQuestion {
  const chapter = chapterById.get(subtopic.chapterId)!;
  const subject = subjectById.get(chapter.subjectId)!;
  const qid = `q_${subtopic.id}_${index}`;
  const type = QUESTION_TYPES[pick(`${qid}type`, 0, QUESTION_TYPES.length - 1)];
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
    videoRef: 'dQw4w9WgXcQ',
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

/** The answer key never crosses the wire before submission. */
export function stripQuestion(q: MockQuestion): Question {
  const {
    correctOptionIdx: _idx,
    correctAnswer: _ans,
    frequencyCount: _f,
    workedExamples: _w,
    commonErrors: _c,
    tags: _t,
    ...safe
  } = q;
  return safe;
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
  const pool = ALL_QUESTIONS.filter((q) =>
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
}

export const STUDENTS: MockStudent[] = FIRST_NAMES.map((first, i) => {
  const name = `${first} ${LAST_NAMES[i % LAST_NAMES.length]}`;
  return {
    id: i === 2 ? 'user_school_student' : `student_${i + 1}`,
    membershipId: `mem_student_${i + 1}`,
    name,
    rollNumber: String(i + 1).padStart(2, '0'),
    admissionNumber: `DPS/2026/${1200 + i}`,
    classroomId: i < 20 ? 'class_cbse_10_a' : 'class_cbse_10_b',
    board: 'CBSE',
    grade: 'TEN',
    section: i < 20 ? 'A' : 'B',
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

// ───────────────────── one student's assessment history ─────────────────────

/** The bin a given student/question pair settled in — stable, not random. */
export function binFor(studentId: string, questionId: string): BinColor {
  return BIN_ORDER[pick(`${studentId}:${questionId}`, 0, BIN_ORDER.length - 1)];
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

/** A session created live in the prototype (start a paper, take a diagnostic). */
export function openSession(paperId: string, studentId: string): MockStudentPaper {
  const spId = `sp_live_${studentId}__${paperId}`;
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
  return session;
}

export function resultsFor(sp: MockStudentPaper): QuestionResult[] {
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
      overTime: bin === 'PURPLE' || bin === 'ORANGE',
      scaffoldActive: bin === 'PINK',
    };
  });
}

export function attemptsFor(sp: MockStudentPaper): Attempt[] {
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
      secondsTaken: pick(`${result.questionId}${i}sec`, 20, q.allocatedSeconds + 40),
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
export function answeredQuestion(student: MockStudent, index: number): boolean {
  return !(student.rollNumber === IN_PROGRESS_ROLL && index > IN_PROGRESS_AFTER);
}

/** Did this student finish the paper at all? */
export function submittedPaper(student: MockStudent): boolean {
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
