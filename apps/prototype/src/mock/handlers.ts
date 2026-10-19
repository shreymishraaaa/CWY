/**
 * The fake API.
 *
 * One table of `[method, pattern, handler]`, matched against the same paths
 * `apps/web` already asks for. Handlers are synchronous and pure over the mock
 * dataset, with two exceptions that hold a little state so the prototype feels
 * alive: starting a paper creates a session, and answering grades it.
 *
 * A path with no entry throws — deliberately loud, so a screen wired to an
 * endpoint nobody mocked shows its own error state rather than an empty page
 * that looks designed.
 */
import type {
  Attempt,
  ClassBookDTO,
  StudentBookDTO,
  TaskCardDTO,
  AnalyticsSummary,
  AttemptBody,
  Board,
  BinColor,
  ClassroomDTO,
  AcademicYearStatusDTO,
  CurriculumSelectionDTO,
  CurriculumTreeDTO,
  CustomPaperDetail,
  CustomPaperListItem,
  DailyStudyPlanDTO,
  FormulaItem,
  Grade,
  HomeworkItem,
  JobStatus,
  MarksBreakdownReport,
  PaperStudentsMatrix,
  PaperSummary,
  PeerPairRow,
  PracticeAttemptResult,
  PracticeSessionResponse,
  PracticeTopic,
  ProgressDashboard,
  QuestionWiseReport,
  ReportHeader,
  ScaffoldLevelDetail,
  ScaffoldLevelSummary,
  ScaffoldTopic,
  SubTopicWithWeightage,
  SubjectDTO,
  TeacherClassroomDTO,
  TeacherOverview,
  TeacherPaperListItem,
  TeacherYearsDTO,
  StartAcademicYearResultDTO,
  TeacherPaperSummaryDTO,
  TeacherRosterResponse,
  TenantPublicDTO,
  TimeAnalysisReport,
  TopicWiseReport,
  TopicCommonErrorsDTO,
  WeeklySheetDTO,
  PlatformPaperDraftDTO,
  PlatformPaperRow,
  PlatformTagResult,
  PublishedPaperDTO,
  PublishedPaperItem,
  PaperHelpContent,
} from '@cwy/config/contracts';
import {
  PAPER_HELP_FORMAT,
  MAX_BOOK_BYTES,
  PDF_CONTENT_TYPE,
  pickStudentLoginId,
  describeTheoryNoteErrors,
  paperHelpSchema,
  ROLL_NUMBER_MAX,
  ROLL_NUMBER_RE,
  expandAssignments,
  isEnabledQuestionType,
  mergeTeacherScope,
  normalizeScopeRows,
} from '@cwy/config/contracts';
import { B2C_STUDENT, currentPersona, SCHOOL_NAME, SCHOOL_SLUG } from '~/mock/personas';
import type { HelplineBundle } from '~/mock/helplines';
import { readContent, type IngestMode } from '~/mock/contentIngest';
import {
  capItems,
  draftMessage,
  forStudent,
  loadSent,
  saveSent,
  type HomeworkDraft,
} from '~/mock/homework';
import {
  AUTHORED,
  TEAM_PARTS,
  authoredQuestion,
  blankParts,
  conceptsFor,
  draftTeam,
  itemFromQuestion,
  PDF_READ_MS,
  publishedPaper,
  searchBank,
  tagConcept,
  type TeamItem,
} from '~/mock/paperAuthoring';
import { buildMasterySheet, listMasterySheets } from '~/mock/masterySheet';
import { readPapers, writePapers } from '~/mock/paperStore';
import { demoTheoryFor, demoUploadItems } from '~/mock/demoPaper';
import { placeholderPdf, readBooks, writeBooks, type StoredBook } from '~/mock/bookStore';
import {
  buildClassActionPlan,
  buildPeerPairing,
  buildPtmReport,
  classOnQuestion,
  buildStudentActionPlan,
  listClassPlans,
  listRepeatStrugglers,
  listStudentPlans,
  NEEDS_TEACHER_SHARE,
  bandShare,
} from '~/mock/actionPlans';
import {
  ACADEMIC_YEAR,
  ACADEMIC_YEARS,
  ALL_CHAPTERS,
  ALL_PAPERS,
  ALL_QUESTIONS,
  BIN_MARK_FRACTION,
  BIN_ORDER,
  BOARDS_LIST,
  CLASSROOMS,
  CLASS_TEACHER_OF,
  GRADES_LIST,
  classTeacherRooms,
  readableSubjectIds,
  REFERENCE_PAPER,
  STAFF,
  STUDENTS,
  STUDENT_PAPERS,
  getStudentPaper,
  issueLoginId,
  answeredQuestion,
  isLivePaper,
  saveSittings,
  attemptsFor,
  binFor,
  chapterById,
  curriculumSubjects,
  liveSessionId,
  openSession,
  paperById,
  papersFor,
  pick,
  pickOne,
  PUBLISHED_PAPERS,
  questionById,
  questionsOf,
  recentDayKeys,
  recordLiveAttempt,
  registerPaper,
  resultsFor,
  stripQuestion,
  studentById,
  submittedPaper,
  studentPaperId,
  subjectById,
  videoSearchFor,
  subjectsFor,
  subtopicById,
  subtopicDTOs,
  todayKey,
  type MockPaper,
  type MockQuestion,
  DPS_SCHOOL,
  MOCK_SCHOOLS,
  NPS_SCHOOL,
  type MockSchool,
  type MockStaff,
} from '~/mock/data';

// ─────────────────────────── plumbing ───────────────────────────

export interface Ctx {
  params: string[];
  query: URLSearchParams;
  body: Record<string, unknown>;
}

type Handler = (ctx: Ctx) => unknown;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const routes: { method: Method; pattern: RegExp; handler: Handler }[] = [];

function route(method: Method, pattern: RegExp, handler: Handler): void {
  routes.push({ method, pattern, handler });
}

export function resolve(method: Method, url: string): { handler: Handler; ctx: Ctx } | null {
  const [path, search = ''] = url.split('?');
  for (const entry of routes) {
    const match = entry.pattern.exec(path);
    if (entry.method === method && match) {
      return {
        handler: entry.handler,
        ctx: { params: match.slice(1), query: new URLSearchParams(search), body: {} },
      };
    }
  }
  return null;
}

/** The signed-in persona, or the B2C student when nothing is chosen yet. */
function me() {
  return currentPersona() ?? B2C_STUDENT;
}

/**
 * The workspace this tab's URL selects — null at the root domain.
 *
 * Handed in by `mock/api.ts` rather than read here, because the one definition
 * of it is `@/lib/tenant`, which reads `window` at import and so cannot load in
 * the node tests that import this file. Undefined means nobody said (a test),
 * and the persona's own workspace is assumed.
 */
let urlWorkspace: string | null | undefined;

export function setUrlWorkspace(slug: string | null): void {
  urlWorkspace = slug;
}

/**
 * The school platform support is managing (Schools → Manage), or null.
 *
 * The product's API client sends that slug with `/tenant-admin` calls only, read
 * by `supportSchoolSlug()` in `@/lib/tenant`. Handed in by `mock/api.ts` for the
 * same reason as the URL workspace: this file cannot import a module that reads
 * `window` at load.
 */
let supportSlug: () => string | null = () => null;

export function setSupportSlugReader(read: () => string | null): void {
  supportSlug = read;
}

/** Console data for a school the mock has no roster for: honestly empty. */
const emptySchools = new Map<string, MockSchool>();

/**
 * Which school a `/tenant-admin` call is about — the product's resolution order:
 * the school URL this tab is in, else the school support is managing, else the
 * persona's own. Every school-console handler reads through this, so Manage on
 * another school shows that school, not Delhi Public School under its name.
 */
function school(): MockSchool {
  const slug = (urlWorkspace ?? null) || supportSlug() || me().tenantSlug || DPS_SCHOOL.slug;
  const known = MOCK_SCHOOLS.find((s) => s.slug === slug);
  if (known) return known;
  let empty = emptySchools.get(slug);
  if (!empty) {
    empty = {
      slug,
      name: TENANTS.find((t) => t.slug === slug)?.name ?? slug,
      classrooms: [],
      students: [],
      staff: [],
      classTeacherOf: {},
    };
    emptySchools.set(slug, empty);
  }
  return empty;
}

/**
 * `GET /me` as the product answers it: the account IN THIS WORKSPACE.
 *
 * The persona used to be returned verbatim on every URL, so a school admin who
 * typed `/admin` at the root arrived with their school membership intact and
 * `App.tsx` served them the platform console — every school's roster counts,
 * with Suspend beside each. The real route (`routes/profile.ts`) reports the
 * resolved tenant with `membership: null` when the caller has none there, and
 * AuthGate turns that into the workspace chooser. So does this.
 */
function accountHere() {
  const persona = me();
  if (urlWorkspace === undefined || urlWorkspace === persona.tenantSlug) return persona.account;
  const here = TENANTS.find((t) => t.slug === (urlWorkspace ?? 'cwy'));
  return {
    ...persona.account,
    tenant: here ? { id: here.id, slug: here.slug, name: here.name, type: here.type } : null,
    membership: null,
  };
}

function scopeFromQueryOrMe(query: URLSearchParams): { board: Board; grade: Grade } {
  const persona = me();
  return {
    board: (query.get('board') as Board) ?? persona.account.membership?.board ?? 'CBSE',
    grade: (query.get('grade') as Grade) ?? persona.account.membership?.grade ?? 'TEN',
  };
}

const ago = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
};

const emptyBins = (): Record<BinColor, number> => ({
  GREEN: 0,
  PURPLE: 0,
  BLUE: 0,
  ORANGE: 0,
  PINK: 0,
});

// ─────────────────────────── identity ───────────────────────────

route('GET', /^\/me$/, () => accountHere());
route('GET', /^\/me\/profile$/, () => me().profile);
route('PUT', /^\/me\/profile$/, ({ body }) => ({ ...me().profile, ...body }));

route('GET', /^\/me\/academic-scope$/, () => {
  const membership = me().account.membership;
  return {
    board: membership?.board ?? 'CBSE',
    grade: membership?.grade ?? 'TEN',
    periods: [
      {
        board: membership?.board ?? 'CBSE',
        grade: membership?.grade ?? 'TEN',
        reason: 'Signed up',
        startedAt: '2026-04-08T09:12:00.000Z',
        endedAt: null,
      },
    ],
    current: { submittedPapers: 6, practiceAnswers: 214 },
  };
});
route('PATCH', /^\/me\/academic-scope$/, ({ body }) => ({
  board: body.board ?? 'CBSE',
  grade: body.grade ?? 'TEN',
}));

route('POST', /^\/auth\/change-password$/, () => ({ ok: true }));

route('GET', /^\/tenant$/, ({ query }): TenantPublicDTO => {
  const slug = query.get('slug') ?? SCHOOL_SLUG;
  return {
    slug,
    name: slug === SCHOOL_SLUG ? SCHOOL_NAME : 'CWY',
    type: slug === 'cwy' ? 'FIRST_PARTY' : 'SCHOOL',
    signupPolicy: 'ROSTER_ACTIVATION',
    logoUrl: null,
    themeColor: null,
    surfaces: ['STUDENT', 'TEACHER', 'ADMIN'],
    acceptsLocalIdentifier: true,
  };
});

// ─────────────────────────── curriculum ───────────────────────────

route('GET', /^\/subjects$/, ({ query }): SubjectDTO[] => {
  const { board, grade } = scopeFromQueryOrMe(query);
  return subjectsFor(board, grade).map(({ id, name, languageCode }) => ({
    id,
    name,
    board,
    grade,
    languageCode,
  }));
});

route('GET', /^\/topics$/, ({ query }) => {
  const subjectId = query.get('subjectId');
  const subject = subjectId ? subjectById.get(subjectId) : null;
  return (subject?.units ?? []).flatMap((u) => u.chapters.map((c) => ({ id: c.id, name: c.name })));
});

route('GET', /^\/subtopics$/, ({ query }): SubTopicWithWeightage[] => {
  const chapter = chapterById.get(query.get('topicId') ?? '');
  return (chapter?.subtopics ?? []).map((st) => ({
    id: st.id,
    topicId: st.chapterId,
    name: st.name,
    scaffoldGroundZeroRef: `scaffold/${st.id}`,
    frequencyCount: st.frequencyCount,
  }));
});

route('GET', /^\/curriculum\/years$/, () => ACADEMIC_YEARS);
route('POST', /^\/curriculum\/years$/, ({ body }) => ({
  id: `ay_${Date.now()}`,
  label: String(body.label ?? '2027-28'),
  slug: String(body.label ?? '2027-28'),
  isActive: false,
}));

/**
 * Boards and grades are rows in the product (`/curriculum/levels`). Here they
 * are a list held for the tab: one added in the curriculum console shows in
 * every picker until a reload, and only one with no mock content under it — not
 * CBSE, ICSE, Grade 10 or 12 — can be removed.
 */
const LEVELS = {
  boards: BOARDS_LIST.map((code, i) => ({ code, label: code, sortOrder: (i + 1) * 10 })),
  grades: GRADES_LIST.map((code) => ({
    code,
    label: code === 'TEN' ? 'Grade 10' : 'Grade 12',
    sortOrder: code === 'TEN' ? 10 : 12,
  })),
};
const seeded = (kind: 'boards' | 'grades', code: string): boolean =>
  (kind === 'boards' ? BOARDS_LIST : GRADES_LIST).includes(code);

route('GET', /^\/curriculum\/levels$/, () => ({
  boards: LEVELS.boards.map((b) => ({ ...b, inUse: seeded('boards', b.code) })),
  grades: LEVELS.grades.map((g) => ({ ...g, inUse: seeded('grades', g.code) })),
  cohorts: BOARDS_LIST.flatMap((board) => GRADES_LIST.map((grade) => ({ board, grade }))),
}));
route('POST', /^\/curriculum\/levels$/, ({ body }) => {
  const kind = body.kind === 'GRADE' ? 'grades' : 'boards';
  const code = String(body.code ?? '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,23}$/.test(code)) throw new Error('Use capital letters, digits and underscores.');
  if (LEVELS[kind].some((l) => l.code === code)) throw new Error(`There is already ${code}.`);
  const row = { code, label: String(body.label ?? code), sortOrder: 1000 + LEVELS[kind].length };
  LEVELS[kind].push(row);
  return { ...row, inUse: false };
});
route('DELETE', /^\/curriculum\/levels\/(BOARD|GRADE)\/([^/]+)$/, ({ params }) => {
  const kind = params[0] === 'GRADE' ? 'grades' : 'boards';
  if (seeded(kind, params[1])) throw new Error(`${params[1]} has subjects or students under it, so it stays.`);
  LEVELS[kind] = LEVELS[kind].filter((l) => l.code !== params[1]);
  return { removed: true };
});

route('GET', /^\/curriculum\/tree$/, ({ query }): CurriculumTreeDTO => {
  const { board, grade } = scopeFromQueryOrMe(query);
  return {
    academicYear: ACADEMIC_YEARS.find((y) => y.id === query.get('academicYearId')) ?? ACADEMIC_YEAR,
    boards: LEVELS.boards.map((b) => b.code),
    grades: LEVELS.grades.map((g) => g.code),
    subjects: curriculumSubjects(board, grade),
  };
});

route('GET', /^\/curriculum\/chapters\/([^/]+)\/subtopics$/, ({ params }) =>
  subtopicDTOs(params[0]),
);
// Theory notes are CWY content the prototype has none of; the console shows
// "no note yet" rather than an error.
route('GET', /^\/curriculum\/theory$/, () => null);
route('POST', /^\/curriculum\/nodes$/, ({ body }) => ({ id: `node_${Date.now()}`, ...body }));
route('PATCH', /^\/curriculum\/nodes\/([^/]+)$/, ({ params, body }) => ({
  id: params[0],
  ...body,
}));

// ─────────────────────────── papers & exam ───────────────────────────

const paperSummary = (p: MockPaper): PaperSummary => ({
  id: p.id,
  title: p.title,
  examYear: p.examYear,
  mode: p.mode,
  totalMarks: p.totalMarks,
  totalSeconds: p.totalSeconds,
  questionCount: p.questionIds.length,
});

// ─────────────────────────── student notifications ───────────────────────────
//
// The bell's "New" list: a paper a teacher has set for this child's class that
// they have neither opened in the bell nor started. Opening the bell marks what
// it showed as seen, so it clears; starting the paper retires it too. Seen ids
// are kept per student, under the prototype's prefix, so "Reset demo data"
// brings them back.

const SEEN_NOTICES_KEY = 'cwy_prototype_seen_notices';

function readSeenNotices(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(SEEN_NOTICES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

const SEEN_NOTICES = readSeenNotices();

export interface StudentNotice {
  id: string;
  title: string;
  body: string;
  /** In-app path to open. */
  link: string;
  createdAt: string;
}

route('GET', /^\/me\/notifications$/, (): StudentNotice[] => {
  const persona = me();
  const rostered = studentById.get(persona.account.id);
  if (!rostered) return [];
  const seen = new Set(SEEN_NOTICES[persona.account.id] ?? []);
  return PUBLISHED_PAPERS.filter((p) => p.classroomId === rostered.classroomId)
    .filter((p) => !STUDENT_PAPERS.has(liveSessionId(persona.account.id, p.id)))
    .map((p) => ({
      id: `paper:${p.id}`,
      title: `New paper: ${p.title}`,
      body: `${p.subjectName} · ${p.questionIds.length} questions · from your teacher`,
      link: '/tests/assigned',
      createdAt: p.createdAt,
    }))
    .filter((n) => !seen.has(n.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
});

route('POST', /^\/me\/notifications\/seen$/, ({ body }) => {
  const studentId = me().account.id;
  const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
  SEEN_NOTICES[studentId] = [...new Set([...(SEEN_NOTICES[studentId] ?? []), ...ids])];
  try {
    localStorage.setItem(SEEN_NOTICES_KEY, JSON.stringify(SEEN_NOTICES));
  } catch {
    // Storage blocked: seen for this page load.
  }
  return { ok: true };
});

route('GET', /^\/papers$/, ({ query }) => {
  const { board, grade } = scopeFromQueryOrMe(query);
  if (query.get('source') === 'teacher') {
    const persona = me();
    // A rostered child's list says what their teacher's console says about
    // them — submitted, unless they are the one deliberately mid-paper. It used
    // to hand out states for demo variety, so a teacher's report and homework
    // from a paper could sit beside a Start button on that same paper.
    //
    // The B2C student is on no roster and no teacher reads them, so they keep
    // the demo spread: one unattempted, one mid-paper, the rest submitted.
    const rostered = studentById.get(persona.account.id);
    // What this child's own teachers published for their class — newest first,
    // and only for that class: a paper is set FOR a classroom (rule 5), so 10-B
    // never sees 10-A's, and the B2C student, in no class, sees none of them.
    const published = rostered
      ? PUBLISHED_PAPERS.filter(
          (p) => p.classroomId === rostered.classroomId && p.board === board && p.grade === grade,
        ).map((p): TeacherPaperSummaryDTO => {
          const session = STUDENT_PAPERS.get(liveSessionId(persona.account.id, p.id));
          return {
            id: p.id,
            title: p.title,
            mode: p.mode,
            totalMarks: p.totalMarks,
            totalSeconds: p.totalSeconds,
            questionCount: p.questionIds.length,
            createdAt: p.createdAt,
            subjectName: p.subjectName,
            attempt: session ? { studentPaperId: session.id, status: session.status } : null,
          };
        })
      : [];
    const seeded = papersFor(board, grade, 'teacher').filter(
      (p) => !rostered || p.classroomId === rostered.classroomId,
    );
    return [...published, ...seeded.map((p, i): TeacherPaperSummaryDTO => {
      const status = rostered
        ? submittedPaper(rostered)
          ? 'submitted'
          : 'in_progress'
        : i === 0
          ? null
          : i === 1
            ? 'in_progress'
            : 'submitted';
      return {
        id: p.id,
        title: p.title,
        mode: p.mode,
        totalMarks: p.totalMarks,
        totalSeconds: p.totalSeconds,
        questionCount: p.questionIds.length,
        createdAt: p.createdAt,
        subjectName: p.subjectName,
        attempt: status
          ? { studentPaperId: studentPaperId(persona.account.id, p.id), status }
          : null,
      };
    })];
  }
  // A withdrawn past paper leaves the list (`withdrawnAt` in the API).
  return papersFor(board, grade, 'pyq')
    .filter((p) => !isWithdrawn(p.id))
    .map(paperSummary);
});

route('GET', /^\/papers\/([^/]+)$/, ({ params }) => {
  const paper = paperById.get(params[0]);
  if (!paper) throw new Error('Paper not found');
  const {
    examYear: _y,
    source: _s,
    subjectName: _n,
    createdAt: _c,
    classroomId: _cl,
    ...rest
  } = paper;
  return { paper: rest, questions: questionsOf(paper.id).map(stripQuestion) };
});

/**
 * A paper a teacher set — published for a class, or a mini test. Sat once, as
 * `teacherSetPaperWhere` in the API decides; Beat your best never offers one.
 */
const isTeacherSet = (p: { source: string; classroomId: string | null; mode: string }): boolean =>
  p.source === 'teacher' || p.classroomId !== null || p.mode === 'MINI_TEST';

route('POST', /^\/student-papers$/, ({ body }) => {
  const paperId = String(body.paperId ?? REFERENCE_PAPER.id);
  const paper = paperById.get(paperId);
  const sitting = STUDENT_PAPERS.get(liveSessionId(me().account.id, paperId));
  if (paper && isTeacherSet(paper) && sitting?.status === 'submitted') {
    throw new Error('You have already submitted this paper. Your report is ready to view.');
  }
  // Withdrawn: no new sitting, but one already open can still be finished.
  if (isWithdrawn(paperId) && sitting?.status !== 'in_progress') {
    throw new Error('This paper has been withdrawn and can no longer be started.');
  }
  return { id: openSession(paperId, me().account.id).id };
});

route('GET', /^\/student-papers\/([^/]+)$/, ({ params }) => {
  const sp = getStudentPaper(params[0]);
  if (!sp) throw new Error('Session not found');
  return {
    session: { id: sp.id, paperId: sp.paperId, status: sp.status },
    attempts: attemptsFor(sp),
    results: resultsFor(sp),
  };
});

/**
 * Grade an attempt.
 *
 * The real API answers `{ pending, jobId }` for a typed or scanned answer and
 * finishes over SSE. The prototype grades inline instead — there is no worker to
 * wait for, and a demo that spins for five seconds teaches the wrong thing about
 * the product. The ladder itself is real: attempt 1 → 2 → 3 maps to
 * Green/Purple → Blue → Orange, and a wrong third attempt lands in Pink.
 *
 * Without an AI to read the answer, a written one is right when it has some
 * substance — more than a few words — and a scan is taken as right, since a
 * photo cannot be read here. That rule used to accept anything from attempt 2
 * on, so a written question could never reach Orange or Pink.
 *
 * "Mark as unanswered" and "Submit anyway" send SKIPPED, which closes the
 * question in Pink whatever the attempt — as `routes/exam.ts` does. The mock
 * used to grade it like an answer, so skipping on attempt 2 scored Blue.
 */
route('POST', /^\/student-papers\/([^/]+)\/attempts$/, ({ params, body }) => {
  const attempt = body as unknown as AttemptBody;
  const question = questionById.get(attempt.questionId);
  const attemptIndex = attempt.attemptIndex ?? 1;
  const skipped = attempt.answerMethod === 'SKIPPED';
  const correct = skipped
    ? false
    : question?.type === 'MCQ'
      ? Number(attempt.answer) === question.correctOptionIdx
      : attempt.answerMethod === 'SCAN' ||
        String(attempt.answer ?? '').trim().split(/\s+/).filter(Boolean).length > 4;

  const finalized = correct || skipped || attemptIndex >= 3;
  // Right first time splits on the bucket timer: inside the question's time
  // is Green, past it is Purple.
  const overTime =
    attemptIndex === 1 && (attempt.secondsTaken ?? 0) > (question?.allocatedSeconds ?? Infinity);
  const bin: BinColor = !correct
    ? 'PINK'
    : attemptIndex === 1
      ? overTime
        ? 'PURPLE'
        : 'GREEN'
      : attemptIndex === 2
        ? 'BLUE'
        : 'ORANGE';
  const result = {
    studentPaperId: params[0],
    questionId: attempt.questionId,
    finalBin: bin,
    earnedMarks: Math.round((question?.maxMarks ?? 1) * BIN_MARK_FRACTION[bin]),
    attemptsUsed: attemptIndex,
    overTime: bin === 'PURPLE',
    scaffoldActive: bin === 'PINK',
  };
  recordLiveAttempt(
    {
      id: `att_${params[0]}_${attempt.questionId}_${attemptIndex}`,
      studentPaperId: params[0],
      questionId: attempt.questionId,
      attemptIndex,
      submittedAnswer: attempt.answer ?? null,
      answerMethod: attempt.answerMethod,
      isCorrect: correct,
      secondsTaken: attempt.secondsTaken ?? 0,
      partialMarks: null,
      aiHint: null,
    },
    finalized ? result : undefined,
  );

  if (finalized) {
    const { studentPaperId: _sp, questionId: _q, ...outcome } = result;
    return { finalized: true, isCorrect: correct, ...outcome };
  }

  return {
    finalized: false,
    isCorrect: false,
    nextState: `ATTEMPT_${attemptIndex + 1}`,
    nextAttemptIndex: attemptIndex + 1,
    support: supportFor(question, attemptIndex),
  };
});

/**
 * A blank lifeline is absent, not empty.
 *
 * The panel shows `strongHintText ?? tipsText`, and `??` does not step past an
 * empty string — so a question whose teacher wrote a light hint but no strong
 * one showed an empty box on attempt 3. The API sends null for what is not
 * there; so does this.
 */
const present = (text: string | null | undefined): string | null => (text?.trim() ? text : null);

function supportFor(question: MockQuestion | undefined, attemptIndex: number) {
  if (!question) return null;
  return attemptIndex === 1
    ? { tier: 'HINTS' as const, content: { tipsText: present(question.tipsText) } }
    : {
        tier: 'CONTENT' as const,
        content: {
          tipsText: present(question.tipsText),
          strongHintText: present(question.strongHintText),
          theoryRef: present(question.theoryRef),
          videoRef: present(question.videoRef),
          workedExamples: question.workedExamples,
        },
      };
}

/**
 * What the ladder has unlocked so far, re-read.
 *
 * This used to answer `supportFor(question, 2)` no matter who asked, which
 * handed back the full CONTENT tier on a question nobody had attempted yet —
 * so a light hint and a strong one could never be told apart in a demo, and
 * the attempt ladder the product is built on looked like a single button.
 *
 * `routes/exam.ts:203` keys support to the LAST WRONG attempt, so this does
 * too. No wrong attempt yet means no support, which is the point of a ladder.
 */
route('GET', /^\/student-papers\/([^/]+)\/support\/([^/]+)$/, ({ params }) => {
  const question = questionById.get(params[1]);
  // Live or submitted, the attempts are on file; the last wrong one is how far
  // up the ladder the question has climbed.
  const sp = getStudentPaper(params[0]);
  const wrong = sp ? attemptsFor(sp).filter((a) => a.questionId === params[1] && !a.isCorrect) : [];
  const last = wrong.at(-1);
  return { support: last ? supportFor(question, last.attemptIndex) : null };
});

// No theory notes in the mock world: the drawer falls back to the one-line
// reference, as the product does for a sub-topic with no note.
route('GET', /^\/student-papers\/([^/]+)\/theory\/([^/]+)$/, () => ({ theory: null }));

/**
 * The third-attempt video, searched for the mistake. The product asks a model
 * which idea the second wrong option shows is missing; with no model here the
 * search names the sub-topic, so a demo shows the same "videos on your
 * mistake" link and its "watch for" line.
 */
route('GET', /^\/student-papers\/([^/]+)\/video-hint\/([^/]+)$/, ({ params }) => {
  const question = questionById.get(params[1]);
  const sp = getStudentPaper(params[0]);
  const second = sp
    ? attemptsFor(sp).find(
        (a) => a.questionId === params[1] && a.attemptIndex === 2 && a.isCorrect === false,
      )
    : undefined;
  if (!question || question.type !== 'MCQ' || !second) return { video: null };
  // The stage demo's questions carry a video chosen for each; a search would
  // stand in front of it, so the exam shows that one instead.
  if (demoTheoryFor(question.text)) return { video: null };
  const subtopic = question.subtopicName ?? '';
  const query = `${question.board} Class ${question.grade === 'TEN' ? '10' : '12'} ${subtopic} common mistakes explained`;
  return {
    video: {
      url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      query,
      focus: `How ${subtopic.toLowerCase() || 'this idea'} applies before any numbers go in — the step both answers skipped.`,
    },
  };
});

/**
 * The theory note for this question. The product asks a model to teach the
 * idea the question tests without solving it; with no model here the note is
 * written from the question's sub-topic, so a demo's drawer shows the same
 * "For this question" section above the sub-topic reference.
 */
route('GET', /^\/student-papers\/([^/]+)\/theory-hint\/([^/]+)$/, ({ params }) => {
  const question = questionById.get(params[1]);
  const sp = getStudentPaper(params[0]);
  const second = sp
    ? attemptsFor(sp).find(
        (a) => a.questionId === params[1] && a.attemptIndex === 2 && a.isCorrect === false,
      )
    : undefined;
  if (!question || !second) return { theory: null };
  // The stage demo's questions carry a note written for each of them.
  const written = demoTheoryFor(question.text);
  if (written) return { theory: written };
  const subtopic = question.subtopicName || question.topicName || 'this idea';
  return {
    theory: {
      title: subtopic,
      explanation:
        `This question tests ${subtopic.toLowerCase()}${question.topicName ? `, from ${question.topicName}` : ''}. ` +
        'Before working anything out, say which rule applies and what each quantity in the question stands for. ' +
        'Then apply the rule one step at a time, checking each step against what the question gives you.',
      keyPoints: [
        `Name the ${subtopic.toLowerCase()} rule the question needs`,
        'Write down what is given and what is asked',
        'Check your result fits the question before choosing',
      ],
    },
  };
});
route('POST', /^\/student-papers\/([^/]+)\/submit$/, ({ params }) => {
  const sp = getStudentPaper(params[0]);
  if (sp) {
    sp.status = 'submitted';
    sp.submittedAt = new Date().toISOString();
    STUDENT_PAPERS.set(sp.id, sp);
    // Kept across the persona switch, so the teacher's analytics see it.
    saveSittings();
  }
  return { ok: true };
});

route('PATCH', /^\/student-papers\/([^/]+)\/time$/, () => ({ ok: true }));
route('POST', /^\/student-papers\/([^/]+)\/integrity$/, () => ({ ok: true }));
route('POST', /^\/student-papers\/([^/]+)\/questions\/([^/]+)\/start$/, () => ({ ok: true }));

route('GET', /^\/jobs\/([^/]+)$/, ({ params }): JobStatus => ({
  jobId: params[0],
  state: 'completed',
  result: null,
}));

route('POST', /^\/questions\/([^/]+)\/report$/, () => ({ ok: true }));
route(
  'GET',
  /^\/questions\/([^/]+)\/examples$/,
  ({ params }) => questionById.get(params[0])?.workedExamples ?? [],
);
route('GET', /^\/questions\/([^/]+)\/parent$/, ({ params }) => {
  const q = questionById.get(params[0]);
  return {
    parent: q
      ? {
          id: `${q.id}_parent`,
          text: `The board question this drill was cut from: ${q.text}`,
          correctAnswer: q.correctAnswer,
          workedExamples: q.workedExamples,
        }
      : null,
  };
});

// ─────────────────────────── reports ───────────────────────────

function header(spId: string): ReportHeader {
  const sp = getStudentPaper(spId);
  const paper = sp ? paperById.get(sp.paperId) : null;
  return {
    studentPaperId: spId,
    board: paper?.board ?? 'CBSE',
    grade: paper?.grade ?? 'TEN',
    paperTitle: paper?.title ?? 'Practice paper',
  };
}

function reportRows(spId: string) {
  const sp = getStudentPaper(spId);
  if (!sp) return [];
  const results = resultsFor(sp);
  const attempts = attemptsFor(sp);
  return results.map((result, i) => {
    const q = questionById.get(result.questionId)!;
    const seconds = attempts
      .filter((a) => a.questionId === result.questionId)
      .reduce((sum, a) => sum + a.secondsTaken, 0);
    return { result, question: q, qNumber: i + 1, seconds };
  });
}

const BAND_OF: Record<BinColor, 'greenPurple' | 'blue' | 'orangePink'> = {
  GREEN: 'greenPurple',
  PURPLE: 'greenPurple',
  BLUE: 'blue',
  ORANGE: 'orangePink',
  PINK: 'orangePink',
};

/**
 * The mastery sheet — the only report the prototype's student surfaces open.
 *
 * The four endpoints below still answer, because `apps/web` components other
 * than ReportPage read them (the dashboard's analytics card, the teacher's
 * views). What changed is where a submitted paper LANDS.
 */
route('GET', /^\/reports\/([^/]+)\/mastery-sheet$/, ({ params }) => {
  const sheet = buildMasterySheet(params[0]);
  if (!sheet) throw new Error('That paper has not been submitted yet.');
  return sheet;
});

/** The Progress tab's paper picker. */
route('GET', /^\/students\/([^/]+)\/mastery-sheets$/, ({ params }) => listMasterySheets(params[0]));

route('GET', /^\/reports\/([^/]+)\/marks-breakdown$/, ({ params }): MarksBreakdownReport => {
  const rows = reportRows(params[0]);
  const bandSummary = {
    greenPurple: { earned: 0, possible: 0, count: 0 },
    blue: { earned: 0, possible: 0, count: 0 },
    orangePink: { earned: 0, possible: 0, count: 0 },
  };
  const byBand = { greenPurple: 0, blue: 0, orangePink: 0 };
  const lostByTopic = new Map<string, { name: string; lost: number }>();

  for (const row of rows) {
    const band = BAND_OF[row.result.finalBin];
    bandSummary[band].earned += row.result.earnedMarks;
    bandSummary[band].possible += row.question.maxMarks;
    bandSummary[band].count += 1;
    const lost = row.question.maxMarks - row.result.earnedMarks;
    byBand[band] += lost;
    const chapter = chapterById.get(subtopicById.get(row.question.subtopicId)!.chapterId)!;
    const entry = lostByTopic.get(chapter.id) ?? { name: chapter.name, lost: 0 };
    entry.lost += lost;
    lostByTopic.set(chapter.id, entry);
  }

  const totalEarned = rows.reduce((s, r) => s + r.result.earnedMarks, 0);
  const totalPossible = rows.reduce((s, r) => s + r.question.maxMarks, 0) || 1;

  return {
    header: header(params[0]),
    totalEarned,
    totalPossible,
    percentage: Math.round((totalEarned / totalPossible) * 100),
    bandSummary,
    lostMarksBreakdown: {
      byBand,
      topLostTopics: [...lostByTopic.entries()]
        .map(([topicId, v]) => ({ topicId, name: v.name, lost: v.lost }))
        .sort((a, b) => b.lost - a.lost)
        .slice(0, 4),
    },
    improvementNote:
      'Most of the lost marks sit in questions you solved on the second attempt. Clearing those on the first attempt is worth about 12 marks.',
  };
});

route('GET', /^\/reports\/([^/]+)\/question-wise$/, ({ params }): QuestionWiseReport => ({
  header: header(params[0]),
  rows: reportRows(params[0]).map((row) => {
    const chapter = chapterById.get(subtopicById.get(row.question.subtopicId)!.chapterId)!;
    return {
      questionId: row.question.id,
      topicName: chapter.name,
      subtopicName: row.question.subtopicName ?? '',
      qNumber: row.qNumber,
      type: row.question.type,
      allocatedSeconds: row.question.allocatedSeconds,
      secondsTaken: row.seconds,
      overTime: row.result.overTime,
      marksEarned: row.result.earnedMarks,
      maxMarks: row.question.maxMarks,
      finalBin: row.result.finalBin,
    };
  }),
}));

route('GET', /^\/reports\/([^/]+)\/topic-wise$/, ({ params }): TopicWiseReport => {
  const rows = reportRows(params[0]);
  const byChapter = new Map<string, ReturnType<typeof reportRows>>();
  for (const row of rows) {
    const chapterId = subtopicById.get(row.question.subtopicId)!.chapterId;
    byChapter.set(chapterId, [...(byChapter.get(chapterId) ?? []), row]);
  }
  const topics = [...byChapter.entries()].map(([chapterId, list]) => {
    const counts = emptyBins();
    for (const row of list) counts[row.result.finalBin] += 1;
    const dominantBin = BIN_ORDER.reduce((best, bin) => (counts[bin] > counts[best] ? bin : best));
    return {
      topicId: chapterId,
      topicName: chapterById.get(chapterId)!.name,
      dominantBin,
      totalEarned: list.reduce((s, r) => s + r.result.earnedMarks, 0),
      totalPossible: list.reduce((s, r) => s + r.question.maxMarks, 0),
      questions: list.map((row) => ({
        questionId: row.question.id,
        subtopicName: row.question.subtopicName ?? '',
        finalBin: row.result.finalBin,
        marksEarned: row.result.earnedMarks,
        maxMarks: row.question.maxMarks,
      })),
    };
  });
  const ranked = [...topics].sort(
    (a, b) => b.totalEarned / (b.totalPossible || 1) - a.totalEarned / (a.totalPossible || 1),
  );
  const name = (t: (typeof topics)[number]) => ({ topicId: t.topicId, topicName: t.topicName });
  return {
    header: header(params[0]),
    topics,
    strongestTopic: ranked[0] ? name(ranked[0]) : null,
    watchTopics: ranked.slice(1, 3).map(name),
    weakestTopics: ranked.slice(-2).map(name),
  };
});

route('GET', /^\/reports\/([^/]+)\/time-analysis$/, ({ params }): TimeAnalysisReport => {
  const rows = reportRows(params[0]);
  return {
    header: header(params[0]),
    answeringSeconds: rows.reduce((s, r) => s + r.seconds, 0),
    hintSeconds: 214,
    videoSeconds: 386,
    theorySeconds: 142,
    perQuestion: rows.map((row) => ({
      questionId: row.question.id,
      qNumber: row.qNumber,
      allocatedSeconds: row.question.allocatedSeconds,
      secondsTaken: row.seconds,
      overTime: row.result.overTime,
    })),
  };
});

// ─────────────────────────── student dashboard ───────────────────────────

// ── Task cards ──
//
// Every question a student finishes becomes a card, as `finalizeAttempt` makes
// one in the product. The mock used to answer with forty seeded questions and
// nothing else, so a paper the student had just sat never reached Practice →
// Cards. Their own questions now come first — the band they earned, the answer
// they gave, the hint, theory and video — then the seeded deck.
//
// A card's moves are kept too. Every card action refetches the list, and the
// list was rebuilt from scratch each time, so a card moved or reviewed snapped
// straight back. What changed is stored per card under the prototype's prefix.

type CardDTO = TaskCardDTO & Record<string, unknown>;

interface CardChange {
  currentBin?: BinColor;
  dueDate?: string;
  lastReviewedAt?: string;
  reviewCount?: number;
  movedToGreenByStudent?: boolean;
  confirmedGreen?: boolean;
}

const CARDS_KEY = 'cwy_prototype_cards';

function readCardChanges(): Record<string, CardChange> {
  try {
    const raw = localStorage.getItem(CARDS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, CardChange>) : {};
  } catch {
    return {};
  }
}

const CARD_CHANGES = readCardChanges();

function saveCardChange(cardId: string, change: CardChange): void {
  CARD_CHANGES[cardId] = { ...CARD_CHANGES[cardId], ...change };
  try {
    localStorage.setItem(CARDS_KEY, JSON.stringify(CARD_CHANGES));
  } catch {
    // Storage blocked: kept for this page load.
  }
}

const cardId = (studentId: string, questionId: string) => `card_${studentId}_${questionId}`;

function cardFor(
  studentId: string,
  q: MockQuestion,
  fields: { bin: BinColor; due: string; reviewedAt: string; reviews: number; answer: string },
): CardDTO {
  const subtopic = subtopicById.get(q.subtopicId)!;
  const chapter = chapterById.get(subtopic.chapterId)!;
  return {
    id: cardId(studentId, q.id),
    questionId: q.id,
    currentBin: fields.bin,
    dueDate: fields.due,
    lastReviewedAt: fields.reviewedAt,
    easeFactor: 2.5,
    reviewCount: fields.reviews,
    movedToGreenByStudent: false,
    confirmedGreen: fields.bin === 'GREEN',
    subjectId: chapter.subjectId,
    topicId: chapter.id,
    topicName: chapter.name,
    subtopicId: subtopic.id,
    subtopicName: subtopic.name,
    questionText: q.text,
    questionType: q.type,
    options: q.options ?? null,
    correctAnswer: q.correctAnswer,
    submittedAnswer: fields.answer,
    earnedMarks: Math.round(q.maxMarks * BIN_MARK_FRACTION[fields.bin]),
    maxMarks: q.maxMarks,
    tipsText: q.tipsText,
    videoRef: q.videoRef,
    theoryRef: q.theoryRef,
    scaffoldSetRef: `scaffold/${subtopic.id}`,
  } as CardDTO;
}

/** What the student answered last on a question, as a card shows it. */
function lastAnswerOn(q: MockQuestion, attempts: Attempt[]): string {
  const last = attempts
    .filter((a) => a.questionId === q.id)
    .sort((a, b) => b.attemptIndex - a.attemptIndex)[0];
  if (!last || last.answerMethod === 'SKIPPED' || last.submittedAnswer == null) return 'Left blank';
  if (q.type === 'MCQ') return q.options?.[Number(last.submittedAnswer)] ?? 'Left blank';
  return String(last.submittedAnswer);
}

/** Every card this student holds: the questions they finished here, then the seeded deck. */
function cardsFor(studentId: string, board: string, grade: string): CardDTO[] {
  const own: CardDTO[] = [];
  const seen = new Set<string>();
  const sittings = [...STUDENT_PAPERS.values()]
    .filter((sp) => sp.studentId === studentId && sp.id.startsWith('sp_live_'))
    .sort((a, b) => (b.submittedAt ?? b.startedAt).localeCompare(a.submittedAt ?? a.startedAt));
  for (const sp of sittings) {
    const attempts = attemptsFor(sp);
    const closedAt = sp.submittedAt ?? new Date().toISOString();
    for (const result of resultsFor(sp)) {
      const q = questionById.get(result.questionId);
      if (!q || seen.has(q.id) || !subtopicById.get(q.subtopicId)) continue;
      seen.add(q.id);
      own.push(
        cardFor(studentId, q, {
          bin: result.finalBin,
          // Due now: a card is for reviewing what was just got wrong.
          due: closedAt,
          reviewedAt: closedAt,
          reviews: 0,
          answer: lastAnswerOn(q, attempts),
        }),
      );
    }
  }

  const pool = ALL_QUESTIONS.filter(
    (q) => q.board === board && q.grade === grade && !seen.has(q.id),
  ).slice(0, 40);
  const seeded = pool.map((q, i) => {
    const bin = binFor(studentId, q.id);
    const due = new Date();
    due.setDate(due.getDate() + (i % 5) - 2);
    return cardFor(studentId, q, {
      bin,
      due: due.toISOString(),
      reviewedAt: ago(pick(`${q.id}rev`, 1, 20)),
      reviews: pick(`${q.id}count`, 0, 6),
      answer: bin === 'PINK' ? 'Left blank' : 'Student’s answer',
    });
  });

  return [...own, ...seeded].map((card) => ({ ...card, ...CARD_CHANGES[card.id] }));
}

/** The caller's own card, or nothing — a card id names one student's card. */
function myCard(id: string): CardDTO | null {
  const persona = me();
  const board = persona.account.membership?.board ?? 'CBSE';
  const grade = persona.account.membership?.grade ?? 'TEN';
  return cardsFor(persona.account.id, board, grade).find((c) => c.id === id) ?? null;
}

/** Apply a change to a card, keep it, and answer with the card as it now is. */
function changeCard(id: string, change: CardChange): CardDTO {
  const card = myCard(id);
  if (!card) throw new Error('Card not found.');
  saveCardChange(id, change);
  return { ...card, ...change };
}

route('GET', /^\/dashboard\/([^/]+)\/task-cards$/, ({ params, query }) => {
  const persona = me();
  const board = persona.account.membership?.board ?? 'CBSE';
  const grade = persona.account.membership?.grade ?? 'TEN';
  const cards = cardsFor(params[0], board, grade);

  const subject = query.get('subject');
  const bin = query.get('bin');
  const dueOnly = query.get('due') === 'true';
  const now = Date.now();
  return cards.filter(
    (c) =>
      (!subject || c.subjectId === subject) &&
      (!bin || c.currentBin === bin) &&
      (!dueOnly || Date.parse(c.dueDate) <= now),
  );
});

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

route('PATCH', /^\/dashboard\/task-cards\/([^/]+)\/move-to-green$/, ({ params }) =>
  changeCard(params[0], { currentBin: 'GREEN', movedToGreenByStudent: true }),
);
route('PATCH', /^\/dashboard\/task-cards\/([^/]+)\/move$/, ({ params, body }) => {
  const target = (BIN_ORDER as readonly string[]).includes(String(body.targetBin))
    ? (body.targetBin as BinColor)
    : 'GREEN';
  return changeCard(params[0], { currentBin: target, movedToGreenByStudent: target === 'GREEN' });
});
route('POST', /^\/dashboard\/task-cards\/([^/]+)\/review$/, ({ params, body }) => {
  const card = myCard(params[0]);
  const recalled = Boolean(body.recalled);
  return changeCard(params[0], {
    currentBin: recalled ? 'GREEN' : 'BLUE',
    reviewCount: (card?.reviewCount ?? 0) + 1,
    lastReviewedAt: new Date().toISOString(),
    // Recalled pushes the next review out; forgotten brings it back tomorrow.
    dueDate: inDays(recalled ? 3 : 1),
  });
});
route('POST', /^\/dashboard\/task-cards\/([^/]+)\/reattempt$/, ({ params, body }) => {
  const card = myCard(params[0]);
  const q = card ? questionById.get(card.questionId) : undefined;
  // The client sends `selectedIdx`; this read `answer`, so every reattempt was wrong.
  const chosen = Number(body.selectedIdx ?? body.answer);
  const isCorrect = q?.type === 'MCQ' ? chosen === q.correctOptionIdx : true;
  return {
    isCorrect,
    card: changeCard(params[0], {
      currentBin: isCorrect ? 'GREEN' : 'BLUE',
      confirmedGreen: isCorrect,
      lastReviewedAt: new Date().toISOString(),
      dueDate: inDays(isCorrect ? 3 : 1),
    }),
  };
});

route('GET', /^\/dashboard\/([^/]+)\/study-plan$/, ({ params }): DailyStudyPlanDTO => {
  const { board, grade } = scopeFromQueryOrMe(new URLSearchParams());
  const pool = ALL_QUESTIONS.filter((q) => q.board === board && q.grade === grade);
  const items = pool.slice(0, 3).map((q) => ({
    type: 'due_review' as const,
    questionId: q.id,
    label: `Review · ${q.subtopicName}`,
    estSeconds: q.allocatedSeconds,
  }));
  const weak = ALL_CHAPTERS.filter((c) => subjectById.get(c.subjectId)?.grade === grade).slice(
    0,
    2,
  );
  const weakItems = weak.map((c) => ({
    type: 'weak_topic' as const,
    topicId: c.id,
    label: `Practice · ${c.name}`,
    estSeconds: 600,
  }));
  const all = [...items, ...weakItems];
  return {
    id: `plan_${params[0]}_${todayKey()}`,
    studentId: params[0],
    dayKey: todayKey(),
    items: all,
    focusTopics: weak.map((c) => c.name),
    estTotalSeconds: all.reduce((s, i) => s + i.estSeconds, 0),
    generatedAt: new Date().toISOString(),
  };
});

route('GET', /^\/dashboard\/([^/]+)\/weekly-sheet$/, ({ params, query }): WeeklySheetDTO => {
  const { grade } = scopeFromQueryOrMe(new URLSearchParams());
  const subtopics = ALL_CHAPTERS.filter((c) => subjectById.get(c.subjectId)?.grade === grade)
    .flatMap((c) => c.subtopics)
    .slice(0, 5);
  return {
    id: `sheet_${params[0]}`,
    studentId: params[0],
    weekKey: query.get('weekKey') ?? '2026-W34',
    sections: subtopics.map((st) => ({
      subtopicId: st.id,
      subtopicName: st.name,
      formulas: [
        `Standard result for ${st.name.toLowerCase()}`,
        'Check the condition before applying it',
      ],
      commonErrors: ['Unit conversion skipped', 'Sign error while transposing'],
      workedExample: `A two-mark question on ${st.name.toLowerCase()} solved in three steps.`,
    })),
    generatedAt: new Date().toISOString(),
  };
});

route('GET', /^\/dashboard\/([^/]+)\/analytics-summary$/, ({ query }): AnalyticsSummary => {
  const { board, grade } = scopeFromQueryOrMe(query);
  const subjects = subjectsFor(board, grade);
  return {
    totalAttempts: 486,
    subjectBreakdown: subjects.map((s) => ({
      subjectId: s.id,
      subjectName: s.name,
      attempts: pick(`${s.id}att`, 40, 180),
      masteryPct: pick(`${s.id}mast`, 38, 92),
    })),
    topicBreakdown: subjects
      .flatMap((s) => s.units.flatMap((u) => u.chapters.map((c) => ({ s, c }))))
      .slice(0, 12)
      .map(({ s, c }) => ({
        topicId: c.id,
        topicName: c.name,
        subjectId: s.id,
        subjectName: s.name,
        attempts: pick(`${c.id}att`, 6, 40),
        masteryPct: pick(`${c.id}mast`, 20, 96),
      })),
    commonErrors: ALL_QUESTIONS.slice(0, 6).map((q) => ({
      description: q.commonErrors[0].description,
      subtopicName: q.subtopicName ?? '',
      frequency: q.commonErrors[0].frequency,
    })),
  };
});

route('GET', /^\/students\/([^/]+)\/progress-dashboard$/, ({ params }): ProgressDashboard => {
  const sid = params[0];
  const persona = me();
  const board = persona.account.membership?.board ?? 'CBSE';
  const grade = persona.account.membership?.grade ?? 'TEN';
  const papers = papersFor(board, grade, 'pyq');
  return {
    eligible: true,
    papers: papers.map((p, i) => {
      const sp = {
        id: studentPaperId(sid, p.id),
        paperId: p.id,
        studentId: sid,
        status: 'submitted' as const,
        startedAt: '',
        submittedAt: null,
      };
      const results = resultsFor(sp);
      const counts = emptyBins();
      for (const r of results) counts[r.finalBin] += 1;
      const earned = results.reduce((s, r) => s + r.earnedMarks, 0);
      return {
        paperId: p.id,
        studentPaperId: sp.id,
        date: ago(60 - i * 18),
        percentage: Math.round((earned / (p.totalMarks || 1)) * 100),
        binCounts: counts,
      };
    }),
    confidenceBands: ALL_CHAPTERS.filter((c) => subjectById.get(c.subjectId)?.grade === grade)
      .slice(0, 6)
      .map((c) => ({
        topicId: c.id,
        topicName: c.name,
        points: papers.map((p, i) => ({
          studentPaperId: studentPaperId(sid, p.id),
          date: ago(60 - i * 18),
          band: pickOne(`${c.id}${p.id}band`, ['ORANGE_PINK', 'BLUE', 'GREEN'] as const),
        })),
      })),
    effortMetrics: { totalHours: 63.5, avgSessionMin: 34, daysPerWeek: 5 },
  };
});

route('GET', /^\/garden$/, () => ({
  streak: 6,
  longestStreak: 14,
  lastActive: todayKey(),
  todayXP: 70,
  history: recentDayKeys(21).filter((_, i) => i % 4 !== 0),
  dailyGoal: 100,
}));
route('POST', /^\/garden\/water$/, ({ body }) => ({
  streak: 6,
  longestStreak: 14,
  lastActive: todayKey(),
  todayXP: 70 + Number(body.xp ?? 0),
  history: recentDayKeys(21).filter((_, i) => i % 4 !== 0),
  dailyGoal: 100,
}));

// ─────────────────────────── practice, drills, scaffold ───────────────────────────

route('GET', /^\/practice\/topics$/, (): PracticeTopic[] => {
  const persona = me();
  const board = persona.account.membership?.board ?? 'CBSE';
  const grade = persona.account.membership?.grade ?? 'TEN';
  return subjectsFor(board, grade).flatMap((s) =>
    s.units.flatMap((u) =>
      u.chapters.map((c) => ({
        topicId: c.id,
        name: c.name,
        subjectId: s.id,
        frequencyCount: c.subtopics.reduce((sum, st) => sum + st.frequencyCount, 0),
        confidenceBand: pickOne(`${c.id}band`, ['GREEN', 'BLUE', 'ORANGE_PINK', null] as const),
      })),
    ),
  );
});

// One row per sub-topic, as the API answers: every sub-topic holds two
// questions, so the first eight questions listed four sub-topics twice — and
// React keys the list by sub-topic.
route('GET', /^\/practice\/formulas$/, (): FormulaItem[] =>
  [...new Map(ALL_QUESTIONS.map((q) => [q.subtopicId, q])).values()]
    .slice(0, 8)
    .map((q, i) => ({
      subtopicId: q.subtopicId,
      subtopicName: q.subtopicName ?? '',
      theoryRef: q.theoryRef ?? null,
      lastFailedAt: ago(i + 1),
    })),
);

/**
 * Practice-topic common errors, as the nightly job would have written them for
 * this school. Hand-written for a few topics so the briefing reads like the real
 * thing; every other topic answers with the empty "not enough practice yet"
 * state, which is the one most students will meet first.
 */
const COMMON_ERRORS_BY_TOPIC: Record<
  string,
  { title: string; misconception: string; howToAvoid: string; students: number }[]
> = {
  'Quadratic equations': [
    {
      title: 'Dropping the negative root',
      misconception:
        'Taking the square root of both sides gives only the positive value, so one root of the equation is lost.',
      howToAvoid:
        'Write ± the moment you take a square root, and check that you end with two roots (or one repeated root).',
      students: 14,
    },
    {
      title: 'Discriminant sign read the wrong way',
      misconception:
        'A negative discriminant is taken to mean two negative roots, rather than no real roots at all.',
      howToAvoid:
        'Remember the discriminant decides how many real roots exist, not their signs — check b² − 4ac first.',
      students: 9,
    },
    {
      title: 'Sum and product of roots swapped',
      misconception: 'The sum of roots is written as c/a and the product as −b/a.',
      howToAvoid: 'Recall sum = −b/a and product = c/a, and test them on a simple equation you can factorise.',
      students: 6,
    },
  ],
  'Pair of linear equations': [
    {
      title: 'Consistency conditions confused',
      misconception:
        'Equal ratios a₁/a₂ = b₁/b₂ are taken to mean a unique solution, when they mean parallel or coincident lines.',
      howToAvoid:
        'Compare all three ratios: unequal first two means one solution; all three equal means infinitely many.',
      students: 11,
    },
    {
      title: 'Sign lost while substituting',
      misconception:
        'When one variable is substituted into the other equation, the minus sign in front of the bracket is not distributed.',
      howToAvoid: 'Put the substituted expression in brackets and expand it as a separate step.',
      students: 7,
    },
  ],
  'Real numbers': [
    {
      title: 'HCF and LCM relation misapplied',
      misconception:
        'HCF × LCM = product of the numbers is used for three numbers, where it only holds for two.',
      howToAvoid: 'Use the product rule only for a pair; for three numbers, work from prime factorisation.',
      students: 8,
    },
  ],
};

route('GET', /^\/practice\/topics\/([^/]+)\/common-errors$/, ({ params }): TopicCommonErrorsDTO => {
  const chapter = chapterById.get(params[0]) ?? ALL_CHAPTERS[0];
  const authored = COMMON_ERRORS_BY_TOPIC[chapter.name] ?? [];
  const questionIds = ALL_QUESTIONS.filter((q) =>
    chapter.subtopics.some((st) => st.id === q.subtopicId),
  ).map((q) => q.id);

  const errors = authored.map((e, i) => ({
    title: e.title,
    misconception: e.misconception,
    howToAvoid: e.howToAvoid,
    students: e.students,
    attempts: e.students * 2 + (3 - i),
    questionIds: questionIds.slice(i, i + 2 + (i % 2)),
  }));
  const hasSummary = errors.length > 0;
  return {
    topicId: chapter.id,
    topicName: chapter.name,
    errors,
    sampleSize: errors.reduce((sum, e) => sum + e.attempts, 0) + (hasSummary ? 7 : 0),
    studentCount: hasSummary ? Math.max(...errors.map((e) => e.students)) + 5 : 0,
    // Tonight's 01:30 IST run, give or take.
    refreshedAt: hasSummary ? new Date(Date.now() - 9 * 3_600_000).toISOString() : null,
  };
});

route('GET', /^\/practice\/subtopics\/([^/]+)\/resources$/, ({ params }) => {
  const st = subtopicById.get(params[0]);
  const chapter = st ? chapterById.get(st.chapterId) : undefined;
  const subject = chapter ? subjectById.get(chapter.subjectId) : undefined;
  return {
    theoryRefs: st ? [`${st.name} — one-page note`, `${st.name} — solved board questions`] : [],
    videoRefs: st ? [videoSearchFor(subject?.name ?? '', chapter?.name ?? '', st.name)] : [],
  };
});

route('POST', /^\/practice\/sessions$/, ({ body }): PracticeSessionResponse => {
  const chapter = chapterById.get(String(body.topicId ?? '')) ?? ALL_CHAPTERS[0];
  const questions = ALL_QUESTIONS.filter((q) =>
    chapter.subtopics.some((st) => st.id === q.subtopicId),
  );
  return {
    session: {
      id: `practice_${chapter.id}_${Date.now()}`,
      paperId: `paper_practice_${chapter.id}`,
      studentId: me().account.id,
    },
    topic: { id: chapter.id, name: chapter.name, subjectId: chapter.subjectId },
    questions: questions.map(stripQuestion),
  };
});

route('POST', /^\/practice\/sessions\/([^/]+)\/attempts$/, ({ body }): PracticeAttemptResult => {
  const q = questionById.get(String(body.questionId ?? ''));
  const isCorrect = q?.type === 'MCQ' ? Number(body.answer) === q.correctOptionIdx : true;
  return {
    isCorrect,
    bin: isCorrect ? 'GREEN' : 'BLUE',
    support: isCorrect
      ? null
      : {
          tipsText: q?.tipsText ?? undefined,
          theoryRef: q?.theoryRef ?? undefined,
          videoRef: q?.videoRef ?? undefined,
        },
  };
});

route('GET', /^\/drills\/weak-tags$/, () =>
  ALL_CHAPTERS.slice(0, 8).map((c) => ({
    tag: c.name,
    count: pick(`${c.id}weak`, 2, 12),
  })),
);

route('POST', /^\/drills\/start$/, () => {
  const mcqs = ALL_QUESTIONS.filter((q) => q.type === 'MCQ').slice(0, 8);
  return {
    session: { id: `drill_${Date.now()}` },
    tags: [...new Set(mcqs.map((q) => q.tags[0]))],
    questions: mcqs.map((q) => ({
      id: q.id,
      text: q.text,
      options: q.options,
      tags: q.tags,
      maxMarks: q.maxMarks,
    })),
  };
});

route('GET', /^\/scaffold\/topics$/, ({ query }): ScaffoldTopic[] => {
  const subject = subjectById.get(query.get('subjectId') ?? '');
  const fromTopicId = query.get('fromTopicId');
  const chapters = (subject?.units ?? []).flatMap((u) => u.chapters);
  const fromIndex = chapters.findIndex((c) => c.id === fromTopicId);
  return chapters.map((c, i) => ({
    topicId: c.id,
    name: c.name,
    order: i + 1,
    isPrerequisite: fromIndex >= 0 && i < fromIndex,
    confidenceBand: pickOne(`${c.id}sband`, ['GREEN', 'BLUE', 'ORANGE_PINK', null] as const),
    subtopics: c.subtopics.map((st) => ({ subtopicId: st.id, name: st.name })),
  }));
});

route('GET', /^\/scaffold\/([^/]+)\/levels$/, ({ params }): ScaffoldLevelSummary[] => {
  const st = subtopicById.get(params[0]);
  const chapter = st ? chapterById.get(st.chapterId) : null;
  const subject = chapter ? subjectById.get(chapter.subjectId) : null;
  return [1, 2, 3, 4].map((level) => ({
    id: `lvl_${params[0]}_${level}`,
    level,
    theoryNote: LEVEL_NOTES[level - 1].replace('%s', st?.name.toLowerCase() ?? 'this idea'),
    board: subject?.board ?? 'CBSE',
    grade: subject?.grade ?? 'TEN',
  }));
});

const LEVEL_NOTES = [
  'Ground zero: what %s actually means, in one sentence and one picture.',
  'The standard form: recognise %s when a question does not name it.',
  'Two-step problems: %s combined with one other idea from the chapter.',
  'Board level: a full-marks answer on %s, written the way an examiner reads it.',
];

route('GET', /^\/scaffold\/([^/]+)\/levels\/([^/]+)$/, ({ params }): ScaffoldLevelDetail => {
  const st = subtopicById.get(params[0]);
  const level = Number(params[1]) || 1;
  const pool = ALL_QUESTIONS.filter((q) => q.subtopicId === params[0]);
  return {
    level,
    theoryNote: LEVEL_NOTES[Math.min(level, 4) - 1].replace(
      '%s',
      st?.name.toLowerCase() ?? 'this idea',
    ),
    workedExamples: pool[0]?.workedExamples ?? [],
    practiceQuestions: pool.map(stripQuestion),
    sidebranchQuestions: ALL_QUESTIONS.filter(
      (q) => q.subtopicId !== params[0] && st && chapterOf(q.subtopicId) === st.chapterId,
    )
      .slice(0, 2)
      .map(stripQuestion),
  };
});

function chapterOf(subtopicId: string): string {
  return subtopicById.get(subtopicId)?.chapterId ?? '';
}

route('POST', /^\/scaffold\/([^/]+)\/attempt$/, ({ body }) => {
  const q = questionById.get(String(body.questionId ?? ''));
  const isCorrect = q?.type === 'MCQ' ? Number(body.answer) === q.correctOptionIdx : true;
  return { isCorrect, nextAction: isCorrect ? 'advance' : 'sidebranch' };
});

route('GET', /^\/diagnostic\/status$/, () => ({ completed: false }));
route('POST', /^\/diagnostic$/, () => {
  const session = openSession(REFERENCE_PAPER.id, me().account.id);
  return { studentPaperId: session.id, questionCount: REFERENCE_PAPER.questionIds.length };
});

route('GET', /^\/challenge\/papers$/, () => {
  const persona = me();
  const board = persona.account.membership?.board ?? 'CBSE';
  const grade = persona.account.membership?.grade ?? 'TEN';
  // Beat your best: CWY's own full papers only — never a teacher's, a mini
  // test or the diagnostic (`beatYourBestPaperWhere` in the API).
  const offered = papersFor(board, grade).filter(
    (p) =>
      p.mode === 'EXAM' && p.source !== 'diagnostic' && !isTeacherSet(p) && !isWithdrawn(p.id),
  );
  return offered.map((p) => {
    const attempts = pick(`${p.id}attempts`, 0, 4);
    return {
      paperId: p.id,
      title: p.title,
      mode: p.mode,
      examYear: p.examYear,
      totalMarks: p.totalMarks,
      questionCount: p.questionIds.length,
      attempts,
      submittedAttempts: Math.max(0, attempts - 1),
      best:
        attempts > 0
          ? {
              mastered: pick(`${p.id}mast`, 2, p.questionIds.length),
              earnedMarks: pick(`${p.id}marks`, 10, p.totalMarks),
              fastestSeconds: pick(`${p.id}sec`, 600, p.totalSeconds),
            }
          : null,
    };
  });
});

// ─────────────────────────── AI surfaces ───────────────────────────

const TUTOR_LINES = [
  'Start from what the question gives you. Write those two quantities down before anything else — most of the marks here are lost by substituting too early.',
  'You are one step away. The relation you need connects the two quantities you just listed; try writing it out and see which term is unknown.',
  'That is the right idea. Now check the units before you finish — an answer in the wrong unit reads as a wrong answer in a board script.',
  'Let us go back one level. Can you state the definition in your own words? Once that is sharp, the question becomes a single substitution.',
];

// The topic tutor stays scripted: only the Pink-card tutor is wired to a model.
route('POST', /^\/tutor\/topic$/, ({ body }) => {
  const history = Array.isArray(body.studentHistory) ? body.studentHistory : [];
  return {
    tutorMessage: TUTOR_LINES[history.length % TUTOR_LINES.length],
    suggestScaffold: history.length >= 3,
  };
});

/**
 * The Pink-card AI Tutor — a real model, through the dev server.
 *
 * The gate is the product route's (`routes/tutor.ts`): the question must be in
 * the CALLER's Pink bucket, checked on every turn because cards move. Then only
 * the question's display text — never its answer key — goes to
 * `/__prototype-ai/tutor` (`vite.config.ts`), which runs the product's own
 * `tutorReply()` on OpenAI with the key held server-side.
 */
route('POST', /^\/tutor\/session$/, async ({ body }) => {
  const persona = me();
  const board = persona.account.membership?.board ?? 'CBSE';
  const grade = persona.account.membership?.grade ?? 'TEN';
  const questionId = String(body.questionId ?? '');
  const card = cardsFor(persona.account.id, board, grade).find((c) => c.questionId === questionId);
  if (!card || card.currentBin !== 'PINK') {
    throw new Error('The AI Tutor is only available for a question in your Pink bucket.');
  }
  const question = questionById.get(questionId);
  if (!question) throw new Error('Question not found.');

  let res: Response;
  try {
    res = await fetch('/__prototype-ai/tutor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        board,
        grade,
        history: Array.isArray(body.studentHistory) ? body.studentHistory : [],
        question: {
          prompt: question.text,
          options: question.type === 'MCQ' ? (question.options ?? null) : null,
          topicName: question.topicName ?? '',
          subtopicName: question.subtopicName ?? '',
        },
      }),
    });
  } catch {
    throw new Error('The AI Tutor needs the prototype’s dev server (pnpm --filter @cwy/prototype dev).');
  }
  const data = (await res.json().catch(() => null)) as
    | { tutorMessage: string; suggestScaffold: boolean; error?: string }
    | null;
  if (!res.ok || !data) {
    throw new Error(
      data?.error ??
        'The AI Tutor needs the prototype’s dev server (pnpm --filter @cwy/prototype dev).',
    );
  }
  return { tutorMessage: data.tutorMessage, suggestScaffold: data.suggestScaffold };
});

route('POST', /^\/uploads\/(presign|doubt-presign|paper-presign)$/, ({ params, body }) => ({
  // Answered by the dev-server middleware in vite.config.ts, so a real PUT
  // succeeds and the upload progress bar behaves as it does in the product.
  uploadUrl: `/__prototype-upload/${params[0]}`,
  s3Key: `${params[0]}/${me().account.id}/${Date.now()}-${String(body.fileName ?? 'scan.jpg')}`,
}));

route('POST', /^\/doubt$/, () => ({
  problemText:
    'Find the value of k for which the pair of equations 2x + 3y = 7 and (k − 1)x + (k + 2)y = 3k has infinitely many solutions.',
  steps: [
    'For infinitely many solutions the ratios of the coefficients must all be equal.',
    'So 2 / (k − 1) = 3 / (k + 2) = 7 / 3k.',
    'From the first two ratios, 2(k + 2) = 3(k − 1), which gives k = 7.',
    'Checking k = 7 in the third ratio confirms it holds.',
  ],
  finalAnswer: 'k = 7',
  confidence: 0.92,
}));

// ─────────────────────────── teacher console ───────────────────────────

function myClassrooms(): ClassroomDTO[] {
  const persona = me();
  const membershipId = persona.account.membership?.id;
  const mine = CLASSROOMS.filter((c) => c.scope.some((s) => s.membershipId === membershipId));
  // A CWY teacher has no school classrooms; show the first-party ones instead so
  // the console is never empty in a demo.
  return mine.length > 0 ? mine : CLASSROOMS.slice(0, 2);
}

/**
 * The subjects the caller holds in this classroom — what they may set a paper for.
 *
 * The real route (`routes/teacher.ts`, GET /classrooms) answers with the
 * caller's own scope rows; this used to hand back the room's whole scope, so
 * Priya could set a Science paper for 10-A. A caller with no rows here — the
 * demo fallback in `myClassrooms` — keeps the full list.
 */
function subjectsHeld(classroom: ClassroomDTO): ClassroomDTO['scope'] {
  const membershipId = me().account.membership?.id;
  const mine = classroom.scope.filter((s) => s.membershipId === membershipId);
  const rows = mine.length > 0 ? mine : classroom.scope;
  return rows.filter((s, i) => rows.findIndex((r) => r.subjectId === s.subjectId) === i);
}

route('GET', /^\/teacher\/classrooms$/, ({ query }): TeacherClassroomDTO[] => {
  // Last year's classes are listed read-only, to open last year's papers.
  const past = isPastYear(query);
  const membershipId = me().account.membership?.id;
  return myClassrooms().map((c) => ({
    id: past ? `${c.id}_prev` : c.id,
    code: c.code,
    name: c.name,
    board: c.board,
    grade: c.grade,
    studentCount: c.studentCount,
    subjects: subjectsHeld(c).map((s) => ({ id: s.subjectId, name: s.subjectName, units: null })),
    isClassTeacher: Boolean(membershipId && CLASS_TEACHER_OF[c.id] === membershipId),
    readOnly: past,
  }));
});

/**
 * The mock paper each teacher paper was cut from.
 *
 * A draft has no published id, but it still has questions — and reading them
 * off `ALL_PAPERS[0]` instead, as this used to, opened a Science draft full of
 * somebody else's Mathematics.
 */
const SOURCE_PAPER = new Map<string, string>();

/**
 * Papers made in this tab: "Enter manually" starts blank, as the form promises,
 * and an upload lands as a paper ready to review. Both used to answer with the
 * id of the first paper on the list, so a new paper opened full of questions.
 */
const STORED = readPapers();
const CREATED_PAPERS: TeacherPaperListItem[] = STORED.created;

/** What each publish produced, per custom paper id — re-registered on every load. */
const PUBLISHED = new Map(STORED.published);
for (const { paper, questions } of PUBLISHED.values()) registerPaper(paper, questions);

function teacherPapers(): TeacherPaperListItem[] {
  settleReads();
  const membershipId = me().account.membership?.id;
  // A made paper is read by that classroom's teachers of THAT subject — the
  // Science teacher of 10-A does not get the Mathematics teacher's drafts.
  const created = CREATED_PAPERS.filter((p) => {
    const room = myClassrooms().find((c) => c.id === p.classroomId);
    return room ? subjectsHeld(room).some((s) => s.subjectId === p.subjectId) : false;
  });
  return [
    ...created,
    ...myClassrooms().flatMap((classroom, ci) => {
      // A paper belongs to a classroom AND a subject the caller holds there —
      // never to "everything taught in that room". Rule 5, in miniature.
      const mine = classroom.scope.filter((s) => s.membershipId === membershipId);
      const subjectIds = new Set(
        (mine.length > 0 ? mine : classroom.scope).map((s) => s.subjectId),
      );
      return papersFor(classroom.board, classroom.grade, 'teacher')
        .filter((p) => subjectIds.has(p.subjectId))
        .slice(0, 3)
        .map((p, i): TeacherPaperListItem => {
          const id = `cp_${classroom.id}_${p.id}`;
          // A seeded draft the teacher has since published reads as published.
          const live = PUBLISHED.get(id)?.paper.id;
          const published = i < 2 || Boolean(live);
          SOURCE_PAPER.set(id, p.id);
          return {
            id,
            paperId: live ?? (published ? p.id : null),
            title: p.title,
            board: classroom.board,
            grade: classroom.grade,
            source: i === 0 ? 'UPLOAD' : 'MANUAL',
            status: published ? 'published' : i === 2 ? 'review' : 'draft',
            classroomId: classroom.id,
            classroomName: classroom.name,
            subjectId: p.subjectId,
            subjectName: p.subjectName,
            questionCount: p.questionIds.length,
            totalMarks: p.totalMarks,
            createdAt: ago(20 - ci * 3 - i),
            updatedAt: ago(3 + i),
            fileName: i === 0 ? `${p.title}.pdf` : null,
            uploadedAt: i === 0 ? ago(20 - ci * 3 - i) : null,
            hasOriginal: i === 0,
          };
        });
    }),
  ];
}

// ── Academic years, in memory ──
//
// A school runs its own year until its principal starts the next one (the
// product's `startAcademicYear`). The mock keeps that per school slug; the
// teacher console reads it to know which year is current and which are
// read-only history.
const SCHOOL_YEAR = new Map<string, string>();
const yearOfSchool = () =>
  ACADEMIC_YEARS.find((y) => y.id === SCHOOL_YEAR.get(school().slug)) ?? ACADEMIC_YEAR;
const isPastYear = (query: URLSearchParams) => {
  const year = query.get('year');
  return Boolean(year && year !== yearOfSchool().id);
};

/**
 * Last year's papers, as the teacher set them: the published ones, read-only,
 * under last year's classes. Ids are prefixed so the editor opens them as
 * their own rows rather than as this year's.
 */
function previousYearPapers(): TeacherPaperListItem[] {
  return teacherPapers()
    .filter((p) => p.status === 'published' && !p.id.startsWith('cp_new_'))
    .map((p) => {
      const id = `prev_${p.id}`;
      const source = SOURCE_PAPER.get(p.id);
      if (source) SOURCE_PAPER.set(id, source);
      return {
        ...p,
        id,
        classroomId: p.classroomId ? `${p.classroomId}_prev` : null,
        createdAt: ago(380),
        updatedAt: ago(370),
        uploadedAt: p.uploadedAt ? ago(380) : null,
        readOnly: true,
      };
    });
}

route('GET', /^\/teacher\/papers$/, ({ query }) =>
  isPastYear(query) ? previousYearPapers() : teacherPapers(),
);

route('GET', /^\/teacher\/years$/, (): TeacherYearsDTO => {
  const current = yearOfSchool();
  const membershipId = me().account.membership?.id;
  return {
    current: { id: current.id, label: current.label },
    years: ACADEMIC_YEARS.filter((y) => y.slug <= current.slug)
      .sort((a, b) => b.slug.localeCompare(a.slug))
      .map((y) => ({ id: y.id, label: y.label, current: y.id === current.id })),
    classTeacherOf: myClassrooms()
      .filter((c) => membershipId && CLASS_TEACHER_OF[c.id] === membershipId)
      .map((c) => ({ id: c.id, name: c.name })),
  };
});

route('GET', /^\/teacher\/custom-papers\/([^/]+)\/original$/, ({ params }) => {
  const row = [...teacherPapers(), ...previousYearPapers()].find((p) => p.id === params[0]);
  if (!row?.hasOriginal) throw new Error('This paper was not uploaded as a file.');
  // No S3 here: the dev server's upload sink answers, so the click is harmless.
  return {
    url: `/__prototype-upload/${encodeURIComponent(row.fileName ?? 'paper.pdf')}`,
    fileName: row.fileName,
    expiresInSeconds: 300,
  };
});

route('GET', /^\/teacher\/papers\/([^/]+)\/overview$/, ({ params }): TeacherOverview => {
  const paper = paperById.get(params[0]) ?? ALL_PAPERS[0];
  const roster = STUDENTS.slice(0, 20);
  // A paper published here counts only what its students have actually done.
  const live = isLivePaper(paper.id);
  const reached = (student: (typeof roster)[number], qid: string, i: number) =>
    !live || answeredQuestion(student, i, qid);
  const topBinCounts = emptyBins();
  let totalScore = 0;
  for (const student of roster) {
    paper.questionIds.forEach((qid, i) => {
      if (!reached(student, qid, i)) return;
      const bin = binFor(student.id, qid);
      topBinCounts[bin] += 1;
      totalScore += Math.round((questionById.get(qid)?.maxMarks ?? 1) * BIN_MARK_FRACTION[bin]);
    });
  }
  const sat = live
    ? roster.filter((s) => paper.questionIds.some((qid, i) => reached(s, qid, i))).length
    : roster.length;
  const avgScore = sat ? Math.round(totalScore / sat) : 0;
  return {
    header: {
      paperId: paper.id,
      paperTitle: paper.title,
      board: paper.board,
      grade: paper.grade,
      markingSchemeTerm: 'Unit test 2 · 2026-27',
    },
    totalStudents: roster.length,
    classStats: {
      avgScore,
      avgPercentage: Math.round((avgScore / (paper.totalMarks || 1)) * 100),
      topBinCounts,
    },
    questionStats: paper.questionIds.map((qid, i) => {
      const q = questionById.get(qid)!;
      const counts = emptyBins();
      for (const student of roster) {
        if (reached(student, qid, i)) counts[binFor(student.id, qid)] += 1;
      }
      return {
        questionId: qid,
        subtopicId: q.subtopicId,
        subtopicName: q.subtopicName ?? '',
        binCounts: counts,
        overThreshold: counts.ORANGE + counts.PINK > roster.length * 0.3,
        commonErrors: q.commonErrors,
      };
    }),
    recommendedActions: paper.questionIds.slice(0, 3).map((qid, i) => ({
      type: (['RETEACH', 'PEER_PAIR', 'MINI_TEST'] as const)[i % 3],
      questionId: qid,
      reason:
        i === 0
          ? 'Over half the class landed in Orange or Pink here.'
          : i === 1
            ? 'Four students mastered this on the first attempt and can teach it.'
            : 'Two sub-topics account for most of the lost marks.',
    })),
    computedAt: new Date().toISOString(),
  };
});

route('GET', /^\/teacher\/papers\/([^/]+)\/students$/, ({ params }): PaperStudentsMatrix => {
  const paper = paperById.get(params[0]) ?? ALL_PAPERS[0];
  const questions = paper.questionIds.map((qid, i) => ({
    questionId: qid,
    number: i + 1,
    maxMarks: questionById.get(qid)?.maxMarks ?? 1,
  }));
  return {
    paperId: paper.id,
    paperTitle: paper.title,
    questions,
    rows: STUDENTS.slice(0, 20).map((student) => {
      const marks = questions.map((q, i) => {
        // One student mid-paper, so the "in progress" state is visible.
        if (!answeredQuestion(student, i, q.questionId)) return null;
        const bin = binFor(student.id, q.questionId);
        return {
          questionId: q.questionId,
          earnedMarks: Math.round(q.maxMarks * BIN_MARK_FRACTION[bin]),
          finalBin: bin,
        };
      });
      return {
        studentId: student.id,
        studentName: student.name,
        status: submittedPaper(student, paper.id) ? ('submitted' as const) : ('in_progress' as const),
        marks,
        total: marks.reduce((s, m) => s + (m?.earnedMarks ?? 0), 0),
        totalMax: questions.reduce((s, q) => s + q.maxMarks, 0),
      };
    }),
  };
});

route('GET', /^\/teacher\/papers\/([^/]+)\/peer-pairs$/, ({ params }): PeerPairRow[] => {
  const paper = paperById.get(params[0]) ?? ALL_PAPERS[0];
  return paper.questionIds.slice(0, 5).map((qid, i) => ({
    id: `pair_${paper.id}_${i}`,
    questionId: qid,
    status: i === 0 ? 'ACTIVE' : i === 4 ? 'DONE' : 'SUGGESTED',
    teach: { id: STUDENTS[i].id, name: STUDENTS[i].name },
    help: [
      { id: STUDENTS[i + 6].id, name: STUDENTS[i + 6].name },
      { id: STUDENTS[i + 11].id, name: STUDENTS[i + 11].name },
    ],
  }));
});

/**
 * The real pairing, per the client's rules — who can teach whom on this paper.
 * Derived fresh each time, so nobody carries a mentor or learner label between
 * papers. The older `/peer-pairs` shape above is per question and stubbed.
 */
route('GET', /^\/teacher\/papers\/([^/]+)\/peer-pairing$/, ({ params }) => {
  const plan = buildPeerPairing(params[0]);
  if (!plan) throw new Error('No pairing for that paper.');
  return plan;
});

route('POST', /^\/teacher\/papers\/([^/]+)\/peer-pairs\/generate$/, () => ({ ok: true }));
route('POST', /^\/teacher\/papers\/([^/]+)\/peer-pairs\/activate$/, () => ({ ok: true }));
route('PATCH', /^\/teacher\/papers\/([^/]+)\/peer-pairs\/([^/]+)$/, () => ({ ok: true }));

route('GET', /^\/teacher\/roster$/, ({ query }): TeacherRosterResponse => {
  const { board, grade } = scopeFromQueryOrMe(query);
  const paper = papersFor(board, grade, 'teacher')[0] ?? ALL_PAPERS[0];
  const roster = STUDENTS.slice(0, 20);
  const bucketCounts = emptyBins();
  const byBucket: TeacherRosterResponse['byBucket'] = {
    GREEN: [],
    PURPLE: [],
    BLUE: [],
    ORANGE: [],
    PINK: [],
  };
  const students = roster.map((student) => {
    const counts = emptyBins();
    for (const qid of paper.questionIds) {
      const bin = binFor(student.id, qid);
      counts[bin] += 1;
      bucketCounts[bin] += 1;
      const q = questionById.get(qid)!;
      byBucket[bin].push({
        studentId: student.id,
        studentName: student.name,
        questionId: qid,
        questionText: q.text,
        topicName: q.topicName ?? '',
        subtopicName: q.subtopicName ?? '',
      });
    }
    return { studentId: student.id, studentName: student.name, bucketCounts: counts };
  });
  return { bucketCounts, students, byBucket };
});

// ── The teacher's two action plans ──
// The class plan and the student plan are the same paper read two ways, and
// both are derived from `binFor()` — so a teacher who adds up the twenty printed
// student sheets gets the class average printed on the other one.

/**
 * What this teacher may read, and why.
 *
 * The console says it out loud rather than silently showing a short list: a
 * subject teacher who cannot find Science needs to know it is not theirs, not
 * that the papers are missing.
 */
function readingScope(board: Board, grade: Grade) {
  const account = me().account;
  const membershipId = account.membership?.id ?? null;
  const rooms = classTeacherRooms(membershipId, board, grade);
  const subjectIds = readableSubjectIds(membershipId, board, grade);

  // A school admin reads everything, and so does the first-party workspace,
  // which has no classrooms to scope by — the same fallback `myClassrooms()`
  // makes, so the console is never empty in a demo.
  const unscoped = account.membership?.role !== 'TEACHER' || subjectIds.size === 0;

  return {
    isClassTeacher: rooms.length > 0,
    classroomNames: rooms.map((room) => room.name),
    subjectIds: unscoped ? null : subjectIds,
    subjectNames: unscoped
      ? []
      : [...subjectIds].map((id) => subjectById.get(id)?.name ?? '').filter(Boolean),
  };
}

route('GET', /^\/teacher\/reading-scope$/, ({ query }) => {
  const { board, grade } = scopeFromQueryOrMe(query);
  const scope = readingScope(board, grade);
  return {
    isClassTeacher: scope.isClassTeacher,
    classroomNames: scope.classroomNames,
    subjectNames: scope.subjectNames,
    readsEverySubject: scope.subjectIds === null || scope.isClassTeacher,
  };
});

route('GET', /^\/teacher\/class-plans$/, ({ query }) => {
  const { board, grade } = scopeFromQueryOrMe(query);
  return listClassPlans(board, grade, readingScope(board, grade).subjectIds ?? undefined);
});

route('GET', /^\/teacher\/repeat-strugglers$/, ({ query }) => {
  const { board, grade } = scopeFromQueryOrMe(query);
  return listRepeatStrugglers(board, grade, readingScope(board, grade).subjectIds ?? undefined);
});

route('GET', /^\/teacher\/papers\/([^/]+)\/class-action-plan$/, ({ params }) => {
  const plan = buildClassActionPlan(params[0]);
  if (!plan) throw new Error('No class plan for that paper.');
  return plan;
});

route('GET', /^\/teacher\/papers\/([^/]+)\/student-plans$/, ({ params }) =>
  listStudentPlans(params[0]),
);

route('GET', /^\/teacher\/student-papers\/([^/]+)\/action-plan$/, ({ params }) => {
  const plan = buildStudentActionPlan(params[0]);
  if (!plan) throw new Error('No action plan for that student paper.');
  return plan;
});

/**
 * What the teacher has picked, per sub-topic.
 *
 * The client asked for "2–3 videos per topic, teacher picks", and the picking
 * is the half a prototype CAN honestly show: the library behind it is still a
 * content job. Held in memory, like every other write in this mock — it lasts
 * the session, which is what a demo needs and all it should claim.
 */
const PICKS_KEY = 'cwy_prototype_picks';

/**
 * Read back what was picked before, so a reload does not undo the teacher.
 *
 * The rest of this mock is happy to forget on refresh — a paper half-sat is
 * meant to reset. A curation choice is different: a demo where the thing you
 * just picked is gone when you come back reads as a bug, not as a prototype.
 * It is this browser only, which is the honest limit and all it claims.
 */
function loadPicks(): { videos: Record<string, string[]>; practice: Record<string, string[]> } {
  try {
    return JSON.parse(localStorage.getItem(PICKS_KEY) ?? '') ?? { videos: {}, practice: {} };
  } catch {
    return { videos: {}, practice: {} };
  }
}

function savePicks(videos: Map<string, Set<string>>, practice: Map<string, Set<string>>): void {
  try {
    const flat = (m: Map<string, Set<string>>) =>
      Object.fromEntries([...m].map(([k, v]) => [k, [...v]]));
    localStorage.setItem(
      PICKS_KEY,
      JSON.stringify({ videos: flat(videos), practice: flat(practice) }),
    );
  } catch {
    // Private mode, or storage disabled. The in-memory maps still work for
    // this session, which is the part the demo actually needs.
  }
}

const RESTORED = loadPicks();
const toMap = (rec: Record<string, string[]>) =>
  new Map(Object.entries(rec).map(([k, v]) => [k, new Set(v)]));

const PICKED_VIDEOS = toMap(RESTORED.videos ?? {});
const ASSIGNED_PRACTICE = toMap(RESTORED.practice ?? {});

/**
 * Bucket homework — one list per student, built from the bands they actually
 * earned on THIS paper.
 *
 * Derived from the paper's own roster rather than a global slice of students,
 * because the teacher reads this beside the class plan: a name here that is not
 * on the sheet above reads as a bug, and the page can only resolve ids it was
 * given. What each child gets follows the band, which is what makes it bucket
 * homework rather than the same three rows twelve times — Pink earns a scaffold,
 * Orange the re-teach video, Blue a practice question, and a first-attempt solve
 * earns nothing but a speed drill.
 */
route('POST', /^\/teacher\/homework\/generate$/, ({ body }): HomeworkDraft[] => {
  const paper = paperById.get(String(body.paperId ?? ''));
  if (!paper) throw new Error('No paper by that id.');
  const sent = loadSent();

  return listStudentPlans(paper.id).map((option) => {
    // Read off the child's own action plan rather than re-deriving from binFor:
    // that plan already decides what "attempted" means, and a question nobody
    // reached is QNA on the teacher's sheet, not a band. Counting it as Pink here
    // would send a scaffold home for work the class never got to, and flag a
    // child the sheet above shows as clean.
    const plan = buildStudentActionPlan(option.studentPaperId)!;

    const items = plan.topics
      .flatMap((topic) => topic.rows)
      .flatMap((row): HomeworkItem[] => {
        if (!row.attempted) return [];
        const question = questionById.get(row.questionId)!;
        switch (row.bin) {
          case 'PINK':
            return [{ type: 'SCAFFOLD', subtopicId: question.subtopicId, estSeconds: 600 }];
          case 'ORANGE':
            // The sub-topic rides along so the child's list can say what the
            // video is ON, rather than "Video" and a bare URL.
            return [
              {
                type: 'VIDEO',
                ref: question.videoRef ?? '',
                subtopicId: question.subtopicId,
                estSeconds: 420,
              },
            ];
          case 'BLUE':
            // The sub-topic as well as the question, or the list can only say
            // "practise this topic" — to the teacher and to the child.
            return [
              {
                type: 'PRACTICE',
                questionId: row.questionId,
                subtopicId: question.subtopicId,
                estSeconds: 300,
              },
            ];
          case 'PURPLE':
            return [{ type: 'SPEED_DRILL', subtopicId: question.subtopicId, estSeconds: 240 }];
          default:
            return [];
        }
      });

    // Anything the teacher pinned to a sub-topic in the Practice helpline, for
    // the children who are actually behind on it. This is what makes "Pick"
    // there mean *assign* rather than *bookmark*: one teacher decision, applied
    // to exactly the children the sheet says need it, and to nobody else.
    const behindOn = new Set(
      plan.topics
        .flatMap((topic) => topic.rows)
        .filter((row) => row.attempted && (row.bin === 'ORANGE' || row.bin === 'PINK'))
        .map((row) => questionById.get(row.questionId)?.subtopicId)
        .filter((id): id is string => Boolean(id)),
    );
    const assigned: HomeworkItem[] = [];
    for (const subtopicId of behindOn) {
      for (const _href of ASSIGNED_PRACTICE.get(subtopicId) ?? []) {
        assigned.push({ type: 'PRACTICE', subtopicId, estSeconds: 900 });
      }
    }

    const { items: capped, heldBack } = capItems(assigned, items);
    const homeworkId = `hw_${paper.id}_${option.studentId}`;

    // The two flags the table already knows how to label.
    //
    // Fired on a single question of the band, these appeared on 18 of 20
    // rows — the flag that means "don't send this one yet" was on almost
    // every one, so it stopped being a flag. They now need the band to be a
    // real share of that child's paper, not one question out of eight.
    const flags = [
      ...(bandShare(plan.binCounts, 'PINK') >= NEEDS_TEACHER_SHARE ? ['pink_needs_teacher'] : []),
      ...(bandShare(plan.binCounts, 'ORANGE') >= NEEDS_TEACHER_SHARE
        ? ['orange_pending_reteach']
        : []),
    ];

    return {
      homeworkId,
      studentId: option.studentId,
      paperId: paper.id,
      paperTitle: paper.title,
      items: capped,
      estTotalSeconds: capped.reduce((sum, item) => sum + item.estSeconds, 0),
      heldBack,
      flags,
      message: draftMessage({
        firstName: option.studentName.split(' ')[0],
        paperTitle: paper.title,
        items: capped,
        heldBack,
        flags,
      }),
      sentAt: sent[homeworkId]?.sentAt ?? null,
    };
  });
});
route('POST', /^\/teacher\/subtopics\/([^/]+)\/picks$/, ({ params, body }) => {
  const kind = String(body.kind ?? 'video');
  const url = String(body.url ?? '');
  const store = kind === 'practice' ? ASSIGNED_PRACTICE : PICKED_VIDEOS;
  const set = store.get(params[0]) ?? new Set<string>();
  if (set.has(url)) set.delete(url);
  else set.add(url);
  store.set(params[0], set);
  savePicks(PICKED_VIDEOS, ASSIGNED_PRACTICE);
  return { picked: [...set] };
});

route('GET', /^\/teacher\/subtopics\/([^/]+)\/picks$/, ({ params }) => ({
  videos: [...(PICKED_VIDEOS.get(params[0]) ?? [])],
  practice: [...(ASSIGNED_PRACTICE.get(params[0]) ?? [])],
}));

/**
 * Everything the teacher can reach FROM one question on the class report.
 *
 * The client's four helplines, named their way: **TEAM** (Tips, Explanations,
 * the Answer with its expected standard, common Mistakes), then Watch, then
 * Practice, then the AI tutor. Every part of it was already in the question
 * bank — the gap the call identified was naming and surfacing, not authoring.
 *
 * Teacher-only, and that is load-bearing: `markingScheme` and `correctAnswer`
 * are the answer key. The product redacts both from student payloads, so this
 * endpoint must never back a student surface.
 */
route('GET', /^\/teacher\/questions\/([^/]+)\/helplines$/, ({ params, query }): HelplineBundle => {
  const question = questionById.get(params[0]);
  if (!question) throw new Error('No such question.');
  const st = subtopicById.get(question.subtopicId);
  const chapter = st ? chapterById.get(st.chapterId) : undefined;
  const subject = chapter ? subjectById.get(chapter.subjectId) : undefined;
  const topic = st?.name ?? question.subtopicName ?? '';
  // Opened from a class report, the counts are that class's; without a paper
  // there is no class, and the panel prints no "in this class" at all.
  const paperId = query.get('paperId');
  const cls = paperId ? classOnQuestion(paperId, question.id) : null;

  return {
    questionId: question.id,
    subtopicId: question.subtopicId,
    subtopicName: topic,
    topicName: chapter?.name ?? question.topicName ?? '',
    maxMarks: question.maxMarks,

    tips: [question.tipsText, question.strongHintText].filter((t): t is string => Boolean(t)),
    theoryRef: question.theoryRef ?? '',
    workedExamples: question.workedExamples,
    scaffoldHref: `/learn/basics/${question.subtopicId}`,
    reached: cls?.reached,
    correctAnswer: question.correctAnswer,
    markingScheme: cls?.steps ?? question.markingScheme,
    commonErrors: cls?.mistakes ?? question.commonErrors,

    // Three framings of the same sub-topic rather than one link, because the
    // ask was "2–3 videos per topic, teacher picks". A curated repository is
    // still [backend]; these are searches, and the panel says so.
    videos: [
      {
        title: `${topic} — explained from scratch`,
        url: videoSearchFor(subject?.name ?? '', chapter?.name ?? '', topic),
      },
      {
        title: `${topic} — worked board questions`,
        url: videoSearchFor(subject?.name ?? '', chapter?.name ?? '', `${topic} solved questions`),
      },
      {
        title: `${topic} — 5-minute revision`,
        url: videoSearchFor(subject?.name ?? '', chapter?.name ?? '', `${topic} revision`),
      },
    ],

    // Student routes that exist — a practice list that 404s is worse than a
    // short one. Two of these once did not (`/practice/topic/:id` and
    // `/practice/weekly` are not routes), and `/practice` takes no topic, so
    // that item names the topic for the child to pick.
    practice: [
      {
        title: `${topic} — pick it in Practice`,
        kind: 'Practice',
        href: '/practice',
        estMinutes: 15,
      },
      {
        title: `Past board questions on ${chapter?.name ?? topic}`,
        kind: 'Past papers',
        href: '/tests/past-papers',
        estMinutes: 40,
      },
      {
        title: 'This week’s generated sheet',
        kind: 'Worksheet',
        href: '/practice/weekly-sheet',
        estMinutes: 25,
      },
    ],
  };
});

/**
 * Send one child's list — as the teacher left it, items dropped and note edited.
 *
 * Keyed on the homework id, which is paper × child, so a double-click or a
 * "Send again" replaces the list rather than stacking a second one (the
 * product's `Homework(tenantId, paperId, studentId)` rule).
 */
route('POST', /^\/teacher\/homework\/([^/]+)\/send$/, ({ params, body }) => {
  // The id is `hw_{paperId}_{studentId}`, and both ids contain underscores, so
  // it is read against the known papers rather than split.
  const paper = ALL_PAPERS.find((p) => params[0].startsWith(`hw_${p.id}_`));
  if (!paper) throw new Error('No homework by that id.');
  const studentId = params[0].slice(`hw_${paper.id}_`.length);
  if (!studentById.get(studentId)) throw new Error('No student by that id.');

  const sent = loadSent();
  sent[params[0]] = {
    homeworkId: params[0],
    studentId,
    paperId: paper.id,
    paperTitle: paper.title,
    teacherName: me().account.name ?? 'Your teacher',
    message: String(body.message ?? ''),
    items: Array.isArray(body.items) ? (body.items as HomeworkItem[]) : [],
    sentAt: new Date().toISOString(),
  };
  saveSent(sent);
  return { ok: true, sentAt: sent[params[0]].sentAt };
});

/**
 * The child's own homework — what their teachers have actually sent.
 *
 * The product has no such read: its Send only flips a status. [backend].
 */
route('GET', /^\/me\/homework$/, () => {
  const mine = Object.values(loadSent())
    .filter((h) => h.studentId === me().account.id)
    .sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  return mine.map((h) => ({ ...h, items: h.items.map(forStudent) }));
});
route('POST', /^\/teacher\/mini-tests$/, () => ({ id: `mini_${Date.now()}` }));

/**
 * What this teacher may read about ONE child, resolved on that child's room.
 *
 * `readingScope` unions every room in the grade, which is right for a paper
 * picker and wrong for a child: being class teacher of 10-A grants nothing in
 * 10-B. Null means this is not a child the caller teaches.
 *
 * A teacher who holds no room ANYWHERE — the first-party workspace's — reads
 * everything, the fallback `readingScope` makes so that console is never empty.
 * Keyed on anywhere, not on this grade: keyed per grade, a Grade 10 teacher
 * with no Grade 12 room fell through to it and could read any Grade 12 child.
 */
function scopeForChild(student: { classroomId: string }) {
  const account = me().account;
  if (account.membership?.role !== 'TEACHER') return { subjectIds: undefined };
  const membershipId = account.membership.id;
  const holdsARoom = CLASSROOMS.some(
    (c) =>
      CLASS_TEACHER_OF[c.id] === membershipId ||
      c.scope.some((s) => s.membershipId === membershipId),
  );
  if (!holdsARoom) return { subjectIds: undefined };
  const room = CLASSROOMS.find((c) => c.id === student.classroomId);
  if (!room) return null;
  // The class teacher answers for the whole child at a PTM — theirs is the full
  // copy, not a copy that happens to list every subject.
  if (CLASS_TEACHER_OF[room.id] === membershipId) return { subjectIds: undefined };
  const mine = room.scope.filter((s) => s.membershipId === membershipId);
  return mine.length ? { subjectIds: new Set(mine.map((s) => s.subjectId)) } : null;
}

/**
 * The parents' evening report — one child across the term.
 *
 * A read, so a GET: the product's `POST /teacher/ptm-reports` stores the report
 * it builds, and this mock stores nothing, so a POST would claim a write that
 * never happens. Its PDF route is gone with it — the product serves HTML now
 * (Puppeteer was retired), and the prototype's page prints instead.
 */
route('GET', /^\/teacher\/ptm-reports\/([^/]+)$/, ({ params }) => {
  // No fallback child: an unknown id once produced a complete, confident report
  // about somebody else under the requested child's URL.
  const student = studentById.get(params[0]);
  if (!student) throw new Error('No student by that id in this class.');
  const scope = scopeForChild(student);
  if (!scope) throw new Error('You do not teach this student’s class.');
  const report = buildPtmReport(student.id, scope.subjectIds);
  if (!report) throw new Error('No report for that student.');
  return report;
});

// ─────────────── teacher custom papers (upload → review → publish) ───────────────

/** Edits made in the editor — kept across loads, with the papers they belong to. */
const customPaperEdits = new Map<string, TeamItem[]>(STORED.edits);

function persistPapers(): void {
  writePapers({
    created: CREATED_PAPERS,
    edits: [...customPaperEdits],
    published: [...PUBLISHED],
  });
}

/**
 * What the "reader" finds in an upload. A Social Science paper for CBSE 10 is
 * the stage demo's (`mock/demoPaper.ts`); any other subject gets a board paper's
 * MCQs from that subject. Either way every lifeline arrives filled — the hint,
 * the theory, the video, the mistakes — so the paper can be published as it
 * lands and sat on the real attempt ladder.
 */
function uploadedItems(row: TeacherPaperListItem): TeamItem[] {
  const demo = demoUploadItems(row.subjectId ?? '');
  if (demo) return demo;
  const found = papersFor(row.board, row.grade).find((p) => p.subjectId === row.subjectId);
  if (!found) return [];
  return questionsOf(found.id)
    .filter((q) => q.type === 'MCQ')
    .map((q, i) => ({ ...itemFromQuestion(q, i + 1), videoRef: q.videoRef ?? null }));
}

/**
 * Finish every read whose time is up. Called on each read of the teacher's
 * papers rather than on a timer, so it survives a reload and a persona switch:
 * whoever looks next sees it done.
 */
function settleReads(): void {
  let changed = false;
  for (const row of CREATED_PAPERS) {
    if (row.status !== 'processing') continue;
    const since = Date.parse(row.uploadedAt ?? row.createdAt);
    if (Date.now() - since < PDF_READ_MS) continue;
    const items = uploadedItems(row);
    customPaperEdits.set(row.id, items);
    row.status = items.length ? 'review' : 'failed';
    row.questionCount = items.length;
    row.totalMarks = items.reduce((sum, item) => sum + (item.marks ?? 1), 0);
    row.updatedAt = new Date().toISOString();
    changed = true;
  }
  if (changed) persistPapers();
}

function customPaperList(pastYear = false): CustomPaperListItem[] {
  return (pastYear ? previousYearPapers() : teacherPapers()).map((p) => {
    // A paper the teacher has edited counts what is in it now, not what it
    // was cut from — a blank draft with three questions added says three.
    const edited = customPaperEdits.get(p.id);
    return {
      id: p.id,
      title: p.title,
      fileName: p.source === 'UPLOAD' ? `${p.title}.pdf` : null,
      board: p.board,
      grade: p.grade,
      status: p.status,
      source: p.source,
      classroomId: p.classroomId,
      classroomName: p.classroomName,
      subjectId: p.subjectId,
      subjectName: p.subjectName,
      publishedPaperId: p.paperId,
      questionCount: edited ? edited.length : p.questionCount,
      totalMarks: edited ? edited.reduce((s, i) => s + (i.marks ?? 0), 0) : p.totalMarks,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      hasOriginal: p.hasOriginal,
      readOnly: p.readOnly,
    };
  });
}

/**
 * A paper's rows before anyone has edited them.
 *
 * A published paper carries its whole TEAM, from the bank. A paper still in
 * review is what the PDF reader leaves: the question, its answer and a hint or
 * two — no explanation, no scheme, no mistakes — which is exactly the gap
 * "Generate TEAM" exists to fill, so it has something to fill in a demo.
 */
function itemsAsFound(paperId: string, published: boolean): TeamItem[] {
  return questionsOf(paperId).map((q, i) => {
    const item = itemFromQuestion(q, i + 1);
    if (published) return item;
    return {
      ...item,
      explanation: '',
      markingScheme: [],
      mistakes: [],
      // The reader finds a hint on some questions and not others.
      ...(i % 2 === 1 ? { lightHint: '', strongHint: '' } : {}),
    };
  });
}

function customPaperDetail(id: string): Omit<CustomPaperDetail, 'items'> & { items: TeamItem[] } {
  // No fallback to the first paper: an unknown id answering with somebody
  // else's paper is the PTM report's "wrong child" bug in another place.
  const row = [...customPaperList(), ...customPaperList(true)].find((p) => p.id === id);
  if (!row) throw new Error('No paper by that id.');
  const source = SOURCE_PAPER.get(id);
  const items =
    customPaperEdits.get(id) ?? (source ? itemsAsFound(source, row.status === 'published') : []);
  return { ...row, id, error: null, items };
}

function createPaper(
  body: Record<string, unknown>,
  source: 'MANUAL' | 'UPLOAD',
): TeacherPaperListItem {
  // Only a room the caller teaches, and only a subject they hold in it — the
  // same list the form offers, checked again here rather than trusted.
  const classroom = myClassrooms().find((c) => c.id === body.classroomId);
  const subject = subjectById.get(String(body.subjectId ?? ''));
  if (!classroom || !subject) throw new Error('Choose a classroom and subject.');
  if (!subjectsHeld(classroom).some((s) => s.subjectId === subject.id)) {
    throw new Error(`You don’t teach ${subject.name} in ${classroom.name}.`);
  }
  const now = new Date().toISOString();
  const row: TeacherPaperListItem = {
    id: `cp_new_${Date.now()}`,
    paperId: null,
    title: String(body.title ?? 'Untitled paper'),
    board: classroom.board,
    grade: classroom.grade,
    source,
    status: source === 'UPLOAD' ? 'review' : 'draft',
    classroomId: classroom.id,
    classroomName: classroom.name,
    subjectId: subject.id,
    subjectName: subject.name,
    questionCount: 0,
    totalMarks: 0,
    createdAt: now,
    updatedAt: now,
    fileName: source === 'UPLOAD' ? String(body.fileName ?? `${body.title ?? 'paper'}.pdf`) : null,
    uploadedAt: source === 'UPLOAD' ? now : null,
    hasOriginal: source === 'UPLOAD',
  };
  CREATED_PAPERS.unshift(row);
  return row;
}

route('GET', /^\/teacher\/custom-papers$/, ({ query }) => customPaperList(isPastYear(query)));
route('GET', /^\/teacher\/custom-papers\/([^/]+)$/, ({ params }) => customPaperDetail(params[0]));
route('POST', /^\/teacher\/custom-papers$/, ({ body }) => {
  // With items, it is a paper built from the teacher's own material — only the
  // questions she ticked — and it lands ready to review, like an upload.
  const items = Array.isArray(body.items) ? (body.items as TeamItem[]) : null;
  const row = createPaper(body, items ? 'UPLOAD' : 'MANUAL');
  customPaperEdits.set(
    row.id,
    (items ?? []).map((item, i) => ({ ...item, index: i + 1 })),
  );
  persistPapers();
  return { id: row.id };
});

/**
 * Read a teacher's material — pasted notes, or a chapter or booklet — into
 * candidate questions. Nothing is kept: the page shows them for ticking, and
 * only the ticked ones reach a paper. See `mock/contentIngest.ts` for what the
 * prototype can and cannot read.
 */
route('POST', /^\/teacher\/content-ingest$/, ({ body }) =>
  readContent({
    text: typeof body.text === 'string' ? body.text : undefined,
    fileNames: Array.isArray(body.fileNames) ? (body.fileNames as string[]) : undefined,
    subjectId: String(body.subjectId ?? ''),
    chapterId: body.chapterId ? String(body.chapterId) : undefined,
    mode: (['FROM_CONTENT', 'SAME', 'SIMILAR'].includes(String(body.mode))
      ? body.mode
      : 'FROM_CONTENT') as IngestMode,
    count: Math.min(12, Math.max(1, Number(body.count) || 5)),
  }),
);
route('PATCH', /^\/teacher\/custom-papers\/([^/]+)$/, ({ params, body }) => {
  if (Array.isArray(body.items)) {
    // Published is read-only, as the editor says: a paper students are sitting
    // must not change under them.
    if (PUBLISHED.has(params[0])) throw new Error('This paper is published and can’t be edited.');
    customPaperEdits.set(params[0], body.items as TeamItem[]);
    persistPapers();
  }
  return customPaperDetail(params[0]);
});

/** How many times each question has been drafted, so a regenerate reads differently. */
const DRAFTS = new Map<string, number>();

/**
 * Draft TEAM parts into one question — shared by the paper editor and the
 * Author page, so "fill" and "rewrite" mean the same thing in both.
 */
function applyDraft(
  item: TeamItem,
  asked: readonly string[],
  rewrite: boolean,
  subjectId: string | null,
  key: string,
): TeamItem {
  const parts = TEAM_PARTS.filter((p) => asked.includes(p));
  const want = rewrite ? parts : parts.filter((p) => blankParts(item).includes(p));
  if (want.length === 0) return item;
  // A first rewrite of bank content starts one wording along, or it would
  // hand back the very text it was asked to replace.
  const variant = DRAFTS.get(key) ?? (rewrite ? 1 : 0);
  DRAFTS.set(key, variant + 1);
  return {
    ...item,
    ...draftTeam(item, want, variant, subjectId),
    aiDrafted: [...new Set([...(item.aiDrafted ?? []), ...want])],
  };
}

/** The workspace a request is in: the URL's, or the persona's own in a test. */
const workspaceHere = (): string | null =>
  urlWorkspace === undefined ? me().tenantSlug : urlWorkspace;

/**
 * Draft TEAM for one question.
 *
 * The product's route takes `{ index }` and fills only blank answer, hint and
 * concept fields — and this mock used to answer with the paper unchanged, so
 * the button did nothing at all. It now takes which parts and whether to fill
 * or rewrite: "fill" leaves anything the teacher wrote alone; "rewrite" is
 * asked for explicitly, per part or for all four.
 */
route('POST', /^\/teacher\/custom-papers\/([^/]+)\/generate-content$/, ({ params, body }) => {
  const detail = customPaperDetail(params[0]);
  const index = Number(body.index);
  const asked = Array.isArray(body.parts) ? (body.parts as string[]) : [...TEAM_PARTS];
  const items = detail.items.map((item) =>
    item.index === index
      ? applyDraft(item, asked, body.mode === 'rewrite', detail.subjectId, `${params[0]}__${index}`)
      : item,
  );
  customPaperEdits.set(params[0], items);
  persistPapers();
  return customPaperDetail(params[0]);
});

/** The same draft for a question that is not on a paper yet — the Author page. */
route('POST', /^\/teacher\/team-draft$/, ({ body }) => {
  const item = body.item as TeamItem;
  const asked = Array.isArray(body.parts) ? (body.parts as string[]) : [...TEAM_PARTS];
  const subjectId = body.subjectId ? String(body.subjectId) : null;
  return applyDraft(item, asked, body.mode === 'rewrite', subjectId, `author__${item.question}`);
});

/** Tag a question that is not on a paper yet. */
route('POST', /^\/teacher\/tag$/, ({ body }) =>
  tagConcept(String(body.text ?? ''), String(body.subjectId ?? '')),
);

/** Re-read one question and tag it with the sub-topic it is actually about. */
route('POST', /^\/teacher\/custom-papers\/([^/]+)\/tag$/, ({ params, body }) => {
  const detail = customPaperDetail(params[0]);
  const index = Number(body.index);
  let tag: ReturnType<typeof tagConcept> = null;
  const items = detail.items.map((item) => {
    if (item.index !== index) return item;
    tag = detail.subjectId ? tagConcept(item.question, detail.subjectId) : null;
    return tag ? { ...item, concept: tag.name, subtopicId: tag.subtopicId } : item;
  });
  customPaperEdits.set(params[0], items);
  persistPapers();
  return { ...customPaperDetail(params[0]), tag };
});

route('GET', /^\/teacher\/concepts$/, ({ query }) => conceptsFor(query.get('subjectId') ?? ''));

/**
 * The bank, for "Add from bank".
 *
 * Teacher-only, and that is load-bearing: a bank question carries its answer
 * key and scheme, which is what lets it arrive in the paper with TEAM filled.
 */
route('GET', /^\/teacher\/question-bank$/, ({ query }) => {
  const subjectId = query.get('subjectId') ?? '';
  const subject = subjectById.get(subjectId);
  return {
    ...searchBank({
      subjectId,
      workspace: workspaceHere(),
      q: query.get('q') ?? undefined,
      chapterId: query.get('chapterId') || undefined,
      type: query.get('type') || undefined,
    }),
    chapters: (subject?.units ?? []).flatMap((u) =>
      u.chapters.map((c) => ({ id: c.id, name: c.name })),
    ),
  };
});

/**
 * Publish: the paper becomes one the class can sit.
 *
 * It used to flip a status and nothing more, so no student ever saw a paper a
 * teacher made here. Now it builds the paper from exactly what the editor
 * saved — question, answer, marks, time, type — registers it
 * where the exam routes read, and keeps it across loads.
 *
 * Idempotent: a paper already live answers with its id and is not rebuilt, so
 * a double-click cannot fork it.
 */
route('POST', /^\/teacher\/custom-papers\/([^/]+)\/publish$/, ({ params }) => {
  const detail = customPaperDetail(params[0]);
  if (detail.publishedPaperId) return { paperId: detail.publishedPaperId };
  if (detail.status === 'processing') throw new Error('This paper is still being read.');
  if (detail.items.length === 0) throw new Error('Add a question before publishing.');
  const notOffered = detail.items
    .filter((item) => !isEnabledQuestionType(item.type ?? 'SHORT_DESC'))
    .map((item) => item.index);
  if (notOffered.length) {
    throw new Error(
      `Questions ${notOffered.join(', ')} are written-answer questions. Papers are multiple choice only for now — change them to multiple choice or remove them.`,
    );
  }
  if (!detail.classroomId || !detail.subjectId) throw new Error('Choose a classroom and subject.');
  const built = publishedPaper({
    id: `paper_custom_${params[0]}`,
    title: detail.title,
    subjectId: detail.subjectId,
    subjectName: detail.subjectName ?? '',
    board: detail.board,
    grade: detail.grade,
    classroomId: detail.classroomId,
    items: detail.items,
  });
  registerPaper(built.paper, built.questions);
  PUBLISHED.set(params[0], built);
  // Freeze what was published — a seeded paper's rows were derived, not stored.
  customPaperEdits.set(params[0], detail.items);
  const created = CREATED_PAPERS.find((p) => p.id === params[0]);
  if (created) {
    created.status = 'published';
    created.paperId = built.paper.id;
    created.updatedAt = new Date().toISOString();
  }
  persistPapers();
  return { paperId: built.paper.id };
});

/**
 * "Upload a PDF" — the reader, faked: the paper sits in "Reading paper…" for
 * `PDF_READ_MS`, as the worker's extraction does, then `settleReads` fills it
 * (see `uploadedItems`). The rows go into the edits at that moment rather than
 * being derived on each read, so they survive a reload like any edit.
 */
route('POST', /^\/teacher\/custom-upload$/, ({ body }) => {
  const row = createPaper(body, 'UPLOAD');
  row.status = 'processing';
  customPaperEdits.set(row.id, []);
  persistPapers();
  return { customPaperId: row.id, status: row.status };
});

// ─────────────────────────── question review queue ───────────────────────────

route('GET', /^\/admin\/reports$/, () =>
  ALL_QUESTIONS.filter((q) => q.type === 'MCQ')
    .slice(0, 6)
    .map((q, i) => ({
      id: `rep_${q.id}`,
      questionId: q.id,
      reason: (['wrong_answer', 'typo', 'unclear', 'other'] as const)[i % 4],
      note: i % 2 === 0 ? 'Two students flagged option C as also correct.' : null,
      board: q.board,
      grade: q.grade,
      createdAt: ago(i + 1),
      question: {
        id: q.id,
        type: q.type,
        prompt: q.text,
        options: q.options ?? null,
        correctOptionIdx: q.correctOptionIdx ?? null,
        correctAnswer: null,
        subtopic: {
          name: q.subtopicName ?? '',
          topic: { name: q.topicName ?? '' },
        },
      },
    })),
);
route('PATCH', /^\/admin\/reports\/([^/]+)$/, () => ({ ok: true }));
route('PATCH', /^\/admin\/questions\/([^/]+)$/, () => ({ ok: true }));
/**
 * Save an authored question into this workspace's bank.
 *
 * It used to answer with an id and keep nothing. It now keeps the question —
 * TEAM, time and all — for "Add from bank" to offer back, in the workspace it
 * was written in only. In the product this route is the platform's, and a
 * school teacher authoring into their own school's bank has no route: [backend].
 */
route('POST', /^\/admin\/questions$/, ({ body }) => {
  const subtopicId = String(body.subtopicId ?? '');
  if (!subtopicById.get(subtopicId)) throw new Error('Tag the question with a sub-topic first.');
  const payload = body as unknown as TeamItem & { board: Board; grade: Grade; tags?: string[] };
  if (!isEnabledQuestionType(payload.type ?? 'SHORT_DESC')) {
    throw new Error('Questions are multiple choice only for now.');
  }
  const id = `q_authored_${Date.now()}`;
  AUTHORED.unshift({
    question: authoredQuestion({ ...payload, id, subtopicId, tags: payload.tags ?? [] }),
    workspace: workspaceHere(),
    author: me().account.name ?? 'You',
  });
  return { id };
});

// ─────────────────────────── platform console ───────────────────────────

// `boards` is what each school was set up with — the platform list prints it,
// the school's Curriculum screen offers only these, and Edit school changes them.
const TENANTS: {
  id: string;
  name: string;
  slug: string;
  type: 'FIRST_PARTY' | 'SCHOOL';
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  signupPolicy: 'OPEN_APPROVAL' | 'ROSTER_ACTIVATION' | 'INVITE_CODE' | 'CLOSED';
  boards: string[];
  createdAt: string;
  classroomCount: number;
  memberCount: number;
  roleCounts: Record<string, number>;
}[] = [
  {
    id: 'tenant_cwy',
    name: 'CWY',
    slug: 'cwy',
    type: 'FIRST_PARTY' as const,
    status: 'ACTIVE' as const,
    signupPolicy: 'OPEN_APPROVAL' as const,
    boards: ['CBSE', 'ICSE'],
    createdAt: '2026-03-28T06:00:00.000Z',
    classroomCount: 2,
    memberCount: 1840,
    roleCounts: { STUDENT: 1802, TEACHER: 34, SCHOOL_ADMIN: 4 },
  },
  {
    id: 'tenant_dps',
    name: SCHOOL_NAME,
    slug: SCHOOL_SLUG,
    type: 'SCHOOL' as const,
    status: 'ACTIVE' as const,
    signupPolicy: 'ROSTER_ACTIVATION' as const,
    boards: ['CBSE'],
    createdAt: '2026-04-01T04:00:00.000Z',
    classroomCount: CLASSROOMS.length,
    memberCount: STUDENTS.length + STAFF.length,
    roleCounts: { STUDENT: STUDENTS.length, TEACHER: 4, COUNSELLOR: 1, SCHOOL_ADMIN: 1 },
  },
  {
    id: 'tenant_nps',
    name: 'National Public School, Indiranagar',
    slug: 'nps-indiranagar',
    type: 'SCHOOL' as const,
    status: 'ACTIVE' as const,
    signupPolicy: 'INVITE_CODE' as const,
    boards: ['CBSE'],
    createdAt: '2026-05-14T04:00:00.000Z',
    // Its own small roster (NPS_SCHOOL in data.ts) — what Manage opens onto.
    classroomCount: NPS_SCHOOL.classrooms.length,
    memberCount: NPS_SCHOOL.students.length + NPS_SCHOOL.staff.length,
    roleCounts: {
      STUDENT: NPS_SCHOOL.students.length,
      TEACHER: NPS_SCHOOL.staff.filter((s) => s.role === 'TEACHER').length,
      SCHOOL_ADMIN: NPS_SCHOOL.staff.filter((s) => s.role === 'SCHOOL_ADMIN').length,
    },
  },
  {
    id: 'tenant_svm',
    name: 'Saraswati Vidya Mandir, Pune',
    slug: 'svm-pune',
    type: 'SCHOOL' as const,
    status: 'SUSPENDED' as const,
    signupPolicy: 'CLOSED' as const,
    boards: ['ICSE'],
    createdAt: '2026-06-02T04:00:00.000Z',
    classroomCount: 3,
    memberCount: 96,
    roleCounts: { STUDENT: 92, TEACHER: 3, SCHOOL_ADMIN: 1 },
  },
];

/**
 * Every workspace on the platform — for the platform's own staff, and nobody else.
 *
 * A school admin no longer reaches the platform console by typing `/admin` —
 * `accountHere()` reports no membership at the root, so AuthGate sends them to
 * the workspace chooser. This check stays anyway: authentication is not
 * authorization, and the refusal belongs on the read, not only on the route
 * that happened to reach it.
 */
route('GET', /^\/platform\/tenants$/, () => {
  if (me().account.platformRole !== 'PLATFORM_SUPER_ADMIN') {
    throw new Error('Your account administers one school, not the platform.');
  }
  return TENANTS;
});
route('POST', /^\/platform\/tenants$/, ({ body }) => ({
  tenantId: `tenant_${Date.now()}`,
  slug: String(body.slug ?? 'new-school'),
  adminUserId: `user_${Date.now()}`,
  adminTemporaryPassword: 'Tmp-4821-Kite',
}));
/** A tenant's console data, by its platform row — never another school's. */
function schoolOfTenant(tenant: (typeof TENANTS)[number]): MockSchool | null {
  return MOCK_SCHOOLS.find((s) => s.slug === tenant.slug) ?? null;
}

route('GET', /^\/platform\/tenants\/([^/]+)$/, ({ params }) => {
  const tenant = TENANTS.find((t) => t.id === params[0]);
  if (!tenant) throw new Error('Not found');
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    type: tenant.type,
    signupPolicy: tenant.signupPolicy,
    teachersMayCreateStudents: true,
    teachersMayResetStudents: false,
    studentsMayEditOwnName: true,
    boards: tenant.boards,
    // That school's own staff. It once listed Delhi Public School's for every
    // school, so "Administrators" named the wrong principal.
    staff: (schoolOfTenant(tenant)?.staff ?? []).map((s) => ({
      id: s.membershipId,
      role: s.role,
      status: s.status ?? 'ACTIVE',
      user: { id: s.userId, name: s.name, email: s.email },
    })),
  };
});
/**
 * The product's PATCH: settings, plus boards for a super admin, through the
 * same rules as `setTenantBoards` — at least one, a known code, and never a
 * board the school still runs a class under.
 */
route('PATCH', /^\/platform\/tenants\/([^/]+)$/, ({ params, body }) => {
  const tenant = TENANTS.find((t) => t.id === params[0]);
  if (!tenant) throw new Error('Not found');
  if (Array.isArray(body.boards)) {
    if (me().account.platformRole !== 'PLATFORM_SUPER_ADMIN') {
      throw new Error('Only a CWY super admin can change the boards a school teaches.');
    }
    if (tenant.type !== 'SCHOOL') {
      throw new Error('CWY’s own workspace teaches every board; only a school has boards.');
    }
    const boards = [...new Set(body.boards as string[])];
    if (boards.length === 0) throw new Error('Choose at least one board.');
    const unknown = boards.filter((b) => !BOARDS_LIST.includes(b));
    if (unknown.length > 0) throw new Error(`Unknown board: ${unknown.join(', ')}.`);
    const removed = tenant.boards.filter((b) => !boards.includes(b));
    const inUse = removed.filter((b) =>
      (schoolOfTenant(tenant)?.classrooms ?? []).some((room) => room.board === b),
    );
    if (inUse.length > 0) {
      throw new Error(
        `This school still has ${inUse.join(', ')} classes. Archive them before removing the board.`,
      );
    }
    tenant.boards = boards.sort();
  }
  if (typeof body.name === 'string' && body.name.trim()) tenant.name = body.name.trim();
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    signupPolicy: tenant.signupPolicy,
    boards: tenant.boards,
  };
});
route('PATCH', /^\/platform\/tenants\/([^/]+)\/status$/, () => ({ ok: true }));

route('GET', /^\/platform\/staff$/, () => [
  {
    kind: 'PLATFORM' as const,
    userId: 'user_super_admin',
    membershipId: null,
    name: 'Ajay Anandteertha',
    email: 'ops@cwy.education',
    role: 'PLATFORM_SUPER_ADMIN' as const,
    isBootstrapAdmin: true,
    enabled: true,
    subjects: [],
    createdAt: '2026-03-28T06:00:00.000Z',
  },
  {
    kind: 'PLATFORM' as const,
    userId: 'user_platform_admin',
    membershipId: null,
    name: 'Neha Bhatt',
    email: 'neha@cwy.education',
    role: 'PLATFORM_ADMIN' as const,
    isBootstrapAdmin: false,
    enabled: true,
    subjects: [],
    createdAt: '2026-04-19T06:00:00.000Z',
  },
  {
    kind: 'TENANT' as const,
    userId: 'user_cwy_teacher',
    membershipId: 'mem_cwy_teacher',
    name: 'Meera Iyer',
    email: 'meera@cwy.education',
    role: 'TEACHER' as const,
    isBootstrapAdmin: false,
    enabled: true,
    subjects: ['Mathematics', 'Science'],
    createdAt: '2026-04-22T06:00:00.000Z',
  },
  {
    kind: 'TENANT' as const,
    userId: 'user_cwy_counsellor',
    membershipId: 'mem_cwy_counsellor',
    name: 'Tanvi Desai',
    email: 'tanvi@cwy.education',
    role: 'COUNSELLOR' as const,
    isBootstrapAdmin: false,
    enabled: false,
    subjects: [],
    createdAt: '2026-05-09T06:00:00.000Z',
  },
]);
route('POST', /^\/platform\/staff$/, ({ body }) => ({
  email: String(body.email ?? 'new@cwy.education'),
  temporaryPassword: 'Tmp-7714-Lotus',
}));
route('PATCH', /^\/platform\/staff\/([^/]+)\/status$/, () => ({ ok: true }));
route('POST', /^\/platform\/users\/([^/]+)\/reset-password$/, () => ({
  temporaryPassword: 'Tmp-3390-Reed',
}));

route('GET', /^\/platform\/cohorts$/, () => ({
  academicYear: { id: ACADEMIC_YEAR.id, label: ACADEMIC_YEAR.label },
  grades: [
    { board: 'CBSE' as const, grade: 'TEN' as const },
    { board: 'CBSE' as const, grade: 'TWELVE' as const },
    { board: 'ICSE' as const, grade: 'TEN' as const },
  ],
}));

route('GET', /^\/platform\/classrooms$/, () => CLASSROOMS.slice(0, 2));
route('POST', /^\/platform\/classrooms$/, ({ body }) => newClassroom(body));
route('PUT', /^\/platform\/classrooms\/([^/]+)\/teachers$/, () => ({ ok: true }));

// ─────────────────────────── school console ───────────────────────────

function newClassroom(body: Record<string, unknown>): ClassroomDTO {
  const board = (body.board as Board) ?? 'CBSE';
  const grade = (body.grade as Grade) ?? 'TEN';
  const section = (body.section as string) ?? null;
  const created: ClassroomDTO = {
    id: `class_new_${Date.now()}`,
    code: `${board.toLowerCase()}-grade-${grade === 'TEN' ? '10' : '12'}${section ? `_${section.toLowerCase()}` : ''}`,
    name: `${board} Grade ${grade === 'TEN' ? '10' : '12'}${section ? ` ${section}` : ''}`,
    board,
    grade,
    section,
    academicYear: { id: ACADEMIC_YEAR.id, label: ACADEMIC_YEAR.label },
    studentCount: 0,
    teacherCount: 0,
    scope: [],
    classTeacher: null,
  };
  school().classrooms.push(created);
  return created;
}

// What the product's /tenant-admin router does, in memory. The rules that
// matter for the screens are the product's own, imported rather than restated:
// sign-in IDs come from `pickStudentLoginId` (via `issueLoginId`), and teacher
// scope rows are normalized by `normalizeScopeRows` — the same functions the
// API calls.

/** CWY support in the product is the super admin acting through a school's console. */
const actingAsCwy = () => me().account.platformRole === 'PLATFORM_SUPER_ADMIN';

const PROTECTED_BY_CWY =
  'This account was added by CWY, so only CWY can suspend, remove, re-role or reset it. Contact CWY support.';

function staffByMembership(membershipId: string) {
  const member = school().staff.find((s) => s.membershipId === membershipId);
  if (!member) throw new Error('Not found');
  return member;
}

function withClassTeacher(room: ClassroomDTO): ClassroomDTO {
  const membershipId = school().classTeacherOf[room.id];
  const teacher = membershipId ? school().staff.find((s) => s.membershipId === membershipId) : null;
  return { ...room, classTeacher: teacher ? { membershipId, name: teacher.name } : null };
}

/** Rebuild a classroom's scope rows from (teacher, subject, unit) triples. */
function setRoomScope(
  room: ClassroomDTO,
  scopes: { membershipId: string; subjectId: string; unitId: string | null }[],
) {
  const rows = normalizeScopeRows(scopes.map((scope) => ({ ...scope, classroomId: room.id })));
  room.scope = rows.flatMap((row) => {
    const teacher = school().staff.find((s) => s.membershipId === row.membershipId);
    const subject = subjectById.get(row.subjectId);
    if (!teacher || !subject) return [];
    const unit = row.unitId ? subject.units.find((u) => u.id === row.unitId) : null;
    if (row.unitId && !unit) return [];
    return [
      {
        membershipId: row.membershipId,
        teacherName: teacher.name,
        subjectId: row.subjectId,
        subjectName: subject.name,
        unitId: row.unitId,
        unitName: unit?.name ?? null,
      },
    ];
  });
  room.teacherCount = new Set(room.scope.map((s) => s.membershipId)).size;
}

/** One teacher's classes, written into the classroom rows — merge or replace. */
function writeTeacherClassesMock(
  membershipId: string,
  body: Record<string, unknown>,
  mode: 'merge' | 'replace',
) {
  const assignments = (Array.isArray(body.assignments) ? body.assignments : []) as {
    classroomId: string;
    subjectId: string;
    unitIds: string[] | null;
  }[];
  const incoming = expandAssignments(membershipId, assignments);
  const held = school().classrooms.flatMap((room) =>
    room.scope
      .filter((s) => s.membershipId === membershipId)
      .map((s) => ({
        classroomId: room.id,
        membershipId,
        subjectId: s.subjectId,
        unitId: s.unitId,
      })),
  );
  const rows = mergeTeacherScope(held, incoming, mode);
  for (const room of school().classrooms) {
    const others = room.scope
      .filter((s) => s.membershipId !== membershipId)
      .map((s) => ({ membershipId: s.membershipId, subjectId: s.subjectId, unitId: s.unitId }));
    setRoomScope(room, [...others, ...rows.filter((r) => r.classroomId === room.id)]);
  }

  const classTeacherOf = body.classTeacherOf as string | null | undefined;
  if (mode === 'replace' && classTeacherOf !== undefined) {
    for (const [roomId, holder] of Object.entries(school().classTeacherOf)) {
      if (holder === membershipId && roomId !== classTeacherOf)
        delete school().classTeacherOf[roomId];
    }
  }
  if (classTeacherOf) school().classTeacherOf[classTeacherOf] = membershipId;

  const member = school().staff.find((s) => s.membershipId === membershipId);
  if (member) {
    const mine = school().classrooms.flatMap((room) =>
      room.scope.filter((s) => s.membershipId === membershipId).map((s) => ({ room, s })),
    );
    member.subjects = [...new Set(mine.map(({ s }) => s.subjectName))];
    member.classroomCount = new Set(mine.map(({ room }) => room.id)).size;
  }
}

route('GET', /^\/tenant-admin\/classrooms$/, () => school().classrooms.map(withClassTeacher));
route('POST', /^\/tenant-admin\/classrooms$/, ({ body }) => newClassroom(body));
route('PUT', /^\/tenant-admin\/classrooms\/([^/]+)\/teachers$/, ({ params, body }) => {
  const room = school().classrooms.find((c) => c.id === params[0]);
  if (!room) throw new Error('Not found');
  const scopes = (Array.isArray(body.scopes) ? body.scopes : []) as {
    membershipId: string;
    subjectId: string;
    unitId: string | null;
  }[];
  // Persisted, so the card shows what was assigned — the stub returned ok and
  // forgot it, which made every Assign look like it failed.
  setRoomScope(room, scopes);
  return { scopeCount: room.scope.length, rejected: 0 };
});
route('PUT', /^\/tenant-admin\/classrooms\/([^/]+)\/class-teacher$/, ({ params, body }) => {
  const room = school().classrooms.find((c) => c.id === params[0]);
  if (!room) throw new Error('Not found');
  const membershipId = (body.membershipId as string | null) ?? null;
  if (membershipId) {
    const member = staffByMembership(membershipId);
    if (member.role !== 'TEACHER') {
      throw new Error('Only an active teacher at your school can be a class teacher.');
    }
    school().classTeacherOf[room.id] = membershipId;
  } else {
    delete school().classTeacherOf[room.id];
  }
  return { classroomId: room.id, membershipId };
});

/** One roster row, as `GET /tenant-admin/students` answers it. */
function rosterRow(s: (typeof DPS_SCHOOL.students)[number]) {
  return {
    membershipId: s.membershipId,
    userId: s.id,
    name: s.name,
    status: 'ACTIVE' as const,
    joinedAt: ago(120),
    loginId: s.loginId,
    credentialMode: 'TENANT_MANAGED' as const,
    pendingPasswordChange: Number(s.rollNumber) % 7 === 0,
    board: s.board,
    grade: s.grade,
    section: s.section,
    admissionNumber: s.admissionNumber,
    rollNumber: s.rollNumber,
    activatedAt: ago(120),
    classrooms: [
      {
        id: s.classroomId,
        name: school().classrooms.find((c) => c.id === s.classroomId)?.name ?? '',
      },
    ],
  };
}

/**
 * The product's roster query: `q` (name or sign-in ID), `classroomId`, and a
 * cursor page, newest first — so search and the class filter are tested
 * against more than one page here too.
 */
route('GET', /^\/tenant-admin\/students$/, ({ query }) => {
  const q = (query.get('q') ?? '').trim().toLowerCase();
  const classroomId = query.get('classroomId') ?? '';
  const limit = Math.min(200, Math.max(1, Number(query.get('limit') ?? 50) || 50));
  const cursor = query.get('cursor');
  const matching = [...school().students]
    .reverse()
    .filter((s) => !classroomId || s.classroomId === classroomId)
    .filter((s) => !q || s.name.toLowerCase().includes(q) || s.loginId.toLowerCase().includes(q));
  const from = cursor ? matching.findIndex((s) => s.membershipId === cursor) + 1 : 0;
  const page = matching.slice(from, from + limit);
  return {
    students: page.map(rosterRow),
    nextCursor:
      from + limit < matching.length ? (page[page.length - 1]?.membershipId ?? null) : null,
  };
});

/** Who is in one class now, in register order. */
route('GET', /^\/tenant-admin\/classrooms\/([^/]+)\/students$/, ({ params }) => {
  const room = school().classrooms.find((c) => c.id === params[0]);
  if (!room) throw new Error('Not found');
  return school()
    .students.filter((s) => s.classroomId === room.id)
    .map((s) => ({
      membershipId: s.membershipId,
      name: s.name,
      rollNumber: s.rollNumber,
      loginId: s.loginId,
      status: 'ACTIVE' as const,
    }))
    .sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, 'en', { numeric: true }));
});

// ── Class books ──
//
// The product's rules, in memory: a presign hands back a key under THIS school
// and THIS class, the register refuses any other, and a student sees only the
// books of the class they are in. The shelf persists across persona switches
// (bookStore.ts); the bytes of a file uploaded in this load are kept too, so
// "Open" shows the real PDF until the next reload and a titled placeholder
// after it.

/** The bytes the mock "uploaded", by key — `mock/api.ts` hands them over. */
const uploadedBytes = new Map<string, Blob>();
const keyForUploadUrl = new Map<string, string>();

/** Called by the mock `uploadToS3` with what it PUT, so a book can be opened. */
export function rememberUpload(uploadUrl: string, blob: Blob): void {
  const key = keyForUploadUrl.get(uploadUrl);
  if (key) uploadedBytes.set(key, blob);
}

function bookPrefix(slug: string, classroomId: string): string {
  return `prototype/tenants/${slug}/books/${classroomId}/`;
}

function bookUrl(book: StoredBook): { url: string; expiresInSeconds: number } {
  const blob = uploadedBytes.get(book.s3Key) ?? placeholderPdf(book.title);
  return { url: URL.createObjectURL(blob), expiresInSeconds: 300 };
}

// Size and type are the product's own limits (`MAX_BOOK_BYTES`), imported.
route('POST', /^\/tenant-admin\/classrooms\/([^/]+)\/books\/presign$/, ({ params, body }) => {
  const room = school().classrooms.find((c) => c.id === params[0]);
  if (!room) throw new Error('Not found');
  const size = Number(body.sizeBytes);
  if (body.contentType !== PDF_CONTENT_TYPE || !(size > 0) || size > MAX_BOOK_BYTES) {
    throw new Error(`Choose a PDF up to ${Math.floor(MAX_BOOK_BYTES / 1024 / 1024)} MB.`);
  }
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const s3Key = `${bookPrefix(school().slug, room.id)}${id}.pdf`;
  const uploadUrl = `/__prototype-upload/books/${id}`;
  keyForUploadUrl.set(uploadUrl, s3Key);
  return { uploadUrl, s3Key };
});
route('POST', /^\/tenant-admin\/classrooms\/([^/]+)\/books$/, ({ params, body }) => {
  const room = school().classrooms.find((c) => c.id === params[0]);
  if (!room) throw new Error('Not found');
  const s3Key = String(body.s3Key ?? '');
  // The prefix IS the ownership check, as in the product.
  if (s3Key.includes('..') || !s3Key.startsWith(bookPrefix(school().slug, room.id))) {
    throw new Error('That upload does not belong to this class.');
  }
  const title = String(body.title ?? '').trim();
  if (!title) throw new Error('Give the book a title.');
  const books = readBooks();
  if (books.some((b) => b.s3Key === s3Key)) {
    throw new Error('That book is already on this class’s shelf.');
  }
  const viewer = me();
  const book: StoredBook = {
    id: `book_${Date.now()}`,
    schoolSlug: school().slug,
    classroomId: room.id,
    title: title.slice(0, 200),
    fileName: String(body.fileName ?? 'book.pdf'),
    sizeBytes: Number(body.sizeBytes) || 0,
    // CWY support acts with no membership, so the product records no uploader.
    uploadedBy: viewer.account.membership ? viewer.account.name : null,
    createdAt: new Date().toISOString(),
    s3Key,
    removedAt: null,
  };
  writeBooks([book, ...books]);
  return toBookDTO(book);
});
route('GET', /^\/tenant-admin\/classrooms\/([^/]+)\/books$/, ({ params }) => {
  const room = school().classrooms.find((c) => c.id === params[0]);
  if (!room) throw new Error('Not found');
  return readBooks()
    .filter((b) => b.schoolSlug === school().slug && b.classroomId === room.id && !b.removedAt)
    .map(toBookDTO);
});
route('GET', /^\/tenant-admin\/books\/([^/]+)\/url$/, ({ params }) => {
  const book = readBooks().find(
    (b) => b.id === params[0] && b.schoolSlug === school().slug && !b.removedAt,
  );
  if (!book) throw new Error('Not found');
  return bookUrl(book);
});
route('DELETE', /^\/tenant-admin\/books\/([^/]+)$/, ({ params }) => {
  const books = readBooks();
  const book = books.find(
    (b) => b.id === params[0] && b.schoolSlug === school().slug && !b.removedAt,
  );
  if (!book) throw new Error('Not found');
  book.removedAt = new Date().toISOString();
  writeBooks(books);
  uploadedBytes.delete(book.s3Key);
  return { removed: true };
});

/** What the console sees: the stored row without its key or address. */
function toBookDTO(book: StoredBook): ClassBookDTO {
  return {
    id: book.id,
    classroomId: book.classroomId,
    title: book.title,
    fileName: book.fileName,
    sizeBytes: book.sizeBytes,
    uploadedBy: book.uploadedBy,
    createdAt: book.createdAt,
  };
}

/** The classes the signed-in student sits in, in their own school. */
function myBookClasses(): { school: MockSchool; classroomIds: Set<string> } | null {
  const persona = me();
  const home = MOCK_SCHOOLS.find((s) => s.slug === persona.tenantSlug);
  if (!home) return null;
  const mine = home.students.filter((s) => s.id === persona.account.id);
  return { school: home, classroomIds: new Set(mine.map((s) => s.classroomId)) };
}

function myBooks(): StoredBook[] {
  const mine = myBookClasses();
  if (!mine) return [];
  return readBooks().filter(
    (b) =>
      b.schoolSlug === mine.school.slug && mine.classroomIds.has(b.classroomId) && !b.removedAt,
  );
}

route('GET', /^\/me\/books$/, (): StudentBookDTO[] => {
  const mine = myBookClasses();
  return myBooks().map((b) => ({
    id: b.id,
    title: b.title,
    fileName: b.fileName,
    sizeBytes: b.sizeBytes,
    createdAt: b.createdAt,
    classroom: {
      id: b.classroomId,
      name: mine?.school.classrooms.find((c) => c.id === b.classroomId)?.name ?? '',
    },
  }));
});
route('GET', /^\/me\/books\/([^/]+)\/url$/, ({ params }) => {
  // "Not found" for a book in someone else's class, exactly as the API says.
  const book = myBooks().find((b) => b.id === params[0]);
  if (!book) throw new Error('Not found');
  return bookUrl(book);
});

/** The mock's createStudent: roll unique per class, ID from the product generator. */
function addStudent(row: { name: string; rollNumber: string; room: ClassroomDTO }): {
  userId: string;
  loginId: string;
} {
  const roll = row.rollNumber.trim();
  if (!ROLL_NUMBER_RE.test(roll) || roll.length > ROLL_NUMBER_MAX) {
    throw new Error('A roll number is letters and digits only.');
  }
  if (
    school().students.some(
      (s) => s.classroomId === row.room.id && s.rollNumber.toLowerCase() === roll.toLowerCase(),
    )
  ) {
    throw new Error(`Roll number ${roll} is already taken in that class.`);
  }
  const here = school();
  const input = {
    name: row.name,
    rollNumber: roll,
    grade: row.room.grade,
    section: row.room.section,
  };
  // DPS shares one issued-ID set with the rest of the mock; any other school's
  // IDs carry its own slug and clash only with its own roster.
  const loginId =
    here === DPS_SCHOOL
      ? issueLoginId(input)
      : pickStudentLoginId({ ...input, schoolSlug: here.slug }, (id) =>
          here.students.some((s) => s.loginId === id),
        );
  const n = school().students.length + 1;
  school().students.push({
    id: `student_new_${n}`,
    membershipId: `mem_student_new_${n}`,
    name: row.name.trim(),
    rollNumber: roll,
    admissionNumber: `${here.slug.split('-')[0]!.toUpperCase()}/2026/${1200 + n}`,
    classroomId: row.room.id,
    board: row.room.board,
    grade: row.room.grade,
    section: row.room.section ?? '',
    loginId,
  });
  row.room.studentCount += 1;
  return { userId: `student_new_${n}`, loginId };
}

route('POST', /^\/tenant-admin\/students$/, ({ body }) => {
  const room = school().classrooms.find((c) => c.id === body.classroomId);
  if (!room) throw new Error('Not found');
  const created = addStudent({
    name: String(body.name ?? ''),
    rollNumber: String(body.rollNumber ?? ''),
    room,
  });
  return { ...created, temporaryPassword: String(body.password ?? '') };
});
route('POST', /^\/tenant-admin\/students\/import$/, ({ body }) => {
  // `students`, as the contract and the page send it — the mock once read
  // `rows`, so every import here reported nothing at all.
  const rows = Array.isArray(body.students) ? (body.students as Record<string, unknown>[]) : [];
  const created: {
    row: number;
    name: string;
    rollNumber: string;
    loginId: string;
    classroomCode: string;
  }[] = [];
  const failed: { row: number; name: string; rollNumber: string; error: string }[] = [];
  rows.forEach((raw, i) => {
    const who = {
      row: i + 1,
      name: String(raw.name ?? ''),
      rollNumber: String(raw.rollNumber ?? ''),
    };
    const code = String(raw.classroomCode ?? '')
      .trim()
      .toLowerCase();
    const room = school().classrooms.find((c) => c.code === code);
    if (!room) {
      failed.push({ ...who, error: 'No class with that code.' });
      return;
    }
    try {
      const { loginId } = addStudent({ name: who.name, rollNumber: who.rollNumber, room });
      created.push({ ...who, loginId, classroomCode: room.code });
    } catch (err) {
      failed.push({
        ...who,
        error: err instanceof Error ? err.message : 'Could not create this student.',
      });
    }
  });
  return { created, failed };
});
route('POST', /^\/tenant-admin\/students\/([^/]+)\/reset-password$/, () => ({
  temporaryPassword: 'Tmp-9147-Palm',
}));

route('GET', /^\/tenant-admin\/staff$/, () => {
  const viewer = me().account.membership?.id ?? null;
  return school().staff.map((s) => {
    const assignments = school().classrooms.flatMap((room) =>
      room.scope
        .filter((row) => row.membershipId === s.membershipId)
        .map((row) => ({
          classroomId: room.id,
          classroomName: room.name,
          subjectId: row.subjectId,
          subjectName: row.subjectName,
          unitId: row.unitId,
          unitName: row.unitName,
        })),
    );
    return {
      membershipId: s.membershipId,
      userId: s.userId,
      name: s.name,
      email: s.email,
      role: s.role,
      status: s.status ?? 'ACTIVE',
      joinedAt: s.joinedAt,
      pendingPasswordChange: s.pendingPasswordChange,
      subjects: s.subjects,
      classroomCount: s.classroomCount,
      provisionedByPlatform: s.provisionedByPlatform ?? false,
      manageable: s.membershipId !== viewer && (!s.provisionedByPlatform || actingAsCwy()),
      classTeacherOf: school()
        .classrooms.filter((room) => school().classTeacherOf[room.id] === s.membershipId)
        .map((room) => ({ id: room.id, name: room.name })),
      assignments,
    };
  });
});
route('POST', /^\/tenant-admin\/staff$/, ({ body }) => {
  const n = school().staff.length + 1;
  const role = body.role === 'SCHOOL_ADMIN' ? 'SCHOOL_ADMIN' : 'TEACHER';
  const member = {
    userId: `user_staff_new_${n}`,
    membershipId: `mem_staff_new_${n}`,
    name: String(body.name ?? '').trim(),
    email: String(body.email ?? '')
      .trim()
      .toLowerCase(),
    role,
    subjects: [],
    joinedAt: new Date().toISOString(),
    classroomCount: 0,
    pendingPasswordChange: true,
    provisionedByPlatform: actingAsCwy(),
    status: 'ACTIVE',
  } satisfies MockStaff;
  school().staff.push(member);
  if (role === 'TEACHER') writeTeacherClassesMock(member.membershipId, body, 'merge');
  return {
    userId: member.userId,
    membershipId: member.membershipId,
    temporaryPassword: 'Tmp-6620-Fern',
  };
});
route('PATCH', /^\/tenant-admin\/staff\/([^/]+)$/, ({ params, body }) => {
  const member = staffByMembership(params[0]);
  if (member.membershipId === me().account.membership?.id) {
    throw new Error('You cannot change your own role or status.');
  }
  if (member.provisionedByPlatform && !actingAsCwy()) throw new Error(PROTECTED_BY_CWY);
  if (body.role !== undefined && body.role !== 'SCHOOL_ADMIN' && body.role !== 'TEACHER') {
    throw new Error('A staff member can be a school admin or a teacher.');
  }
  if (body.role) member.role = body.role as 'SCHOOL_ADMIN' | 'TEACHER';
  if (body.status) member.status = body.status as 'ACTIVE' | 'SUSPENDED' | 'LEFT';
  return { id: member.membershipId, role: member.role, status: member.status ?? 'ACTIVE' };
});
route('PUT', /^\/tenant-admin\/staff\/([^/]+)\/classes$/, ({ params, body }) => {
  const member = staffByMembership(params[0]);
  if (member.role === 'SCHOOL_ADMIN')
    throw new Error('Only an active teacher at your school can be given classes.');
  writeTeacherClassesMock(member.membershipId, body, 'replace');
  return { scopeCount: 0, classTeacherOf: (body.classTeacherOf as string | null) ?? null };
});
route('POST', /^\/tenant-admin\/staff\/([^/]+)\/reset-password$/, ({ params }) => {
  const member = staffByMembership(params[0]);
  if (member.provisionedByPlatform && !actingAsCwy()) throw new Error(PROTECTED_BY_CWY);
  return { temporaryPassword: 'Tmp-2284-Teak' };
});

/** The managed school's boards — what CWY set, and what Edit school changes. */
function schoolBoards(): Board[] {
  return (TENANTS.find((t) => t.slug === school().slug)?.boards ?? ['CBSE']) as Board[];
}

route('GET', /^\/tenant-admin\/curriculum$/, (): CurriculumSelectionDTO => {
  const boards = schoolBoards();
  return {
    academicYear: (({ id, label, slug }) => ({ id, label, slug }))(yearOfSchool()),
    // The school's boards, set by CWY — the Curriculum screen offers only these.
    boards,
    grades: boards.flatMap((board) => [
      { board, grade: 'TEN' as Grade },
      { board, grade: 'TWELVE' as Grade },
    ]),
    // A school runs most of the tree but not all of it — the point of the screen.
    chapterIds: ALL_CHAPTERS.filter((c) => {
      const board = subjectById.get(c.subjectId)?.board;
      return board !== undefined && boards.includes(board) && pick(`${c.id}sel`, 0, 9) > 1;
    }).map((c) => c.id),
    // Nothing skipped below topic level yet; the screen's sub-topic ticks start full.
    excludedSubtopicIds: [],
  };
});
route('PUT', /^\/tenant-admin\/curriculum$/, ({ body }) => {
  // A principal chooses what they teach under their boards, never which boards.
  const grades = (Array.isArray(body.grades) ? body.grades : []) as { board: string }[];
  const boards = schoolBoards() as string[];
  const foreign = grades.find((g) => !boards.includes(g.board));
  if (foreign) {
    throw new Error(
      `Your school does not teach ${foreign.board}. Boards are set by CWY — contact CWY support to add one.`,
    );
  }
  return { ok: true, ...body };
});

// ── Academic year rollover (the product's startAcademicYear, in memory) ──

function rolloverCounts() {
  const rooms = school().classrooms;
  return {
    classes: rooms.length,
    classTeachers: rooms.filter((r) => school().classTeacherOf[r.id]).length,
    teacherAssignments: rooms.reduce((n, r) => n + r.scope.length, 0),
    droppedAssignments: [],
    studentsToReimport: rooms.reduce((n, r) => n + r.studentCount, 0),
  };
}

function nextYearOfSchool() {
  const current = yearOfSchool();
  return (
    [...ACADEMIC_YEARS]
      .sort((a, b) => a.slug.localeCompare(b.slug))
      .find((y) => y.slug.localeCompare(current.slug) > 0) ?? null
  );
}

route('GET', /^\/tenant-admin\/academic-year$/, (): AcademicYearStatusDTO => {
  const current = yearOfSchool();
  const next = nextYearOfSchool();
  return {
    current: { id: current.id, label: current.label },
    available: next ? [{ id: next.id, label: next.label, ready: true, missingBoards: [] }] : [],
    next: next ? { id: next.id, label: next.label } : null,
    preview: next ? { ...rolloverCounts(), missingCohorts: [] } : null,
  };
});

route('POST', /^\/tenant-admin\/academic-year\/start$/, ({ body }): StartAcademicYearResultDTO => {
  const from = yearOfSchool();
  const to = ACADEMIC_YEARS.find((y) => y.id === body.academicYearId);
  if (!to) throw new Error('That academic year does not exist.');
  if (to.id === from.id) {
    return {
      classes: 0,
      classTeachers: 0,
      teacherAssignments: 0,
      droppedAssignments: [],
      studentsToReimport: 0,
      academicYear: { id: to.id, label: to.label },
      previousYear: { id: from.id, label: from.label },
      alreadyStarted: true,
    };
  }
  if (to.slug.localeCompare(from.slug) < 0) {
    throw new Error(`Your school is already in ${from.label}. Choose a later year than that.`);
  }
  const counts = rolloverCounts();
  // Same classes, same codes, same teachers — next year's rows. The rosters
  // are what does not carry: every class starts empty until the import.
  for (const room of school().classrooms) {
    room.academicYear = { id: to.id, label: to.label };
    room.studentCount = 0;
  }
  SCHOOL_YEAR.set(school().slug, to.id);
  return {
    ...counts,
    academicYear: { id: to.id, label: to.label },
    previousYear: { id: from.id, label: from.label },
    alreadyStarted: false,
  };
});

route('GET', /^\/tenant-admin\/settings$/, () => ({
  id: TENANTS.find((t) => t.slug === school().slug)?.id ?? 'tenant_dps',
  name: school().name,
  slug: school().slug,
  signupPolicy: 'ROSTER_ACTIVATION' as const,
  teachersMayCreateStudents: true,
  teachersMayResetStudents: false,
  studentsMayEditOwnName: true,
}));
route('PATCH', /^\/tenant-admin\/settings$/, ({ body }) => ({
  id: TENANTS.find((t) => t.slug === school().slug)?.id ?? 'tenant_dps',
  name: school().name,
  slug: school().slug,
  signupPolicy: 'ROSTER_ACTIVATION' as const,
  teachersMayCreateStudents: true,
  teachersMayResetStudents: false,
  studentsMayEditOwnName: true,
  ...body,
}));

const AUDIT_ACTIONS = [
  'tenant.student.created',
  'tenant.student.password_reset',
  'tenant.staff.created',
  'tenant.classroom.teachers_set',
  'tenant.curriculum.selection_updated',
  'tenant.settings.updated',
  'tenant.roster.imported',
];

route('GET', /^\/tenant-admin\/audit$/, () => {
  const { staff, students } = school();
  // A school with nobody in it has done nothing yet.
  const actor = staff[0];
  if (!actor) return { entries: [], nextCursor: null };
  return {
    entries: AUDIT_ACTIONS.flatMap((action, i) =>
      [0, 1].map((n) => {
        const target = n === 0 ? students[i % Math.max(1, students.length)] : undefined;
        return {
          id: `audit_${i}_${n}`,
          action,
          createdAt: ago(i * 2 + n),
          metadata: { count: pick(`${action}${n}`, 1, 28) },
          actorUser: { id: actor.userId, name: actor.name },
          targetUser: target ? { id: target.id, name: target.name } : null,
        };
      }),
    ),
    nextCursor: null,
  };
});

// ─────────────────────────── platform past papers ───────────────────────────
//
// `/admin/papers` as a platform operator: CWY's own board papers for every
// school. Drafts and what they publish live in localStorage like the teacher's
// papers (`paperStore.ts`), because switching persona is a full navigation and
// the point of the demo is that a student then SEES the paper. An upload is a
// simulated read: the draft shows "Reading PDF…" for a moment, then holds a
// board paper's MCQs from the same subject, each already filed under its
// sub-topic — as the worker's tagging step leaves it.

interface PlatformDraft {
  id: string;
  title: string;
  subjectId: string;
  board: Board;
  grade: Grade;
  examYear: number;
  status: 'draft' | 'processing' | 'review' | 'published' | 'failed';
  source: 'UPLOAD' | 'MANUAL';
  fileName: string | null;
  publishedPaperId: string | null;
  items: TeamItem[];
  createdAt: string;
  updatedAt: string;
}

interface PlatformStore {
  drafts: PlatformDraft[];
  published: { paper: MockPaper; questions: MockQuestion[] }[];
  withdrawn: string[];
}

const PLATFORM_KEY = 'cwy_prototype_platform_papers';

function readPlatform(): PlatformStore {
  try {
    const raw = localStorage.getItem(PLATFORM_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<PlatformStore>) : {};
    return {
      drafts: Array.isArray(parsed.drafts) ? parsed.drafts : [],
      published: Array.isArray(parsed.published) ? parsed.published : [],
      withdrawn: Array.isArray(parsed.withdrawn) ? parsed.withdrawn : [],
    };
  } catch {
    return { drafts: [], published: [], withdrawn: [] };
  }
}

const PLATFORM = readPlatform();
const WITHDRAWN = new Set(PLATFORM.withdrawn);
// What an operator published here is a past paper like any seeded one.
for (const { paper, questions } of PLATFORM.published) registerPastPaper(paper, questions);

function savePlatform(): void {
  try {
    const state: PlatformStore = { ...PLATFORM, withdrawn: [...WITHDRAWN] };
    localStorage.setItem(PLATFORM_KEY, JSON.stringify(state));
  } catch {
    // Storage blocked: it still works for the rest of this load.
  }
}

/** Read at request time, so the routes above can call it. */
function isWithdrawn(paperId: string): boolean {
  return WITHDRAWN.has(paperId);
}

function registerPastPaper(paper: MockPaper, questions: MockQuestion[]): void {
  for (const q of questions) questionById.set(q.id, q);
  paperById.set(paper.id, paper);
  if (!ALL_PAPERS.some((p) => p.id === paper.id)) ALL_PAPERS.unshift(paper);
}

/** The simulated read finishes a couple of seconds after the upload. */
const READ_MS = 2_500;

function draftOf(id: string): PlatformDraft {
  const draft = PLATFORM.drafts.find((d) => d.id === id);
  if (!draft) throw new Error('Paper not found.');
  if (draft.status === 'processing' && Date.now() - Date.parse(draft.createdAt) > READ_MS) {
    const source = papersFor(draft.board, draft.grade, 'pyq').find(
      (p) => p.subjectId === draft.subjectId,
    );
    draft.items = source
      ? questionsOf(source.id)
          .filter((q) => q.type === 'MCQ')
          .slice(0, 6)
          .map((q, i) => ({ ...itemFromQuestion(q, i + 1), explanation: '', mistakes: [] }))
      : [];
    draft.status = draft.items.length ? 'review' : 'failed';
    draft.updatedAt = new Date().toISOString();
    savePlatform();
  }
  return draft;
}

function platformDraftDTO(d: PlatformDraft): PlatformPaperDraftDTO {
  return {
    id: d.id,
    title: d.title,
    fileName: d.fileName,
    board: d.board,
    grade: d.grade,
    subjectId: d.subjectId,
    subjectName: subjectById.get(d.subjectId)?.name ?? null,
    examYear: d.examYear,
    status: d.status,
    source: d.source,
    error: d.status === 'failed' ? 'No questions could be extracted from this paper.' : null,
    publishedPaperId: d.publishedPaperId,
    questionCount: d.items.length,
    totalMarks: d.items.reduce((sum, i) => sum + (i.marks ?? 1), 0),
    items: d.items,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

function newPlatformDraft(
  body: Record<string, unknown>,
  source: PlatformDraft['source'],
): PlatformDraft {
  const subject = subjectById.get(String(body.subjectId ?? ''));
  if (!subject) throw new Error('Subject not found.');
  const examYear = Number(body.examYear);
  if (!Number.isInteger(examYear) || examYear < 1990) throw new Error('Give the year of the exam.');
  const now = new Date().toISOString();
  const draft: PlatformDraft = {
    id: `pp_${Date.now()}`,
    title: String(body.title ?? 'Untitled paper'),
    subjectId: subject.id,
    board: subject.board,
    grade: subject.grade,
    examYear,
    status: source === 'UPLOAD' ? 'processing' : 'draft',
    source,
    fileName: source === 'UPLOAD' ? String(body.fileName ?? 'paper.pdf') : 'Manual entry',
    publishedPaperId: null,
    items: [],
    createdAt: now,
    updatedAt: now,
  };
  PLATFORM.drafts.unshift(draft);
  savePlatform();
  return draft;
}

route('GET', /^\/platform\/papers$/, ({ query }): PlatformPaperRow[] => {
  const board = query.get('board');
  const grade = query.get('grade');
  const year = Number(query.get('year')) || null;
  const status = query.get('status') ?? 'all';
  const inScope = (r: { board: string; grade: string; examYear: number | null }) =>
    (!board || r.board === board) &&
    (!grade || r.grade === grade) &&
    (!year || r.examYear === year);
  const mine = new Map(PLATFORM.drafts.map((d) => [d.publishedPaperId, d]));
  const drafts =
    status === 'all' || status === 'draft'
      ? PLATFORM.drafts
          .filter((d) => !d.publishedPaperId)
          .map((d) => draftOf(d.id))
          .filter(inScope)
          .map((d): PlatformPaperRow => {
            const dto = platformDraftDTO(d);
            return {
              kind: 'DRAFT',
              id: dto.id,
              title: dto.title,
              board: dto.board,
              grade: dto.grade,
              subjectId: dto.subjectId,
              subjectName: dto.subjectName,
              examYear: dto.examYear,
              state: d.status,
              source: dto.source,
              questionCount: dto.questionCount,
              totalMarks: dto.totalMarks,
              error: dto.error,
              sittings: 0,
              createdAt: dto.createdAt,
              updatedAt: dto.updatedAt,
            };
          })
      : [];
  const papers =
    status === 'draft'
      ? []
      : ALL_PAPERS.filter((p) => p.source === 'pyq' && p.examYear !== null && inScope(p))
          .filter((p) =>
            status === 'published'
              ? !isWithdrawn(p.id)
              : status === 'withdrawn'
                ? isWithdrawn(p.id)
                : true,
          )
          .sort((a, b) => (b.examYear ?? 0) - (a.examYear ?? 0))
          .map((p): PlatformPaperRow => ({
            kind: 'PAPER',
            id: p.id,
            title: p.title,
            board: p.board,
            grade: p.grade,
            subjectId: p.subjectId,
            subjectName: p.subjectName,
            examYear: p.examYear,
            state: isWithdrawn(p.id) ? 'withdrawn' : 'published',
            source: mine.get(p.id)?.source ?? 'SEED',
            questionCount: p.questionIds.length,
            totalMarks: p.totalMarks,
            error: null,
            sittings: mine.has(p.id) ? 0 : pick(`${p.id}sittings`, 3, 240),
            createdAt: p.createdAt,
            updatedAt: p.createdAt,
          }));
  return [...drafts, ...papers];
});

route('GET', /^\/platform\/papers\/concepts$/, ({ query }) =>
  conceptsFor(query.get('subjectId') ?? ''),
);

route('POST', /^\/platform\/papers\/drafts$/, ({ body }) =>
  platformDraftDTO(newPlatformDraft(body, 'MANUAL')),
);

route('POST', /^\/platform\/papers\/presign$/, ({ body }) => ({
  uploadUrl: '/__prototype-upload/past-papers',
  s3Key: `past-papers/${me().account.id}/${Date.now()}-${String(body.fileName ?? 'paper.pdf')}`,
}));

route('POST', /^\/platform\/papers\/drafts\/from-pdf$/, ({ body }) =>
  platformDraftDTO(newPlatformDraft(body, 'UPLOAD')),
);

route('GET', /^\/platform\/papers\/drafts\/([^/]+)$/, ({ params }) =>
  platformDraftDTO(draftOf(params[0])),
);

route('PATCH', /^\/platform\/papers\/drafts\/([^/]+)$/, ({ params, body }) => {
  const d = draftOf(params[0]);
  if (d.status === 'published' || d.status === 'processing') {
    throw new Error('This paper is not editable.');
  }
  if (typeof body.title === 'string' && body.title.trim()) d.title = body.title.trim();
  if (Number.isInteger(body.examYear)) d.examYear = Number(body.examYear);
  if (Array.isArray(body.items)) {
    d.items = (body.items as TeamItem[]).map((item, i) => ({ ...item, index: i + 1 }));
    if (d.status === 'failed') d.status = 'draft';
  }
  d.updatedAt = new Date().toISOString();
  savePlatform();
  return platformDraftDTO(d);
});

route('DELETE', /^\/platform\/papers\/drafts\/([^/]+)$/, ({ params }) => {
  const d = draftOf(params[0]);
  if (d.publishedPaperId) throw new Error('Only a draft that was never published can be deleted.');
  PLATFORM.drafts = PLATFORM.drafts.filter((row) => row.id !== d.id);
  savePlatform();
  return { deleted: true };
});

/** The mock's "AI" tag: the word-match, reported as the model's pick. */
function mockTag(question: string, subjectId: string): PlatformTagResult {
  const tag = tagConcept(question, subjectId);
  return tag
    ? {
        tag: {
          subtopicId: tag.subtopicId,
          name: tag.name,
          chapterName: tag.chapterName,
          sure: tag.sure,
        },
        by: 'ai',
        note: null,
      }
    : {
        tag: null,
        by: null,
        note: 'AI could not place this question confidently. Choose its sub-topic yourself.',
      };
}

route('POST', /^\/platform\/papers\/drafts\/([^/]+)\/tag$/, ({ params, body }) => {
  const d = draftOf(params[0]);
  const index = Number(body.index);
  const row = d.items.find((item) => item.index === index);
  if (!row) throw new Error('Question not found in this paper.');
  const result = mockTag(row.question, d.subjectId);
  const tag = result.tag;
  if (tag) {
    d.items = d.items.map((item) =>
      item.index === index ? { ...item, subtopicId: tag.subtopicId, concept: tag.name } : item,
    );
    savePlatform();
  }
  return { ...platformDraftDTO(d), ...result };
});

route('POST', /^\/platform\/papers\/drafts\/([^/]+)\/generate-content$/, ({ params, body }) => {
  const d = draftOf(params[0]);
  const index = Number(body.index);
  const asked = Array.isArray(body.parts) ? (body.parts as string[]) : [...TEAM_PARTS];
  d.items = d.items.map((item) =>
    item.index === index
      ? applyDraft(item, asked, body.mode === 'rewrite', d.subjectId, `${d.id}__${index}`)
      : item,
  );
  savePlatform();
  return platformDraftDTO(d);
});

route('POST', /^\/platform\/papers\/drafts\/([^/]+)\/publish$/, ({ params }) => {
  const d = draftOf(params[0]);
  if (d.publishedPaperId) return { paperId: d.publishedPaperId, questionCount: d.items.length };
  if (d.items.length === 0) throw new Error('This paper has no questions to publish.');
  const list = (rows: TeamItem[]) => rows.map((i) => i.index).join(', ');
  const notMcq = d.items.filter((i) => !isEnabledQuestionType(i.type ?? 'SHORT_DESC'));
  if (notMcq.length) {
    throw new Error(
      `Questions ${list(notMcq)} are written-answer questions. Papers are multiple choice only for now — change them to multiple choice or remove them.`,
    );
  }
  const incomplete = d.items.filter(
    (i) =>
      !i.question.trim() ||
      (i.options ?? []).filter((o) => o.trim()).length < 2 ||
      i.correctOptionIdx === null ||
      i.correctOptionIdx === undefined,
  );
  if (incomplete.length) {
    throw new Error(
      `Questions ${list(incomplete)} need text, at least two options and a correct choice.`,
    );
  }
  const real = new Set(conceptsFor(d.subjectId).map((c) => c.subtopicId));
  const untagged = d.items.filter((i) => !i.subtopicId || !real.has(i.subtopicId));
  if (untagged.length) {
    throw new Error(
      `Questions ${list(untagged)} are not filed under a sub-topic of ${subjectById.get(d.subjectId)?.name ?? 'this subject'}. A past paper reaches every school, so choose one for each before publishing.`,
    );
  }
  const built = publishedPaper({
    id: `pyq_platform_${d.id}`,
    title: d.title,
    subjectId: d.subjectId,
    subjectName: subjectById.get(d.subjectId)?.name ?? '',
    board: d.board,
    grade: d.grade,
    classroomId: '',
    items: d.items.map((item) => ({
      ...item,
      answer: item.answer?.trim() || (item.options?.[item.correctOptionIdx ?? 0] ?? ''),
    })),
  });
  // Every school's, not a class's: a past paper with its year.
  const paper: MockPaper = {
    ...built.paper,
    source: 'pyq',
    examYear: d.examYear,
    classroomId: null,
  };
  registerPastPaper(paper, built.questions);
  PLATFORM.published.push({ paper, questions: built.questions });
  d.status = 'published';
  d.publishedPaperId = paper.id;
  d.updatedAt = new Date().toISOString();
  savePlatform();
  return { paperId: paper.id, questionCount: d.items.length };
});

function publishedOf(paperId: string): MockPaper {
  const paper = paperById.get(paperId);
  if (!paper || paper.source !== 'pyq') throw new Error('Paper not found.');
  return paper;
}

route('GET', /^\/platform\/papers\/published\/([^/]+)$/, ({ params }): PublishedPaperDTO => {
  const paper = publishedOf(params[0]);
  const fromHere = PLATFORM.published.some((p) => p.paper.id === paper.id);
  return {
    id: paper.id,
    title: paper.title,
    board: paper.board,
    grade: paper.grade,
    subjectId: paper.subjectId,
    subjectName: paper.subjectName,
    examYear: paper.examYear,
    source: fromHere ? 'PLATFORM_UPLOAD' : 'SEED',
    withdrawnAt: isWithdrawn(paper.id) ? new Date().toISOString() : null,
    sittings: fromHere ? 0 : pick(`${paper.id}sittings`, 3, 240),
    totalMarks: paper.totalMarks,
    totalSeconds: paper.totalSeconds,
    items: questionsOf(paper.id).map((q, i): PublishedPaperItem => ({
      ...itemFromQuestion(q, i + 1),
      questionId: q.id,
    })),
  };
});

route('POST', /^\/platform\/papers\/published\/([^/]+)\/(withdraw|restore)$/, ({ params }) => {
  const paper = publishedOf(params[0]);
  if (params[1] === 'withdraw') WITHDRAWN.add(paper.id);
  else WITHDRAWN.delete(paper.id);
  savePlatform();
  return {
    paperId: paper.id,
    withdrawnAt: isWithdrawn(paper.id) ? new Date().toISOString() : null,
  };
});

/** The editor's Explanation, as a question stores it: a theory line, then the steps. */
function applyExplanation(q: MockQuestion, explanation: string): void {
  const [theory = '', ...steps] = explanation
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  q.theoryRef = theory;
  q.workedExamples = steps.map((line, i) => {
    const flat = line.replace(/^\s*\d+[.)]\s*/, '');
    const at = flat.indexOf(' — ');
    return at > 0
      ? { step: flat.slice(0, at), explanation: flat.slice(at + 3) }
      : { step: `Step ${i + 1}`, explanation: flat };
  });
}

route(
  'PATCH',
  /^\/platform\/papers\/published\/([^/]+)\/questions\/([^/]+)$/,
  ({ params, body }) => {
    const paper = publishedOf(params[0]);
    const q = questionById.get(params[1]);
    if (!q || !paper.questionIds.includes(q.id)) throw new Error('Question not found.');
    const index = paper.questionIds.indexOf(q.id) + 1;
    const before = itemFromQuestion(q, index);
    const item = body.item as TeamItem;
    const changed: string[] = [];
    const same = (a: unknown, b: unknown) =>
      JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    if (!same(item.lightHint, before.lightHint) || !same(item.strongHint, before.strongHint)) {
      q.tipsText = item.lightHint ?? '';
      q.strongHintText = item.strongHint ?? '';
      changed.push('hints');
    }
    if (!same(item.explanation, before.explanation)) {
      applyExplanation(q, item.explanation ?? '');
      changed.push('explanation');
    }
    if (!same(item.mistakes, before.mistakes)) {
      q.commonErrors = (item.mistakes ?? []).map((description) => ({ description, frequency: 0 }));
      changed.push('mistakes');
    }
    if (!same(item.videoRef ?? null, before.videoRef ?? null)) {
      q.videoRef = item.videoRef ?? null;
      changed.push('video');
    }
    if (item.subtopicId && item.subtopicId !== q.subtopicId) {
      const st = subtopicById.get(item.subtopicId);
      if (!st) throw new Error('That sub-topic is not in this subject’s syllabus.');
      q.subtopicId = st.id;
      q.subtopicName = st.name;
      q.topicName = chapterById.get(st.chapterId)?.name ?? q.topicName;
      changed.push('sub-topic');
    }
    const keyChanged =
      !same(item.question, before.question) ||
      !same(item.options, before.options) ||
      !same(item.correctOptionIdx, before.correctOptionIdx);
    if (keyChanged) {
      if (!body.confirmKeyChange) {
        throw new Error(
          'Students have already sat this question, and their results will not be re-marked. Confirm to change its question or answer key anyway.',
        );
      }
      q.text = item.question;
      q.options = item.options ?? undefined;
      q.correctOptionIdx = item.correctOptionIdx ?? undefined;
      q.correctAnswer = item.options?.[item.correctOptionIdx ?? 0] ?? item.answer;
      changed.push('answer key');
    }
    savePlatform();
    return { item: { ...itemFromQuestion(q, index), questionId: q.id }, changed };
  },
);

route('POST', /^\/platform\/papers\/tag$/, ({ body }) =>
  mockTag(String(body.question ?? ''), String(body.subjectId ?? '')),
);

route('POST', /^\/platform\/papers\/team-draft$/, ({ body }) => {
  const item = body.item as TeamItem;
  const asked = Array.isArray(body.parts) ? (body.parts as string[]) : [...TEAM_PARTS];
  const subjectId = String(body.subjectId ?? '');
  return applyDraft(item, asked, body.mode === 'rewrite', subjectId, `pp__${item.question}`);
});

route('GET', /^\/platform\/papers\/published\/([^/]+)\/help$/, ({ params }): PaperHelpContent => {
  const paper = publishedOf(params[0]);
  return {
    format: PAPER_HELP_FORMAT,
    paperId: paper.id,
    title: paper.title,
    questions: Object.fromEntries(
      questionsOf(paper.id).map((q, i) => [
        q.id,
        {
          number: i + 1,
          prompt: q.text,
          tipsText: q.tipsText ?? '',
          strongHintText: q.strongHintText ?? '',
          theoryRef: q.theoryRef ?? '',
          videoRef: q.videoRef ?? '',
          workedExamples: q.workedExamples,
          commonErrors: q.commonErrors.map((e) => ({ description: e.description, weight: 1 })),
        },
      ]),
    ),
  };
});

/** The product's own schema validates the upload, so a file the mock takes the API takes. */
route('PUT', /^\/platform\/papers\/published\/([^/]+)\/help$/, ({ params, body }) => {
  const paper = publishedOf(params[0]);
  const parsed = paperHelpSchema.safeParse(body.content);
  if (!parsed.success) {
    throw new Error(
      `This file is not a valid paper help file — ${describeTheoryNoteErrors(parsed.error).join('; ')}`,
    );
  }
  if (parsed.data.paperId !== paper.id) {
    throw new Error(`This help file is for paper ${parsed.data.paperId}, not this one.`);
  }
  const strangers = Object.keys(parsed.data.questions).filter(
    (id) => !paper.questionIds.includes(id),
  );
  if (strangers.length) {
    throw new Error(`These questions are not on this paper: ${strangers.join(', ')}.`);
  }
  let updated = 0;
  // Only what differs is written, as in the API: a download → upload round-trip changes nothing.
  const text = (v: string | null | undefined) => v?.trim() || '';
  for (const [id, help] of Object.entries(parsed.data.questions)) {
    const q = questionById.get(id)!;
    let changed = false;
    const set = <K extends 'tipsText' | 'strongHintText' | 'theoryRef'>(
      key: K,
      v?: string | null,
    ) => {
      if (v !== undefined && text(v) !== text(q[key])) {
        q[key] = text(v);
        changed = true;
      }
    };
    set('tipsText', help.tipsText);
    set('strongHintText', help.strongHintText);
    set('theoryRef', help.theoryRef);
    if (help.videoRef !== undefined && text(help.videoRef) !== text(q.videoRef)) {
      q.videoRef = text(help.videoRef) || null;
      changed = true;
    }
    if (
      help.workedExamples &&
      JSON.stringify(help.workedExamples) !== JSON.stringify(q.workedExamples)
    ) {
      q.workedExamples = help.workedExamples;
      changed = true;
    }
    const descriptions = (help.commonErrors ?? []).map((e) =>
      typeof e === 'string' ? e : e.description,
    );
    if (
      help.commonErrors &&
      JSON.stringify(descriptions) !== JSON.stringify(q.commonErrors.map((e) => e.description))
    ) {
      const seen = new Map(q.commonErrors.map((e) => [e.description, e.frequency]));
      q.commonErrors = descriptions.map((description) => ({
        description,
        frequency: seen.get(description) ?? 0,
      }));
      changed = true;
    }
    if (changed) updated += 1;
  }
  savePlatform();
  return { updated, unchanged: Object.keys(parsed.data.questions).length - updated };
});
