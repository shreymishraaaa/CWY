/**
 * CWY content seed — Mathematics curriculum + empty subject shells
 * (Class 10 & 12 · CBSE & ICSE/ISC).
 *
 * 1. Ensures the 7 supported teacher subjects exist per (board, grade) —
 *    Mathematics, Physics, Chemistry, Biology, AI, Computer Science, Science.
 *    Teacher-published papers hang off these; the seed never deletes them.
 * 2. Builds the Maths subject → chapter (topic) → subtopic tree from
 *    `curriculum.ts`.
 * 3. Loads the fully-detailed, TAGGED question bank from `prisma/data/math-*.json`
 *    (real questions: prompt, worked solution, marks, difficulty, tags, board
 *    years, marking scheme, common errors) and one EXAM paper per subject.
 * 4. Layers the flagship hand-authored Grade-10 CBSE Maths demo on top
 *    (`paper_cbse10_mock1`, scaffold levels).
 * 5. Seeds past-year board papers (PYQ) from `prisma/data/pyq/`.
 *
 * Idempotent: stable IDs + upserts, safe to re-run.
 *
 * Dev *accounts* are created separately by `apps/api` (`pnpm seed:users`), which
 * runs the real Better Auth signup path so credentials hash correctly. Run that
 * first — `pnpm seed` at the root does both in order.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Board, Difficulty, Grade, PaperMode, QuestionType, TimerMode, prisma } from '../src/index';
import { ACADEMIC_YEARS, CURRICULUM, type SeedCurriculum } from './curriculum';
import { ensureAcademicYear, syncCurriculum } from '../src/curriculum';
import { FIRST_PARTY_TENANT_SLUG, classroomCode, classroomName, curriculumSlug } from '@cwy/config';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * `Paper.createdBy` is an audit stamp with no foreign key, so seeded content
 * does not require a user row. When the dev teacher exists (because
 * `seed:users` ran first) we stamp their real id, which is what makes
 * teacherTeachesStudent() resolve for seeded papers in local development.
 */
const DEV_TEACHER_EMAIL = 'teacher@cwy.local';
const FALLBACK_CREATED_BY = 'tch_dev_001';

async function resolveCreatedBy(): Promise<string> {
  const teacher = await prisma.user.findUnique({
    where: { email: DEV_TEACHER_EMAIL },
    select: { id: true },
  });
  if (!teacher) {
    console.warn(
      `  ! no ${DEV_TEACHER_EMAIL} user — stamping Paper.createdBy as "${FALLBACK_CREATED_BY}".\n` +
        '    Run `pnpm seed:users` first (or `pnpm seed` at the root) for a usable dev teacher.',
    );
    return FALLBACK_CREATED_BY;
  }
  return teacher.id;
}

// ── ID helpers (deterministic) ──
const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/(^_|_$)/g, '') || 'x';
const keyFor = (c: SeedCurriculum, subjectName: string): string =>
  `${c.board.toLowerCase()}_${c.grade.toLowerCase()}_${slug(subjectName)}`;
/**
 * Where a question hangs: the subtopic row, and the concept key that outlives it.
 *
 * Both are needed on every question — `subtopicId` is the FK, `conceptKey` is
 * what carries the question into next year's tree — and they are read together
 * from the same row so they can never disagree.
 */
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

// ── Authored question-bank JSON shape (prisma/data/math-*.json) ──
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
  /**
   * Source dataset id (enriched parent questions). Surfaced as an `sq:<id>` tag
   * so companion practice MCQs (tagged `seed:<id>`) can resolve to their parent.
   */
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

/**
 * Chapter/subtopic NAME → anchor, read back from the tree just written.
 *
 * Read from the database rather than recomputed from `curriculum.ts` so the
 * bank files resolve against what actually exists — the old version derived
 * synthetic ids from array positions, which meant inserting a chapter silently
 * re-pointed every question after it.
 *
 * Matching is on slugs, not display names: a bank file written when the chapter
 * was called 'Applications of Derivatives' still resolves after the syllabus
 * renames it 'Application of Derivatives', which is exactly the near-miss that
 * otherwise drops questions on the floor with a warning nobody reads.
 */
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

/** Resolve a bank row's chapter/subtopic names to an anchor. */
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

// ── Workspace shape: curriculum selection, classrooms, teacher scope ────────
//
// A school does not author curriculum — it SELECTS from CWY's. Everything a
// tenant-facing screen offers derives from that selection, so seeding it is
// what makes the dev environment behave like a real workspace rather than one
// where every dropdown is mysteriously empty.
//
// Students are enrolled by their cohort rather than assigned one by one: a
// roster import names a classroom, and the same rule has to hold for a student
// who already existed before the classroom did.

interface DevCohort {
  board: Board;
  grade: Grade;
  /** `null` is the no-section case — the first-party workspace has no sections. */
  sections: (string | null)[];
}

const TENANT_SETUP: { slug: string; cohorts: DevCohort[] }[] = [
  {
    // CWY's own B2C workspace runs every supported cohort and streams nobody.
    slug: FIRST_PARTY_TENANT_SLUG,
    cohorts: [
      { board: Board.CBSE, grade: Grade.TEN, sections: [null] },
      { board: Board.CBSE, grade: Grade.TWELVE, sections: [null] },
      { board: Board.ICSE, grade: Grade.TEN, sections: [null] },
      { board: Board.ICSE, grade: Grade.TWELVE, sections: [null] },
    ],
  },
  {
    slug: 'dps-rkp',
    cohorts: [
      { board: Board.CBSE, grade: Grade.TEN, sections: ['A', 'B'] },
      { board: Board.CBSE, grade: Grade.TWELVE, sections: ['A'] },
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
      console.warn(`  ! no tenant "${setup.slug}" — run \`pnpm db:seed:users\` first`);
      continue;
    }

    for (const cohort of setup.cohorts) {
      await prisma.tenantGradeOffering.upsert({
        where: {
          tenantId_academicYearId_board_grade: {
            tenantId: tenant.id,
            academicYearId: year.id,
            board: cohort.board,
            grade: cohort.grade,
          },
        },
        create: {
          tenantId: tenant.id,
          academicYearId: year.id,
          board: cohort.board,
          grade: cohort.grade,
        },
        update: {},
      });

      // Every chapter of every offered cohort. A school narrows this later; a
      // dev environment wants the whole bank reachable.
      const chapters = await prisma.topic.findMany({
        where: {
          subject: { academicYearId: year.id, board: cohort.board, grade: cohort.grade },
        },
        select: { id: true },
      });
      await prisma.tenantChapterOffering.createMany({
        data: chapters.map((chapter) => ({ tenantId: tenant.id, topicId: chapter.id })),
        skipDuplicates: true,
      });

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

        // Students of this cohort join the FIRST section. A real import names
        // the section per row; there is nothing to name it here.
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

        // Every teacher in the workspace takes Mathematics here, for all units.
        // `unitId: null` is the whole subject on purpose — see the model.
        const subject = await findSubject(cohort.board, cohort.grade, 'Mathematics');
        const teachers = await prisma.tenantMembership.findMany({
          where: { tenantId: tenant.id, role: 'TEACHER', status: 'ACTIVE' },
          select: { id: true },
        });
        for (const teacher of teachers) {
          await prisma.classroomTeacher.upsert({
            where: {
              classroomId_membershipId: {
                classroomId: classroom.id,
                membershipId: teacher.id,
              },
            },
            create: {
              classroomId: classroom.id,
              membershipId: teacher.id,
              tenantId: tenant.id,
            },
            update: {},
          });
          // Not an upsert: Postgres treats NULLs as distinct, so the unique
          // index does not constrain the whole-subject row and Prisma will not
          // accept a null in a compound unique lookup. Find-then-create is the
          // honest version of what that index cannot express.
          const existingScope = await prisma.classroomTeacherScope.findFirst({
            where: {
              classroomId: classroom.id,
              membershipId: teacher.id,
              subjectId: subject.id,
              unitId: null,
            },
            select: { id: true },
          });
          if (!existingScope) {
            await prisma.classroomTeacherScope.create({
              data: {
                tenantId: tenant.id,
                classroomId: classroom.id,
                membershipId: teacher.id,
                subjectId: subject.id,
                unitId: null,
              },
            });
          }
        }
      }
    }
    console.log(`  ${setup.slug}: ${setup.cohorts.length} cohort(s) offered.`);
  }
}

// ── Past-year board papers (PYQ): prisma/data/pyq/<board>-<grade>-<range>.json ──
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

    // Idempotency: drop prior PYQ questions for this board·grade before re-inserting.
    await prisma.question.deleteMany({ where: { id: { startsWith: `qy_${key}_` } } });

    const gradeLabel = c.grade === Grade.TEN ? '10' : '12';
    const boardLabel =
      c.board === Board.ICSE && c.grade === Grade.TWELVE ? 'ISC' : (c.board as string);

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

        const qids = rows.map((r) => r.id);
        const title = `${boardLabel} Class ${gradeLabel} Mathematics — ${year}`;
        const totalMarks = rows.reduce((a, r) => a + (r.data.maxMarks as number), 0);
        const totalSeconds = rows.reduce((a, r) => a + (r.data.allocatedSeconds as number), 0);
        await prisma.paper.upsert({
          where: { id: `pyq_${key}_${year}` },
          update: { title, questionIds: qids, totalMarks, totalSeconds, examYear: year },
          create: {
            id: `pyq_${key}_${year}`,
            title,
            subjectId: subject.id,
            board: c.board,
            grade: c.grade,
            questionIds: qids,
            totalMarks,
            totalSeconds,
            timerMode: TimerMode.ADVISORY,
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

/**
 * The supported teacher-subject shells. Every subject exists per (board, grade)
 * so a labelled teacher can upload and publish into it even before any
 * curriculum is authored for it. Teacher-published content lives under these
 * rows — NEVER delete them from the seed.
 */
const SUBJECT_SHELLS = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'AI',
  'Computer Science',
  'Science',
];

async function seedSubjectShells(year: { id: string; slug: string }): Promise<number> {
  let n = 0;
  for (const c of CURRICULUM) {
    // A shell is a subject with no units yet. It goes through the same
    // `syncCurriculum` as a fully authored one so its key and conceptKey are
    // derived by the same rule — a shell built by hand here would be the second
    // implementation of that rule, and the one that gets it wrong.
    await syncCurriculum(prisma, year, {
      board: c.board,
      grade: c.grade,
      subjects: SUBJECT_SHELLS.map((name) => ({ name, units: [] })),
    });
    n += SUBJECT_SHELLS.length;
  }
  return n;
}

/** A subject by its natural key, for the year being seeded. */
async function findSubject(board: Board, grade: Grade, name: string): Promise<{ id: string }> {
  return prisma.subject.findFirstOrThrow({
    where: { board, grade, slug: curriculumSlug(name), academicYear: { isActive: true } },
    select: { id: true },
  });
}

// ── Flagship hand-authored content: Grade 10 · CBSE · Mathematics ──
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
  const cbse10Math = await findSubject(Board.CBSE, Grade.TEN, 'Mathematics');
  const cbse10MathId = cbse10Math.id;
  const lookup = await loadAnchors(cbse10MathId);

  for (const q of FLAGSHIP) {
    const anchor = anchorFor(lookup, q.topic, q.subtopic);
    if (!anchor) throw new Error(`Flagship question ${q.id} has no chapter: ${q.topic}`);
    const data = {
      subtopicId: anchor.id,
      conceptKey: anchor.conceptKey,
      board: Board.CBSE,
      grade: Grade.TEN,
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
      board: Board.CBSE,
      grade: Grade.TEN,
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
          board: Board.CBSE,
          grade: Grade.TEN,
        },
      },
      update: { theoryNote: l.theoryNote },
      create: {
        subtopicId: scaffoldSubId,
        board: Board.CBSE,
        grade: Grade.TEN,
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
  console.log('Seeding Mathematics curriculum + subject shells (Class 10 & 12 · CBSE & ICSE/ISC)…');

  const createdBy = await resolveCreatedBy();

  // The academic year every seeded node belongs to. Its slug is a segment of
  // every key below it, so it has to exist before anything else is written.
  let year = { id: '', slug: '' };
  for (const spec of ACADEMIC_YEARS) {
    const row = await ensureAcademicYear(prisma, spec.label, spec.isActive);
    if (spec.isActive) year = { id: row.id, slug: row.slug };
  }
  if (!year.id) throw new Error('No active academic year in ACADEMIC_YEARS.');
  console.log(`Academic year ${year.slug} ready.`);

  const shells = await seedSubjectShells(year);
  console.log(`Ensured ${shells} subject shell(s) across boards/grades.`);

  let nUnits = 0;
  let nTopics = 0;
  let nSubtopics = 0;
  let nQuestions = 0;

  for (const c of CURRICULUM) {
    const s = c.subjects[0]; // Mathematics
    const key = keyFor(c, s.name);

    // The whole subject → unit → chapter → subtopic subtree, upserted on the
    // dotted key of each node. Re-running this converges rather than
    // duplicating, and inserting a chapter no longer shifts what every question
    // after it is attached to.
    const counts = await syncCurriculum(prisma, year, {
      board: c.board,
      grade: c.grade,
      subjects: [{ name: s.name, units: s.units }],
    });
    const subject = await findSubject(c.board, c.grade, s.name);
    nUnits += counts.units;
    nTopics += counts.chapters;
    nSubtopics += counts.subtopics;

    // Idempotency: drop ALL previously-seeded authored questions for this
    // board·grade — both thin `q_` and full `qm_` — before re-inserting. This is
    // what makes *removing* a bank file actually drop its questions instead of
    // leaving stragglers from an earlier seed.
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
      // The per-subject paper from an earlier seed now points at deleted
      // questions — remove it (and any sessions opened against it) so it cannot
      // be served as an empty paper.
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
        // One question per chapter feeds the subject paper (first seen, ≤12).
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

    // One EXAM paper per subject (one question per chapter).
    const picked = paperIds.length ? paperIds : rows.slice(0, 10).map((r) => r.id);
    const pickedRows = rows.filter((r) => picked.includes(r.id));
    const totalMarks = pickedRows.reduce((a, r) => a + (r.data.maxMarks as number), 0);
    const totalSeconds = pickedRows.reduce((a, r) => a + (r.data.allocatedSeconds as number), 0);
    const title = `Class ${c.grade === Grade.TEN ? '10' : '12'} ${c.board} Mathematics — Full Paper`;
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
    `\nDone.\n  units:     ${nUnits}\n  chapters:  ${nTopics}\n  subtopics: ${nSubtopics}\n` +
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
