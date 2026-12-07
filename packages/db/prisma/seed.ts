import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Difficulty, PaperMode, QuestionType, TimerMode, prisma } from '../src/index';
import { CURRICULUM, type SeedCurriculum } from './curriculum';
import { seedYear, syncEverySubject } from './syllabus/sync';
import { offerFullCurriculum } from '../src/offerings';
import {
  FIRST_PARTY_TENANT_SLUG,
  classroomCode,
  classroomName,
  curriculumSlug,
  type Board,
  type Grade,
} from '@cwy/config';
import { isEnabledQuestionType, timerModeForPaper } from '@cwy/config/contracts';

const here = path.dirname(fileURLToPath(import.meta.url));

const SEED_CREATED_BY = 'tch_dev_001';

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/(^_|_$)/g, '') || 'x';
const keyFor = (c: SeedCurriculum, subjectName: string): string =>
  `${c.board.toLowerCase()}_${c.grade.toLowerCase()}_${slug(subjectName)}`;
interface CurriculumAnchor {
  id: string;
  conceptKey: string;
}

async function inChunks<T>(
  items: T[],
  size: number,
  fn: (item: T) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

interface BankQuestion {
  chapter: string;
  subtopic: string;
  type?: string;
  prompt: string;
  options?: string[];
  correctOptionIdx?: number;
  answer?: string;
  marks?: number;
  seconds?: number;
  difficulty?: string;
  tags?: string[];
  boardYears?: number[];
  frequency?: number;
  tip?: string;
  theoryRef?: string;
  workedExamples?: unknown[];
  markingScheme?: string;
  commonErrors?: unknown[];
  sourceId?: string;
}
interface Bank {
  board: Board;
  grade: Grade;
  subject: string;
  questions: BankQuestion[];
}

const asQuestionType = (t?: string): QuestionType =>
  t && (Object.values(QuestionType) as string[]).includes(t)
    ? (t as QuestionType)
    : QuestionType.SHORT_DESC;
const asDifficulty = (d?: string): Difficulty | null =>
  d && (Object.values(Difficulty) as string[]).includes(d) ? (d as Difficulty) : null;
const asCommonErrors = (e?: unknown[]): unknown[] =>
  (e ?? []).map((x) => (typeof x === 'string' ? { description: x, weight: 1 } : x));

async function loadAnchors(subjectId: string): Promise<{
  exact: Map<string, CurriculumAnchor>;
  firstOfChapter: Map<string, CurriculumAnchor>;
}> {
  const rows = await prisma.subTopic.findMany({
    where: { topic: { subjectId } },
    orderBy: [{ topic: { order: 'asc' } }, { order: 'asc' }],
    select: {
      id: true,
      slug: true,
      conceptKey: true,
      topic: { select: { slug: true } },
    },
  });

  const exact = new Map<string, CurriculumAnchor>();
  const firstOfChapter = new Map<string, CurriculumAnchor>();
  for (const row of rows) {
    const anchor = { id: row.id, conceptKey: row.conceptKey };
    exact.set(`${row.topic.slug}||${row.slug}`, anchor);
    if (!firstOfChapter.has(row.topic.slug)) firstOfChapter.set(row.topic.slug, anchor);
  }
  return { exact, firstOfChapter };
}

function anchorFor(
  lookup: { exact: Map<string, CurriculumAnchor>; firstOfChapter: Map<string, CurriculumAnchor> },
  chapter: string,
  subtopic: string,
): CurriculumAnchor | undefined {
  const chapterSlug = curriculumSlug(chapter);
  return (
    lookup.exact.get(`${chapterSlug}||${curriculumSlug(subtopic)}`) ??
    lookup.firstOfChapter.get(chapterSlug)
  );
}

interface DevCohort {
  board: Board;
  grade: Grade;
  sections: (string | null)[];
}

const TENANT_SETUP: { slug: string; cohorts: DevCohort[] }[] = [
  {
    slug: FIRST_PARTY_TENANT_SLUG,
    cohorts: [
      { board: 'CBSE', grade: 'TEN', sections: [null] },
      { board: 'CBSE', grade: 'TWELVE', sections: [null] },
      { board: 'ICSE', grade: 'TEN', sections: [null] },
      { board: 'ICSE', grade: 'TWELVE', sections: [null] },
    ],
  },
];

async function seedTenantSetup(year: { id: string; slug: string }): Promise<void> {
  for (const setup of TENANT_SETUP) {
    const tenant = await prisma.tenant.findUnique({
      where: { slug: setup.slug },
      select: { id: true, name: true },
    });
    if (!tenant) {
      console.warn(`  ! no tenant "${setup.slug}" yet — start the API once, then re-run.`);
      continue;
    }

    await offerFullCurriculum(prisma, tenant.id, year.id, [
      ...new Set(setup.cohorts.map((cohort) => cohort.board)),
    ]);

    for (const cohort of setup.cohorts) {
      for (const section of cohort.sections) {
        const code = classroomCode(cohort.board, cohort.grade, section);
        const classroom = await prisma.classroom.upsert({
          where: {
            tenantId_academicYearId_code: {
              tenantId: tenant.id,
              academicYearId: year.id,
              code,
            },
          },
          create: {
            tenantId: tenant.id,
            academicYearId: year.id,
            code,
            name: classroomName(cohort.board, cohort.grade, section),
            board: cohort.board,
            grade: cohort.grade,
            section,
          },
          update: {},
          select: { id: true },
        });

        if (section === cohort.sections[0]) {
          const students = await prisma.tenantMembership.findMany({
            where: {
              tenantId: tenant.id,
              role: 'STUDENT',
              studentProfile: { board: cohort.board, grade: cohort.grade },
            },
            select: { id: true },
          });
          await prisma.classroomEnrollment.createMany({
            data: students.map((student) => ({
              classroomId: classroom.id,
              membershipId: student.id,
              tenantId: tenant.id,
            })),
            skipDuplicates: true,
          });
        }
      }
    }
    console.log(`  ${setup.slug}: ${setup.cohorts.length} cohort(s) offered.`);
  }
}

interface PyqYear {
  year: number;
  questions: BankQuestion[];
}
interface PyqBank {
  board: Board;
  grade: Grade;
  years: PyqYear[];
}

async function seedPyq(createdBy: string): Promise<{ papers: number; questions: number }> {
  const dir = path.join(here, 'data', 'pyq');
  if (!fs.existsSync(dir)) {
    console.warn('  ! no prisma/data/pyq directory — skipping past papers');
    return { papers: 0, questions: 0 };
  }
  let nP = 0;
  let nQ = 0;

  for (const c of CURRICULUM) {
    const s = c.subjects[0];
    const key = keyFor(c, s.name);
    const subject = await findSubject(c.board, c.grade, s.name);
    const lookup = await loadAnchors(subject.id);
    const prefix = `${c.board.toLowerCase()}-${c.grade.toLowerCase()}-`;
    const files = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.json'));
    if (files.length === 0) continue;

    await prisma.question.deleteMany({ where: { id: { startsWith: `qy_${key}_` } } });

    const gradeLabel = c.grade === 'TEN' ? '10' : '12';
    const boardLabel = c.board === 'ICSE' && c.grade === 'TWELVE' ? 'ISC' : (c.board as string);

    for (const f of files) {
      const bank = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as PyqBank;
      for (const yr of bank.years) {
        const year = yr.year;
        const rows = yr.questions
          .map((q, i) => {
            const anchor = anchorFor(lookup, q.chapter, q.subtopic);
            if (!anchor) return null;
            const type = asQuestionType(q.type);
            return {
              id: `qy_${key}_${year}_${i}`,
              data: {
                subtopicId: anchor.id,
                conceptKey: anchor.conceptKey,
                board: c.board,
                grade: c.grade,
                type,
                prompt: q.prompt,
                allocatedSeconds: q.seconds ?? 120,
                maxMarks: q.marks ?? (type === QuestionType.MCQ ? 1 : 3),
                difficulty: asDifficulty(q.difficulty),
                tags: [...(q.tags ?? []), 'pyq', `year-${year}`],
                options: type === QuestionType.MCQ ? (q.options ?? []) : undefined,
                correctOptionIdx: type === QuestionType.MCQ ? (q.correctOptionIdx ?? 0) : undefined,
                correctAnswer: q.answer ?? '',
                tipsText: q.tip ?? null,
                theoryRef: q.theoryRef ?? q.chapter,
                workedExamples: (q.workedExamples ?? []) as object[],
                markingScheme: q.markingScheme ?? null,
                commonErrors: asCommonErrors(q.commonErrors) as object[],
                boardYears: [year],
                frequencyCount: q.frequency ?? 1,
              },
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);

        await inChunks(rows, 25, (r) =>
          prisma.question.upsert({
            where: { id: r.id },
            update: r.data,
            create: { id: r.id, ...r.data },
          }),
        );
        nQ += rows.length;

        const deliverable = rows.filter((r) => isEnabledQuestionType(r.data.type));
        if (deliverable.length === 0) continue;
        const qids = deliverable.map((r) => r.id);
        const title = `${boardLabel} Class ${gradeLabel} Mathematics — ${year}`;
        const totalMarks = deliverable.reduce((a, r) => a + (r.data.maxMarks as number), 0);
        const totalSeconds = deliverable.reduce(
          (a, r) => a + (r.data.allocatedSeconds as number),
          0,
        );
        await prisma.paper.upsert({
          where: { id: `pyq_${key}_${year}` },
          update: {
            title,
            questionIds: qids,
            totalMarks,
            totalSeconds,
            examYear: year,
            timerMode: timerModeForPaper({ examYear: year }),
          },
          create: {
            id: `pyq_${key}_${year}`,
            title,
            subjectId: subject.id,
            board: c.board,
            grade: c.grade,
            questionIds: qids,
            totalMarks,
            totalSeconds,
            timerMode: timerModeForPaper({ examYear: year }),
            mode: PaperMode.EXAM,
            examYear: year,
            createdBy,
          },
        });
        nP++;
      }
    }
  }
  return { papers: nP, questions: nQ };
}

async function findSubject(board: Board, grade: Grade, name: string): Promise<{ id: string }> {
  return prisma.subject.findFirstOrThrow({
    where: { board, grade, slug: curriculumSlug(name), academicYear: { isActive: true } },
    select: { id: true },
  });
}

interface FlagshipQuestion {
  id: string;
  topic: string;
  subtopic: string;
  prompt: string;
  options: string[];
  correctOptionIdx: number;
  correctAnswer: string;
  maxMarks: number;
  allocatedSeconds: number;
  frequencyCount: number;
  difficulty: Difficulty;
  tags: string[];
  tipsText: string;
  theoryRef: string;
  videoRef: string;
}

const FLAGSHIP: FlagshipQuestion[] = [
  {
    id: 'q_real_hcf',
    topic: 'Real Numbers',
    subtopic: 'Fundamental Theorem of Arithmetic',
    prompt: 'The HCF of 96 and 404 is:',
    options: ['2', '4', '6', '8'],
    correctOptionIdx: 1,
    correctAnswer: '4 — since 96 = 2^5·3 and 404 = 2^2·101, the common factor is 2^2 = 4.',
    maxMarks: 1,
    allocatedSeconds: 60,
    frequencyCount: 18,
    difficulty: Difficulty.EASY,
    tags: ['hcf', 'prime-factorisation', 'computation'],
    tipsText: 'Prime-factorise both numbers; HCF is the product of the lowest common prime powers.',
    theoryRef: 'Fundamental Theorem of Arithmetic',
    videoRef: 'https://youtu.be/dQw4w9WgXcQ',
  },
  {
    id: 'q_real_lcm',
    topic: 'Real Numbers',
    subtopic: 'Fundamental Theorem of Arithmetic',
    prompt: 'The LCM of 6, 72 and 120 is:',
    options: ['180', '360', '240', '720'],
    correctOptionIdx: 1,
    correctAnswer: '360 — LCM = 2^3·3^2·5 = 360.',
    maxMarks: 1,
    allocatedSeconds: 75,
    frequencyCount: 15,
    difficulty: Difficulty.EASY,
    tags: ['lcm', 'prime-factorisation', 'computation'],
    tipsText: 'LCM takes the highest power of each prime appearing in any number.',
    theoryRef: 'Fundamental Theorem of Arithmetic',
    videoRef: 'https://youtu.be/dQw4w9WgXcQ',
  },
  {
    id: 'q_poly_zero',
    topic: 'Polynomials',
    subtopic: 'Zeroes of a Polynomial',
    prompt: 'If one zero of $p(x)=x^2-3x+k$ is 2, then $k=$',
    options: ['1', '2', '-2', '3'],
    correctOptionIdx: 1,
    correctAnswer: 'k = 2 — substitute x=2: 4 − 6 + k = 0 ⇒ k = 2.',
    maxMarks: 2,
    allocatedSeconds: 90,
    frequencyCount: 12,
    difficulty: Difficulty.MEDIUM,
    tags: ['zeroes', 'substitution', 'application'],
    tipsText: 'A zero makes p(x)=0; substitute it and solve for the unknown.',
    theoryRef: 'Relationship between zeroes and coefficients',
    videoRef: 'https://youtu.be/dQw4w9WgXcQ',
  },
  {
    id: 'q_quad_factor',
    topic: 'Quadratic Equations',
    subtopic: 'Solution by Factorisation',
    prompt: 'The roots of $x^2-5x+6=0$ are:',
    options: ['2 and 3', '-2 and -3', '1 and 6', '-1 and -6'],
    correctOptionIdx: 0,
    correctAnswer: '2 and 3 — (x−2)(x−3)=0.',
    maxMarks: 2,
    allocatedSeconds: 90,
    frequencyCount: 22,
    difficulty: Difficulty.EASY,
    tags: ['factorisation', 'roots', 'computation'],
    tipsText:
      'Find two numbers that multiply to the constant term and add to the middle coefficient.',
    theoryRef: 'Solving quadratics by factorisation',
    videoRef: 'https://youtu.be/dQw4w9WgXcQ',
  },
  {
    id: 'q_quad_factor2',
    topic: 'Quadratic Equations',
    subtopic: 'Solution by Factorisation',
    prompt: 'The roots of $x^2-7x+12=0$ are:',
    options: ['3 and 4', '-3 and -4', '2 and 6', '1 and 12'],
    correctOptionIdx: 0,
    correctAnswer: '3 and 4 — (x−3)(x−4)=0.',
    maxMarks: 2,
    allocatedSeconds: 90,
    frequencyCount: 17,
    difficulty: Difficulty.EASY,
    tags: ['factorisation', 'roots', 'computation'],
    tipsText: 'Split the middle term: −7 = −3 + −4, and (−3)(−4)=12.',
    theoryRef: 'Solving quadratics by factorisation',
    videoRef: 'https://youtu.be/dQw4w9WgXcQ',
  },
  {
    id: 'q_quad_disc',
    topic: 'Quadratic Equations',
    subtopic: 'Nature of Roots',
    prompt: 'The discriminant of $2x^2-4x+1=0$ is:',
    options: ['8', '-8', '16', '24'],
    correctOptionIdx: 0,
    correctAnswer: '8 — D = b²−4ac = 16 − 8 = 8.',
    maxMarks: 2,
    allocatedSeconds: 90,
    frequencyCount: 14,
    difficulty: Difficulty.MEDIUM,
    tags: ['discriminant', 'nature-of-roots', 'computation'],
    tipsText: 'Discriminant D = b² − 4ac decides the nature of the roots.',
    theoryRef: 'Nature of roots (discriminant)',
    videoRef: 'https://youtu.be/dQw4w9WgXcQ',
  },
  {
    id: 'q_trig_sin30',
    topic: 'Introduction to Trigonometry',
    subtopic: 'Trigonometric Ratios',
    prompt: 'The value of $\\sin 30^\\circ$ is:',
    options: ['1/2', '√3/2', '1', '0'],
    correctOptionIdx: 0,
    correctAnswer: '1/2 — standard value.',
    maxMarks: 1,
    allocatedSeconds: 45,
    frequencyCount: 20,
    difficulty: Difficulty.EASY,
    tags: ['standard-angles', 'ratios', 'recall'],
    tipsText: 'Memorise the standard-angle table (0°, 30°, 45°, 60°, 90°).',
    theoryRef: 'Trigonometric ratios of standard angles',
    videoRef: 'https://youtu.be/dQw4w9WgXcQ',
  },
  {
    id: 'q_trig_tan',
    topic: 'Introduction to Trigonometry',
    subtopic: 'Trigonometric Ratios',
    prompt: 'If $\\cos A = 4/5$, then $\\tan A =$',
    options: ['3/4', '4/3', '5/4', '5/3'],
    correctOptionIdx: 0,
    correctAnswer: '3/4 — in a 3-4-5 right triangle, opposite/adjacent = 3/4.',
    maxMarks: 2,
    allocatedSeconds: 90,
    frequencyCount: 13,
    difficulty: Difficulty.MEDIUM,
    tags: ['ratios', 'pythagorean-triple', 'application'],
    tipsText: 'Use the Pythagorean triple 3-4-5 to find the missing side, then tan = opp/adj.',
    theoryRef: 'Trigonometric ratios',
    videoRef: 'https://youtu.be/dQw4w9WgXcQ',
  },
];

const FLAGSHIP_PAPER = {
  id: 'paper_cbse10_mock1',
  title: 'Grade 10 CBSE Mathematics — Mock Test 1',
  questionIds: ['q_real_hcf', 'q_poly_zero', 'q_quad_factor', 'q_quad_disc', 'q_trig_sin30'],
};

async function seedFlagship(createdBy: string): Promise<void> {
  const cbse10Math = await findSubject('CBSE', 'TEN', 'Mathematics');
  const cbse10MathId = cbse10Math.id;
  const lookup = await loadAnchors(cbse10MathId);

  for (const q of FLAGSHIP) {
    const anchor = anchorFor(lookup, q.topic, q.subtopic);
    if (!anchor) throw new Error(`Flagship question ${q.id} has no chapter: ${q.topic}`);
    const data = {
      subtopicId: anchor.id,
      conceptKey: anchor.conceptKey,
      board: 'CBSE',
      grade: 'TEN',
      type: QuestionType.MCQ,
      prompt: q.prompt,
      allocatedSeconds: q.allocatedSeconds,
      maxMarks: q.maxMarks,
      difficulty: q.difficulty,
      tags: q.tags,
      options: q.options,
      correctOptionIdx: q.correctOptionIdx,
      correctAnswer: q.correctAnswer,
      tipsText: q.tipsText,
      theoryRef: q.theoryRef,
      videoRef: q.videoRef,
      frequencyCount: q.frequencyCount,
      boardYears: [2019, 2021, 2023],
      workedExamples: [
        { step: 'Step 1', explanation: 'Read the question and note what is given vs. asked.' },
        { step: 'Step 2', explanation: 'Apply the relevant formula/method for this sub-topic.' },
        { step: 'Step 3', explanation: 'Simplify carefully and match against the options.' },
      ],
      commonErrors: [
        { description: 'Sign error while transposing terms', weight: 1 },
        { description: 'Skipping a method step (no marks for implied steps)', weight: 1 },
      ],
    };
    await prisma.question.upsert({
      where: { id: q.id },
      update: data,
      create: { id: q.id, ...data },
    });
  }

  const inPaper = FLAGSHIP.filter((q) => FLAGSHIP_PAPER.questionIds.includes(q.id));
  const totalMarks = inPaper.reduce((a, q) => a + q.maxMarks, 0);
  const totalSeconds = inPaper.reduce((a, q) => a + q.allocatedSeconds, 0);
  await prisma.paper.upsert({
    where: { id: FLAGSHIP_PAPER.id },
    update: {
      title: FLAGSHIP_PAPER.title,
      questionIds: FLAGSHIP_PAPER.questionIds,
      totalMarks,
      totalSeconds,
    },
    create: {
      id: FLAGSHIP_PAPER.id,
      title: FLAGSHIP_PAPER.title,
      subjectId: cbse10MathId,
      board: 'CBSE',
      grade: 'TEN',
      questionIds: FLAGSHIP_PAPER.questionIds,
      totalMarks,
      totalSeconds,
      timerMode: TimerMode.ADVISORY,
      mode: PaperMode.EXAM,
      createdBy,
    },
  });

  const scaffold = anchorFor(lookup, 'Quadratic Equations', 'Solution by Factorisation');
  if (!scaffold) throw new Error('Scaffold demo has no anchor chapter.');
  const scaffoldSubId = scaffold.id;
  const levels = [
    {
      level: 0,
      theoryNote:
        'Ground Zero: multiplying two binomials.\n\n$(x+a)(x+b) = x^2 + (a+b)x + ab$. Expand a few by hand until the pattern is automatic.',
    },
    {
      level: 1,
      theoryNote:
        'Build Up: reverse the pattern. To factor $x^2+px+q$, find two numbers that add to $p$ and multiply to $q$.',
    },
    {
      level: 2,
      theoryNote:
        'Bridge: split the middle term and group, e.g. $x^2-5x+6 = x^2-2x-3x+6 = x(x-2)-3(x-2)$.',
    },
    {
      level: 3,
      theoryNote: 'Target: solve a full quadratic by factorisation and state both roots.',
    },
  ];
  for (const l of levels) {
    await prisma.scaffoldLevel.upsert({
      where: {
        subtopicId_level_board_grade: {
          subtopicId: scaffoldSubId,
          level: l.level,
          board: 'CBSE',
          grade: 'TEN',
        },
      },
      update: { theoryNote: l.theoryNote },
      create: {
        subtopicId: scaffoldSubId,
        board: 'CBSE',
        grade: 'TEN',
        level: l.level,
        theoryNote: l.theoryNote,
        workedExamples: [
          {
            step: 'Worked example',
            explanation: 'Factorise x^2 - 7x + 12 = (x-3)(x-4); roots are 3 and 4.',
          },
        ],
        practiceQIds: ['q_quad_factor', 'q_quad_factor2'],
      },
    });
  }
}

async function main(): Promise<void> {
  console.log('Seeding the curriculum of every subject (Class 10 & 12 · CBSE & ICSE/ISC)…');

  const createdBy = SEED_CREATED_BY;

  const year = await seedYear(prisma);
  console.log(`Academic year ${year.slug} ready.`);

  const tree = await syncEverySubject(prisma, year, 'lay-out');
  console.log(
    `Synced ${tree.subjects} subject(s) across boards/grades; ${tree.offered} new topic offering(s) to schools.`,
  );

  let nQuestions = 0;

  for (const c of CURRICULUM) {
    const s = c.subjects[0];
    const key = keyFor(c, s.name);
    const subject = await findSubject(c.board, c.grade, s.name);

    await prisma.question.deleteMany({ where: { id: { startsWith: `q_${key}_` } } });
    await prisma.question.deleteMany({ where: { id: { startsWith: `qm_${key}_` } } });

    const file = path.join(
      here,
      'data',
      `math-${c.board.toLowerCase()}-${c.grade.toLowerCase()}.json`,
    );
    if (!fs.existsSync(file)) {
      console.warn(
        `  ! no authored bank ${path.basename(file)} — ${c.board}·${c.grade} keeps only PYQ (+flagship) questions`,
      );
      await prisma.studentPaper.deleteMany({ where: { paperId: `paper_${key}` } });
      await prisma.paper.deleteMany({ where: { id: `paper_${key}` } });
      continue;
    }
    const bank = JSON.parse(fs.readFileSync(file, 'utf8')) as Bank;
    const lookup = await loadAnchors(subject.id);

    let unmatched = 0;
    const paperIds: string[] = [];
    const seenChaptersForPaper = new Set<string>();

    const rows = bank.questions
      .map((q, i) => {
        const anchor = anchorFor(lookup, q.chapter, q.subtopic);
        if (!anchor) {
          unmatched++;
          return null;
        }
        const type = asQuestionType(q.type);
        const id = `qm_${key}_${i}`;
        if (!seenChaptersForPaper.has(q.chapter) && paperIds.length < 12) {
          seenChaptersForPaper.add(q.chapter);
          paperIds.push(id);
        }
        return {
          id,
          data: {
            subtopicId: anchor.id,
            conceptKey: anchor.conceptKey,
            board: c.board,
            grade: c.grade,
            type,
            prompt: q.prompt,
            allocatedSeconds: q.seconds ?? 90,
            maxMarks: q.marks ?? (type === QuestionType.MCQ ? 1 : 3),
            difficulty: asDifficulty(q.difficulty),
            tags: [...(q.tags ?? []), ...(q.sourceId ? [`sq:${q.sourceId}`] : [])],
            options: type === QuestionType.MCQ ? (q.options ?? []) : undefined,
            correctOptionIdx: type === QuestionType.MCQ ? (q.correctOptionIdx ?? 0) : undefined,
            correctAnswer: q.answer ?? '',
            tipsText: q.tip ?? null,
            theoryRef: q.theoryRef ?? q.chapter,
            workedExamples: (q.workedExamples ?? []) as object[],
            markingScheme: q.markingScheme ?? null,
            commonErrors: asCommonErrors(q.commonErrors) as object[],
            boardYears: q.boardYears ?? [],
            frequencyCount: q.frequency ?? 1,
          },
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    await inChunks(rows, 25, (r) =>
      prisma.question.upsert({
        where: { id: r.id },
        update: r.data,
        create: { id: r.id, ...r.data },
      }),
    );
    nQuestions += rows.length;
    if (unmatched) {
      console.warn(
        `  ! ${unmatched} question(s) had no matching subtopic in ${c.board}·${c.grade}`,
      );
    }

    const enabled = rows.filter((r) => isEnabledQuestionType(r.data.type));
    const picked = (paperIds.length ? paperIds : enabled.slice(0, 10).map((r) => r.id)).filter(
      (id) => enabled.some((r) => r.id === id),
    );
    const pickedRows = enabled.filter((r) => picked.includes(r.id));
    if (pickedRows.length === 0) continue;
    const totalMarks = pickedRows.reduce((a, r) => a + (r.data.maxMarks as number), 0);
    const totalSeconds = pickedRows.reduce((a, r) => a + (r.data.allocatedSeconds as number), 0);
    const title = `Class ${c.grade === 'TEN' ? '10' : '12'} ${c.board} Mathematics — Full Paper`;
    await prisma.paper.upsert({
      where: { id: `paper_${key}` },
      update: { title, questionIds: picked, totalMarks, totalSeconds },
      create: {
        id: `paper_${key}`,
        title,
        subjectId: subject.id,
        board: c.board,
        grade: c.grade,
        questionIds: picked,
        totalMarks,
        totalSeconds,
        timerMode: TimerMode.ADVISORY,
        mode: PaperMode.EXAM,
        createdBy,
      },
    });
  }

  await seedFlagship(createdBy);

  console.log('Seeding workspace curriculum selection and classrooms…');
  await seedTenantSetup(year);

  console.log('Seeding past-year board papers (PYQ)…');
  const pyq = await seedPyq(createdBy);

  console.log(
    `\nDone.\n  units:     ${tree.units}\n  chapters:  ${tree.chapters}\n  subtopics: ${tree.subtopics}\n` +
      `  questions: ${nQuestions} (tagged, full-detail) + ${FLAGSHIP.length} flagship + ${pyq.questions} PYQ\n` +
      `  papers:    ${CURRICULUM.length} subject + 1 flagship mock + ${pyq.papers} past-year papers\n`,
  );
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (err) => {
    console.error('Seed failed:', err);
    await prisma.$disconnect();
    process.exit(1);
  });
