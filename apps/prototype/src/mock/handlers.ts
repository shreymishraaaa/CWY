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
  AnalyticsSummary,
  AttemptBody,
  Board,
  BinColor,
  ClassroomDTO,
  CommonErrorGroup,
  CurriculumSelectionDTO,
  CurriculumTreeDTO,
  CustomPaperDetail,
  CustomPaperListItem,
  DailyStudyPlanDTO,
  FormulaItem,
  Grade,
  HomeworkPreview,
  JobStatus,
  MarksBreakdownReport,
  PTMReportDTO,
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
  TeacherPaperSummaryDTO,
  TeacherRosterResponse,
  TenantPublicDTO,
  TimeAnalysisReport,
  TopicWiseReport,
  WeeklySheetDTO,
} from '@cwy/config/contracts';
import { currentPersona, PERSONAS, SCHOOL_NAME, SCHOOL_SLUG } from '~/mock/personas';
import { buildMasterySheet, listMasterySheets } from '~/mock/masterySheet';
import {
  buildClassActionPlan,
  buildStudentActionPlan,
  listClassPlans,
  listStudentPlans,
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
  GRADES_LIST,
  REFERENCE_PAPER,
  STAFF,
  STUDENTS,
  STUDENT_PAPERS,
  getStudentPaper,
  answeredQuestion,
  attemptsFor,
  binFor,
  chapterById,
  curriculumSubjects,
  openSession,
  paperById,
  papersFor,
  pick,
  pickOne,
  questionById,
  questionsOf,
  recentDayKeys,
  resultsFor,
  stripQuestion,
  studentById,
  submittedPaper,
  studentPaperId,
  subjectById,
  subjectsFor,
  subtopicById,
  subtopicDTOs,
  todayKey,
  type MockPaper,
  type MockQuestion,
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
  return currentPersona() ?? PERSONAS.find((p) => p.id === 'platform-student')!;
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

route('GET', /^\/me$/, () => me().account);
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

route('GET', /^\/curriculum\/tree$/, ({ query }): CurriculumTreeDTO => {
  const { board, grade } = scopeFromQueryOrMe(query);
  return {
    academicYear: ACADEMIC_YEARS.find((y) => y.id === query.get('academicYearId')) ?? ACADEMIC_YEAR,
    boards: BOARDS_LIST,
    grades: GRADES_LIST,
    subjects: curriculumSubjects(board, grade),
  };
});

route('GET', /^\/curriculum\/chapters\/([^/]+)\/subtopics$/, ({ params }) =>
  subtopicDTOs(params[0]),
);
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

route('GET', /^\/papers$/, ({ query }) => {
  const { board, grade } = scopeFromQueryOrMe(query);
  if (query.get('source') === 'teacher') {
    const persona = me();
    // One unattempted, one mid-paper, the rest submitted — so all three states a
    // student can see on this list are visible in a demo.
    return papersFor(board, grade, 'teacher').map((p, i): TeacherPaperSummaryDTO => ({
      id: p.id,
      title: p.title,
      mode: p.mode,
      totalMarks: p.totalMarks,
      totalSeconds: p.totalSeconds,
      questionCount: p.questionIds.length,
      createdAt: p.createdAt,
      subjectName: p.subjectName,
      attempt:
        i === 0
          ? null
          : {
              studentPaperId: studentPaperId(persona.account.id, p.id),
              status: i === 1 ? 'in_progress' : 'submitted',
            },
    }));
  }
  return papersFor(board, grade, 'pyq').map(paperSummary);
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

route('POST', /^\/student-papers$/, ({ body }) => {
  const paperId = String(body.paperId ?? REFERENCE_PAPER.id);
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
 */
route('POST', /^\/student-papers\/([^/]+)\/attempts$/, ({ body }) => {
  const attempt = body as unknown as AttemptBody;
  const question = questionById.get(attempt.questionId);
  const attemptIndex = attempt.attemptIndex ?? 1;
  const correct =
    question?.type === 'MCQ'
      ? Number(attempt.answer) === question.correctOptionIdx
      : // A typed answer of any substance is generously accepted from attempt 2 on,
        // so a demo can show both branches without knowing the answer key.
        String(attempt.answer ?? '').trim().length > 24 || attemptIndex >= 2;

  if (correct || attemptIndex >= 3) {
    const bin: BinColor = !correct
      ? 'PINK'
      : attemptIndex === 1
        ? 'GREEN'
        : attemptIndex === 2
          ? 'BLUE'
          : 'ORANGE';
    return {
      finalized: true,
      isCorrect: correct,
      finalBin: bin,
      earnedMarks: Math.round((question?.maxMarks ?? 1) * BIN_MARK_FRACTION[bin]),
      attemptsUsed: attemptIndex,
      overTime: false,
      scaffoldActive: bin === 'PINK',
    };
  }

  return {
    finalized: false,
    isCorrect: false,
    nextState: `ATTEMPT_${attemptIndex + 1}`,
    nextAttemptIndex: attemptIndex + 1,
    support: supportFor(question, attemptIndex),
  };
});

function supportFor(question: MockQuestion | undefined, attemptIndex: number) {
  if (!question) return null;
  return attemptIndex === 1
    ? { tier: 'HINTS' as const, content: { tipsText: question.tipsText } }
    : {
        tier: 'CONTENT' as const,
        content: {
          tipsText: question.tipsText,
          strongHintText: question.strongHintText,
          theoryRef: question.theoryRef,
          videoRef: question.videoRef,
          workedExamples: question.workedExamples,
        },
      };
}

route('GET', /^\/student-papers\/([^/]+)\/support\/([^/]+)$/, ({ params }) => ({
  support: supportFor(questionById.get(params[1]), 2),
}));

route('POST', /^\/student-papers\/([^/]+)\/submit$/, ({ params }) => {
  const sp = getStudentPaper(params[0]);
  if (sp) {
    sp.status = 'submitted';
    sp.submittedAt = new Date().toISOString();
    STUDENT_PAPERS.set(sp.id, sp);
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

route('GET', /^\/dashboard\/([^/]+)\/task-cards$/, ({ params, query }) => {
  const sid = params[0];
  const persona = me();
  const board = persona.account.membership?.board ?? 'CBSE';
  const grade = persona.account.membership?.grade ?? 'TEN';
  const pool = ALL_QUESTIONS.filter((q) => q.board === board && q.grade === grade).slice(0, 40);
  const cards = pool.map((q, i) => {
    const subtopic = subtopicById.get(q.subtopicId)!;
    const chapter = chapterById.get(subtopic.chapterId)!;
    const bin = binFor(sid, q.id);
    const due = new Date();
    due.setDate(due.getDate() + (i % 5) - 2);
    return {
      id: `card_${sid}_${q.id}`,
      questionId: q.id,
      currentBin: bin,
      dueDate: due.toISOString(),
      lastReviewedAt: ago(pick(`${q.id}rev`, 1, 20)),
      easeFactor: 2.5,
      reviewCount: pick(`${q.id}count`, 0, 6),
      movedToGreenByStudent: false,
      confirmedGreen: bin === 'GREEN',
      subjectId: chapter.subjectId,
      topicId: chapter.id,
      topicName: chapter.name,
      subtopicId: subtopic.id,
      subtopicName: subtopic.name,
      questionText: q.text,
      questionType: q.type,
      options: q.options ?? null,
      correctAnswer: q.correctAnswer,
      submittedAnswer: bin === 'PINK' ? 'Left blank' : 'Student’s answer',
      earnedMarks: Math.round(q.maxMarks * BIN_MARK_FRACTION[bin]),
      maxMarks: q.maxMarks,
      tipsText: q.tipsText,
      videoRef: q.videoRef,
      theoryRef: q.theoryRef,
      scaffoldSetRef: `scaffold/${subtopic.id}`,
    };
  });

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

/** The card mutations all answer with the card in its new state. */
function cardEcho(cardId: string, patch: Record<string, unknown>) {
  const questionId = cardId.split('_').slice(2).join('_');
  const q = questionById.get(questionId);
  return {
    id: cardId,
    questionId,
    currentBin: 'GREEN',
    dueDate: new Date().toISOString(),
    lastReviewedAt: new Date().toISOString(),
    easeFactor: 2.6,
    reviewCount: 1,
    movedToGreenByStudent: true,
    confirmedGreen: true,
    subjectId: '',
    topicId: '',
    topicName: q?.topicName ?? '',
    subtopicId: q?.subtopicId ?? '',
    subtopicName: q?.subtopicName ?? '',
    questionText: q?.text ?? '',
    questionType: q?.type,
    options: q?.options ?? null,
    earnedMarks: q?.maxMarks ?? 1,
    maxMarks: q?.maxMarks ?? 1,
    ...patch,
  };
}

route('PATCH', /^\/dashboard\/task-cards\/([^/]+)\/move-to-green$/, ({ params }) =>
  cardEcho(params[0], {}),
);
route('PATCH', /^\/dashboard\/task-cards\/([^/]+)\/move$/, ({ params, body }) =>
  cardEcho(params[0], { currentBin: body.targetBin ?? 'GREEN' }),
);
route('POST', /^\/dashboard\/task-cards\/([^/]+)\/review$/, ({ params, body }) =>
  cardEcho(params[0], { currentBin: body.recalled ? 'GREEN' : 'BLUE', reviewCount: 2 }),
);
route('POST', /^\/dashboard\/task-cards\/([^/]+)\/reattempt$/, ({ params, body }) => {
  const questionId = params[0].split('_').slice(2).join('_');
  const q = questionById.get(questionId);
  const isCorrect = q?.type === 'MCQ' ? Number(body.answer) === q.correctOptionIdx : true;
  return { isCorrect, card: cardEcho(params[0], { currentBin: isCorrect ? 'GREEN' : 'BLUE' }) };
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

route('GET', /^\/practice\/formulas$/, (): FormulaItem[] =>
  ALL_QUESTIONS.slice(0, 8).map((q, i) => ({
    subtopicId: q.subtopicId,
    subtopicName: q.subtopicName ?? '',
    theoryRef: q.theoryRef ?? null,
    lastFailedAt: ago(i + 1),
  })),
);

route('GET', /^\/practice\/common-errors$/, (): CommonErrorGroup[] =>
  ALL_QUESTIONS.slice(0, 6).map((q) => ({
    subtopicId: q.subtopicId,
    subtopicName: q.subtopicName ?? '',
    errors: q.commonErrors,
  })),
);

route('GET', /^\/practice\/subtopics\/([^/]+)\/resources$/, ({ params }) => {
  const st = subtopicById.get(params[0]);
  return {
    theoryRefs: st ? [`${st.name} — one-page note`, `${st.name} — solved board questions`] : [],
    videoRefs: st ? ['dQw4w9WgXcQ'] : [],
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
  return papersFor(board, grade).map((p) => {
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

route('POST', /^\/tutor\/(session|topic)$/, ({ body }) => {
  const history = Array.isArray(body.studentHistory) ? body.studentHistory : [];
  return {
    tutorMessage: TUTOR_LINES[history.length % TUTOR_LINES.length],
    suggestScaffold: history.length >= 3,
  };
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

route('GET', /^\/teacher\/classrooms$/, (): TeacherClassroomDTO[] =>
  myClassrooms().map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    board: c.board,
    grade: c.grade,
    studentCount: c.studentCount,
    subjects: c.scope.map((s) => ({ id: s.subjectId, name: s.subjectName, units: null })),
  })),
);

function teacherPapers(): TeacherPaperListItem[] {
  const membershipId = me().account.membership?.id;
  return myClassrooms().flatMap((classroom, ci) => {
    // A paper belongs to a classroom AND a subject the caller holds there —
    // never to "everything taught in that room". Rule 5, in miniature.
    const mine = classroom.scope.filter((s) => s.membershipId === membershipId);
    const subjectIds = new Set((mine.length > 0 ? mine : classroom.scope).map((s) => s.subjectId));
    return papersFor(classroom.board, classroom.grade, 'teacher')
      .filter((p) => subjectIds.has(p.subjectId))
      .slice(0, 3)
      .map((p, i): TeacherPaperListItem => {
        const published = i < 2;
        return {
          id: `cp_${classroom.id}_${p.id}`,
          paperId: published ? p.id : null,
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
        };
      });
  });
}

route('GET', /^\/teacher\/papers$/, () => teacherPapers());

route('GET', /^\/teacher\/papers\/([^/]+)\/overview$/, ({ params }): TeacherOverview => {
  const paper = paperById.get(params[0]) ?? ALL_PAPERS[0];
  const roster = STUDENTS.slice(0, 20);
  const topBinCounts = emptyBins();
  let totalScore = 0;
  for (const student of roster) {
    for (const qid of paper.questionIds) {
      const bin = binFor(student.id, qid);
      topBinCounts[bin] += 1;
      totalScore += Math.round((questionById.get(qid)?.maxMarks ?? 1) * BIN_MARK_FRACTION[bin]);
    }
  }
  const avgScore = Math.round(totalScore / roster.length);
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
    questionStats: paper.questionIds.map((qid) => {
      const q = questionById.get(qid)!;
      const counts = emptyBins();
      for (const student of roster) counts[binFor(student.id, qid)] += 1;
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
        if (!answeredQuestion(student, i)) return null;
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
        status: submittedPaper(student) ? ('submitted' as const) : ('in_progress' as const),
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

route('GET', /^\/teacher\/class-plans$/, ({ query }) => {
  const { board, grade } = scopeFromQueryOrMe(query);
  return listClassPlans(board, grade);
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

route('POST', /^\/teacher\/homework\/generate$/, (): HomeworkPreview[] =>
  STUDENTS.slice(0, 12).map((student, i) => {
    const items = [
      { type: 'SPEED_DRILL' as const, subtopicId: ALL_QUESTIONS[i].subtopicId, estSeconds: 300 },
      { type: 'VIDEO' as const, ref: 'dQw4w9WgXcQ', estSeconds: 420 },
      { type: 'PRACTICE' as const, questionId: ALL_QUESTIONS[i + 1].id, estSeconds: 600 },
    ];
    return {
      homeworkId: `hw_${student.id}`,
      studentId: student.id,
      items,
      estTotalSeconds: items.reduce((s, it) => s + it.estSeconds, 0),
      flags: i % 5 === 0 ? ['heavy'] : [],
    };
  }),
);
route('POST', /^\/teacher\/homework\/([^/]+)\/send$/, () => ({ ok: true }));
route('POST', /^\/teacher\/mini-tests$/, () => ({ id: `mini_${Date.now()}` }));

route('POST', /^\/teacher\/ptm-reports$/, ({ body }): PTMReportDTO => {
  const student = studentById.get(String(body.studentId ?? '')) ?? STUDENTS[0];
  const chapters = ALL_CHAPTERS.filter((c) => subjectById.get(c.subjectId)?.grade === 'TEN').slice(
    0,
    6,
  );
  return {
    id: `ptm_${student.id}`,
    studentId: student.id,
    studentName: student.name,
    teacherId: me().account.id,
    board: student.board,
    grade: student.grade,
    termStart: '2026-04-01',
    termEnd: '2026-08-20',
    effortData: { totalHours: 58, avgSessionMin: 31, daysPerWeek: 4 },
    progressData: chapters.map((c) => ({
      topicId: c.id,
      topicName: c.name,
      startBand: pickOne(`${c.id}start`, ['ORANGE_PINK', 'BLUE'] as const),
      endBand: pickOne(`${c.id}end`, ['BLUE', 'GREEN'] as const),
      papersCount: pick(`${c.id}papers`, 2, 6),
    })),
    strengthTopics: chapters.slice(0, 2).map((c) => ({ topicId: c.id, name: c.name })),
    growthTopics: chapters.slice(-2).map((c) => ({ topicId: c.id, name: c.name })),
    nextSteps: [
      'Twenty minutes of speed drills on trigonometric identities, three days a week.',
      'Re-attempt the two Orange questions from unit test 2 before the next class.',
      'Sit the 2024 board paper under timed conditions by the end of the month.',
    ],
  };
});
route('POST', /^\/teacher\/ptm-reports\/([^/]+)\/pdf$/, ({ params }) => ({
  url: `/__prototype-upload/ptm/${params[0]}.pdf`,
  filename: `ptm-report-${params[0]}.pdf`,
}));

// ─────────────── teacher custom papers (upload → review → publish) ───────────────

function customPaperList(): CustomPaperListItem[] {
  return teacherPapers().map((p) => ({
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
    questionCount: p.questionCount,
    totalMarks: p.totalMarks,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  }));
}

/** Edits made in the review table, held for the life of the page. */
const customPaperEdits = new Map<string, CustomPaperDetail['items']>();

function customPaperDetail(id: string): CustomPaperDetail {
  const row = customPaperList().find((p) => p.id === id) ?? customPaperList()[0];
  const paperId = row.publishedPaperId ?? ALL_PAPERS[0].id;
  const items =
    customPaperEdits.get(id) ??
    questionsOf(paperId).map((q, i) => ({
      index: i + 1,
      type: q.type === 'AUDIO' ? ('SHORT_DESC' as const) : q.type,
      question: q.text,
      answer: q.correctAnswer,
      marks: q.maxMarks,
      lightHint: q.tipsText ?? undefined,
      strongHint: q.strongHintText ?? undefined,
      concept: q.subtopicName,
      options: q.options ?? null,
      correctOptionIdx: q.correctOptionIdx ?? null,
    }));
  return { ...row, id, error: null, items };
}

route('GET', /^\/teacher\/custom-papers$/, () => customPaperList());
route('GET', /^\/teacher\/custom-papers\/([^/]+)$/, ({ params }) => customPaperDetail(params[0]));
route('POST', /^\/teacher\/custom-papers$/, () => ({ id: customPaperList()[0].id }));
route('PATCH', /^\/teacher\/custom-papers\/([^/]+)$/, ({ params, body }) => {
  if (Array.isArray(body.items)) {
    customPaperEdits.set(params[0], body.items as CustomPaperDetail['items']);
  }
  return customPaperDetail(params[0]);
});
route('POST', /^\/teacher\/custom-papers\/([^/]+)\/generate-content$/, ({ params }) =>
  customPaperDetail(params[0]),
);
route('POST', /^\/teacher\/custom-papers\/([^/]+)\/publish$/, ({ params }) => ({
  paperId: customPaperDetail(params[0]).publishedPaperId ?? ALL_PAPERS[0].id,
}));
route('POST', /^\/teacher\/custom-upload$/, () => ({
  customPaperId: customPaperList()[0].id,
  status: 'processing',
}));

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
route('POST', /^\/admin\/questions$/, () => ({ id: `q_authored_${Date.now()}` }));

// ─────────────────────────── platform console ───────────────────────────

const TENANTS = [
  {
    id: 'tenant_cwy',
    name: 'CWY',
    slug: 'cwy',
    type: 'FIRST_PARTY' as const,
    status: 'ACTIVE' as const,
    signupPolicy: 'OPEN_APPROVAL' as const,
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
    createdAt: '2026-05-14T04:00:00.000Z',
    classroomCount: 6,
    memberCount: 214,
    roleCounts: { STUDENT: 202, TEACHER: 11, SCHOOL_ADMIN: 1 },
  },
  {
    id: 'tenant_svm',
    name: 'Saraswati Vidya Mandir, Pune',
    slug: 'svm-pune',
    type: 'SCHOOL' as const,
    status: 'SUSPENDED' as const,
    signupPolicy: 'CLOSED' as const,
    createdAt: '2026-06-02T04:00:00.000Z',
    classroomCount: 3,
    memberCount: 96,
    roleCounts: { STUDENT: 92, TEACHER: 3, SCHOOL_ADMIN: 1 },
  },
];

route('GET', /^\/platform\/tenants$/, () => TENANTS);
route('POST', /^\/platform\/tenants$/, ({ body }) => ({
  tenantId: `tenant_${Date.now()}`,
  slug: String(body.slug ?? 'new-school'),
  adminUserId: `user_${Date.now()}`,
  adminTemporaryPassword: 'Tmp-4821-Kite',
}));
route('GET', /^\/platform\/tenants\/([^/]+)$/, ({ params }) => {
  const tenant = TENANTS.find((t) => t.id === params[0]) ?? TENANTS[1];
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    type: tenant.type,
    signupPolicy: tenant.signupPolicy,
    teachersMayCreateStudents: true,
    teachersMayResetStudents: false,
    studentsMayEditOwnName: true,
    staff: STAFF.map((s) => ({
      id: s.membershipId,
      role: s.role,
      status: 'ACTIVE',
      user: { id: s.userId, name: s.name, email: s.email },
    })),
  };
});
route('PATCH', /^\/platform\/tenants\/([^/]+)$/, ({ body }) => ({ ok: true, ...body }));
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
  };
  CLASSROOMS.push(created);
  return created;
}

route('GET', /^\/tenant-admin\/classrooms$/, () => CLASSROOMS);
route('POST', /^\/tenant-admin\/classrooms$/, ({ body }) => newClassroom(body));
route('PUT', /^\/tenant-admin\/classrooms\/([^/]+)\/teachers$/, () => ({ ok: true }));

route('GET', /^\/tenant-admin\/students$/, () =>
  STUDENTS.map((s) => ({
    membershipId: s.membershipId,
    userId: s.id,
    name: s.name,
    status: 'ACTIVE',
    loginId: s.rollNumber,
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
        name: CLASSROOMS.find((c) => c.id === s.classroomId)?.name ?? '',
      },
    ],
  })),
);
route('POST', /^\/tenant-admin\/students$/, () => ({
  userId: `user_${Date.now()}`,
  temporaryPassword: 'Tmp-5502-Neem',
}));
route('POST', /^\/tenant-admin\/students\/import$/, ({ body }) => {
  const rows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
  return {
    created: rows.slice(0, Math.max(0, rows.length - 1)).map((row, i) => ({
      row: i + 1,
      name: String(row.name ?? ''),
      loginId: String(row.loginId ?? ''),
      classroomCode: String(row.classroomCode ?? ''),
    })),
    failed: rows.slice(Math.max(0, rows.length - 1)).map((row, i) => ({
      row: rows.length - 1 + i + 1,
      loginId: String(row.loginId ?? ''),
      error: 'A student with this roll number already exists in that class.',
    })),
  };
});
route('POST', /^\/tenant-admin\/students\/([^/]+)\/reset-password$/, () => ({
  temporaryPassword: 'Tmp-9147-Palm',
}));

route('GET', /^\/tenant-admin\/staff$/, () =>
  STAFF.map((s) => ({
    membershipId: s.membershipId,
    userId: s.userId,
    name: s.name,
    email: s.email,
    role: s.role,
    status: 'ACTIVE',
    joinedAt: s.joinedAt,
    pendingPasswordChange: s.pendingPasswordChange,
    subjects: s.subjects,
    classroomCount: s.classroomCount,
  })),
);
route('POST', /^\/tenant-admin\/staff$/, () => ({
  userId: `user_${Date.now()}`,
  membershipId: `mem_${Date.now()}`,
  temporaryPassword: 'Tmp-6620-Fern',
}));
route('PATCH', /^\/tenant-admin\/staff\/([^/]+)$/, () => ({ ok: true }));
route('POST', /^\/tenant-admin\/staff\/([^/]+)\/reset-password$/, () => ({
  temporaryPassword: 'Tmp-2284-Teak',
}));

route('GET', /^\/tenant-admin\/curriculum$/, (): CurriculumSelectionDTO => ({
  academicYear: { id: ACADEMIC_YEAR.id, label: ACADEMIC_YEAR.label, slug: ACADEMIC_YEAR.slug },
  grades: [
    { board: 'CBSE', grade: 'TEN' },
    { board: 'CBSE', grade: 'TWELVE' },
  ],
  // A school runs most of the tree but not all of it — the point of the screen.
  chapterIds: ALL_CHAPTERS.filter(
    (c) => subjectById.get(c.subjectId)?.board === 'CBSE' && pick(`${c.id}sel`, 0, 9) > 1,
  ).map((c) => c.id),
}));
route('PUT', /^\/tenant-admin\/curriculum$/, ({ body }) => ({ ok: true, ...body }));

route('GET', /^\/tenant-admin\/settings$/, () => ({
  id: 'tenant_dps',
  name: SCHOOL_NAME,
  slug: SCHOOL_SLUG,
  signupPolicy: 'ROSTER_ACTIVATION' as const,
  teachersMayCreateStudents: true,
  teachersMayResetStudents: false,
  studentsMayEditOwnName: true,
}));
route('PATCH', /^\/tenant-admin\/settings$/, ({ body }) => ({
  id: 'tenant_dps',
  name: SCHOOL_NAME,
  slug: SCHOOL_SLUG,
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

route('GET', /^\/tenant-admin\/audit$/, () => ({
  entries: AUDIT_ACTIONS.flatMap((action, i) =>
    [0, 1].map((n) => ({
      id: `audit_${i}_${n}`,
      action,
      createdAt: ago(i * 2 + n),
      metadata: { count: pick(`${action}${n}`, 1, 28) },
      actorUser: { id: STAFF[0].userId, name: STAFF[0].name },
      targetUser: n === 0 ? { id: STUDENTS[i].id, name: STUDENTS[i].name } : null,
    })),
  ),
  nextCursor: null,
}));
