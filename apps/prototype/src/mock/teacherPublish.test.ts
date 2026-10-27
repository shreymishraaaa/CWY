/**
 * A paper a teacher sets reaches the class — and only the class.
 *
 * What was broken: publish flipped a status and registered nothing, the
 * student's list read only seeded papers, and switching persona reloads the
 * page, which wiped everything a teacher had made. Each step here is a request
 * a screen makes, and the reload is simulated by importing the routes afresh
 * over the same storage.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamItem } from '~/mock/paperAuthoring';
import { CLASSROOMS } from '~/mock/data';

type Handlers = typeof import('~/mock/handlers');
type Detail = { id: string; status: string; publishedPaperId: string | null; items: TeamItem[] };
type StudentQuestion = Record<string, unknown> & { id: string; text: string };

/** One browser's storage, shared across "page loads". */
let store: Map<string, string>;

function signInAs(personaId: string) {
  store.set('cwy_prototype_persona', personaId);
}

/** Import the routes as a fresh page load would. */
async function load(): Promise<Handlers> {
  vi.resetModules();
  return import('~/mock/handlers');
}

function caller(h: Handlers) {
  return <T>(method: 'GET' | 'POST' | 'PATCH', url: string, body: Record<string, unknown> = {}) => {
    const match = h.resolve(method, url)!;
    return match.handler({ ...match.ctx, body }) as T;
  };
}

const room = CLASSROOMS.find((c) => c.id === 'class_cbse_10_a')!;
const subjectNamed = (name: string) => room.scope.find((s) => s.subjectName === name)!.subjectId;
const maths = subjectNamed('Mathematics');
const science = subjectNamed('Science');

// Most cases below use an MCQ; written rows override its type and options.
const typed = (overrides: Partial<TeamItem>): TeamItem => ({
  index: 1,
  type: 'MCQ',
  question: '',
  answer: '',
  marks: 1,
  lightHint: '',
  strongHint: '',
  concept: '',
  options: ['First', 'Second', 'Third', 'Fourth'],
  correctOptionIdx: 0,
  ...overrides,
});

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Let the simulated PDF read finish — what the editor's poll sees 30s on. */
function afterTheRead() {
  const later = Date.now() + 31_000;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(later);
}

describe('what a teacher may set a paper for', () => {
  it('offers each teacher only the subjects they hold in the room', async () => {
    const call = caller(await load());
    type Room = { id: string; subjects: { id: string }[] };
    const offered = (persona: string) => {
      signInAs(persona);
      return call<Room[]>('GET', '/teacher/classrooms')
        .find((c) => c.id === room.id)!
        .subjects.map((s) => s.id);
    };
    expect(offered('school-teacher')).toEqual([maths]);
    expect(offered('school-subject-teacher')).toEqual([science]);
  });

  it('refuses a paper in a subject the teacher does not take there', async () => {
    const call = caller(await load());
    signInAs('school-teacher');
    expect(() =>
      call('POST', '/teacher/custom-papers', {
        title: 'Not mine',
        classroomId: room.id,
        subjectId: science,
      }),
    ).toThrow(/don’t teach Science/);
  });
});

describe('typed by hand and uploaded, edited, published, sat', () => {
  it('reaches the class with every edit, across a reload', async () => {
    // ── Priya types a Mathematics paper, question by question.
    let call = caller(await load());
    signInAs('school-teacher');
    const { id: typedId } = call<{ id: string }>('POST', '/teacher/custom-papers', {
      title: 'Quadratics — class test',
      classroomId: room.id,
      subjectId: maths,
    });
    expect(call<Detail>('GET', `/teacher/custom-papers/${typedId}`).items).toEqual([]);
    call('PATCH', `/teacher/custom-papers/${typedId}`, {
      items: [
        typed({
          index: 1,
          question: 'The roots of $x^2 - 5x + 6 = 0$ are',
          answer: '2 and 3',
          marks: 4,
          options: ['2 and 3', '1 and 6', '−2 and −3', '3 and 4'],
          correctOptionIdx: 0,
          allocatedSeconds: 240,
        }),
        typed({
          index: 2,
          type: 'MCQ',
          question: 'The discriminant of $x^2 + 1$ is',
          answer: '−4',
          marks: 1,
          options: ['0', '4', '−4', '1'],
          correctOptionIdx: 2,
          allocatedSeconds: 60,
        }),
      ],
    });
    const typedPaper = call<{ paperId: string }>(
      'POST',
      `/teacher/custom-papers/${typedId}/publish`,
    ).paperId;

    // ── Sunil uploads a Science paper and rewrites the first question.
    signInAs('school-subject-teacher');
    const { customPaperId: uploadId } = call<{ customPaperId: string }>(
      'POST',
      '/teacher/custom-upload',
      { title: 'Light — unit test', classroomId: room.id, subjectId: science, s3Key: 'x' },
    );
    // The reader takes its time: nothing to edit, and nothing to publish, yet.
    const reading = call<Detail>('GET', `/teacher/custom-papers/${uploadId}`);
    expect(reading.status).toBe('processing');
    expect(reading.items).toEqual([]);
    expect(() => call('POST', `/teacher/custom-papers/${uploadId}/publish`)).toThrow(/being read/);
    afterTheRead();
    const landed = call<Detail>('GET', `/teacher/custom-papers/${uploadId}`);
    expect(landed.status).toBe('review');
    const found = landed.items;
    expect(found.length).toBeGreaterThan(0);
    const edited = [
      {
        ...found[0],
        type: 'MCQ' as const,
        question: 'A spoon looks bent in a glass of water because light',
        answer: 'refracts as it passes from water to air',
        marks: 3,
        options: [
          'reflects off the glass',
          'refracts as it passes from water to air',
          'is absorbed by the water',
          'slows down only inside the spoon',
        ],
        correctOptionIdx: 1,
        allocatedSeconds: 180,
      },
      ...found.slice(1),
    ];
    call('PATCH', `/teacher/custom-papers/${uploadId}`, { items: edited });
    const uploadPaper = call<{ paperId: string }>(
      'POST',
      `/teacher/custom-papers/${uploadId}/publish`,
    ).paperId;

    // Publishing twice is the same paper; a published one is read-only.
    expect(
      call<{ paperId: string }>('POST', `/teacher/custom-papers/${uploadId}/publish`).paperId,
    ).toBe(uploadPaper);
    expect(() => call('PATCH', `/teacher/custom-papers/${uploadId}`, { items: edited })).toThrow(
      /published/,
    );

    // Each teacher's list holds their own subject's paper, not the other's.
    const mine = call<{ id: string }[]>('GET', '/teacher/custom-papers').map((p) => p.id);
    expect(mine).toContain(uploadId);
    expect(mine).not.toContain(typedId);

    // ── Switching persona reloads the page.
    call = caller(await load());
    signInAs('school-student');
    const list = call<{ id: string; title: string; attempt: unknown }[]>(
      'GET',
      '/papers?board=CBSE&grade=TEN&source=teacher',
    );
    const ids = list.map((p) => p.id);
    expect(ids).toContain(typedPaper);
    expect(ids).toContain(uploadPaper);
    expect(list.find((p) => p.id === typedPaper)?.attempt).toBeNull();

    // What the student receives is what the teacher saved — and no answer key.
    const sit = (paperId: string) =>
      call<{ paper: { totalMarks: number; totalSeconds: number }; questions: StudentQuestion[] }>(
        'GET',
        `/papers/${paperId}`,
      );
    const quadratics = sit(typedPaper);
    expect(quadratics.paper.totalMarks).toBe(5);
    // Two clocks only: the paper's is the sum of the questions' own.
    expect(quadratics.paper.totalSeconds).toBe(240 + 60);
    const [roots, mcq] = quadratics.questions;
    expect(roots).toMatchObject({
      type: 'MCQ',
      text: 'The roots of $x^2 - 5x + 6 = 0$ are',
      maxMarks: 4,
      allocatedSeconds: 240,
    });
    expect(mcq).toMatchObject({
      type: 'MCQ',
      options: ['0', '4', '−4', '1'],
      allocatedSeconds: 60,
    });
    for (const q of quadratics.questions) expect(q).not.toHaveProperty('answerUnlockSeconds');
    for (const q of quadratics.questions) {
      expect(q).not.toHaveProperty('correctAnswer');
      expect(q).not.toHaveProperty('correctOptionIdx');
    }
    expect(sit(uploadPaper).questions[0]).toMatchObject({
      type: 'MCQ',
      text: 'A spoon looks bent in a glass of water because light',
      maxMarks: 3,
      allocatedSeconds: 180,
    });

    // Sitting it: the MCQ is graded against the key the teacher picked, and
    // the bucket timer decides Green from Purple.
    const { id: spId } = call<{ id: string }>('POST', '/student-papers', { paperId: typedPaper });
    const attempt = (secondsTaken: number) =>
      call<{ finalBin: string }>('POST', `/student-papers/${spId}/attempts`, {
        questionId: mcq.id,
        attemptIndex: 1,
        answer: '2',
        answerMethod: 'OPTION',
        secondsTaken,
      }).finalBin;
    expect(attempt(30)).toBe('GREEN');
    expect(attempt(90)).toBe('PURPLE');
  });

  it('publishes a mixed paper with a written-answer question', async () => {
    const call = caller(await load());
    signInAs('school-teacher');
    const { id } = call<{ id: string }>('POST', '/teacher/custom-papers', {
      title: 'Has a written question',
      classroomId: room.id,
      subjectId: maths,
    });
    call('PATCH', `/teacher/custom-papers/${id}`, {
      items: [
        typed({ index: 1, question: 'HCF of 12 and 18 is', answer: '6' }),
        typed({
          index: 2,
          type: 'SHORT_DESC',
          question: 'State Euclid’s division lemma.',
          answer: 'a = bq + r.',
          options: null,
          correctOptionIdx: null,
        }),
      ],
    });
    const published = call<{ paperId: string }>('POST', `/teacher/custom-papers/${id}/publish`);
    expect(published.paperId).toBeTruthy();
  });

  it('lets a student sit a teacher’s paper once, and keeps it out of Beat your best', async () => {
    let call = caller(await load());
    signInAs('school-teacher');
    const { id } = call<{ id: string }>('POST', '/teacher/custom-papers', {
      title: 'Sat once',
      classroomId: room.id,
      subjectId: maths,
    });
    call('PATCH', `/teacher/custom-papers/${id}`, {
      items: [typed({ question: 'HCF of 12 and 18 is', answer: '6' })],
    });
    const { paperId } = call<{ paperId: string }>('POST', `/teacher/custom-papers/${id}/publish`);

    call = caller(await load());
    signInAs('school-student');
    const { id: spId } = call<{ id: string }>('POST', '/student-papers', { paperId });
    call('POST', `/student-papers/${spId}/submit`);
    expect(() => call('POST', '/student-papers', { paperId })).toThrow(/already submitted/);

    const offered = call<{ paperId: string }[]>('GET', '/challenge/papers').map((p) => p.paperId);
    expect(offered).not.toContain(paperId);
    expect(offered.every((p) => !p.includes('teacher') && !p.endsWith('_mini'))).toBe(true);
  });

  it('keeps a class’s paper from anyone outside it', async () => {
    let call = caller(await load());
    signInAs('school-teacher');
    const { id } = call<{ id: string }>('POST', '/teacher/custom-papers', {
      title: 'For 10-A only',
      classroomId: room.id,
      subjectId: maths,
    });
    call('PATCH', `/teacher/custom-papers/${id}`, {
      items: [typed({ question: 'State Euclid’s division lemma.', answer: 'a = bq + r.' })],
    });
    const { paperId } = call<{ paperId: string }>('POST', `/teacher/custom-papers/${id}/publish`);

    call = caller(await load());
    signInAs('platform-student');
    const ids = call<{ id: string }[]>('GET', '/papers?board=CBSE&grade=TEN&source=teacher').map(
      (p) => p.id,
    );
    expect(ids).not.toContain(paperId);
  });
});

/**
 * A student sits a paper exactly as a teacher uploaded it — no TEAM generated,
 * hints on only some questions — through every question, every bucket and
 * every lifeline, and the report says what they earned.
 */
describe('the student’s side of an uploaded paper', () => {
  type Support = {
    tier: 'HINTS' | 'CONTENT';
    content: Record<string, string | null | undefined>;
  } | null;
  type Graded = { finalized: boolean; finalBin?: string; earnedMarks?: number; support?: Support };

  it('goes through every question, every bucket and every lifeline', async () => {
    let call = caller(await load());
    signInAs('school-subject-teacher');
    const { customPaperId } = call<{ customPaperId: string }>('POST', '/teacher/custom-upload', {
      title: 'Uploaded as is',
      classroomId: room.id,
      subjectId: science,
      s3Key: 'x',
    });
    afterTheRead();
    const { paperId } = call<{ paperId: string }>(
      'POST',
      `/teacher/custom-papers/${customPaperId}/publish`,
    );

    call = caller(await load());
    signInAs('school-student');
    const { questionById } = await import('~/mock/data');
    const listed = () =>
      call<{ id: string; attempt: { studentPaperId: string; status: string } | null }[]>(
        'GET',
        '/papers?board=CBSE&grade=TEN&source=teacher',
      ).find((p) => p.id === paperId);
    expect(listed()?.attempt).toBeNull();

    const { id: spId } = call<{ id: string }>('POST', '/student-papers', { paperId });
    const { questions } = call<{ questions: StudentQuestion[] }>('GET', `/papers/${paperId}`);
    expect(questions.length).toBeGreaterThanOrEqual(7);

    const send = (
      q: StudentQuestion,
      attemptIndex: number,
      how: 'right' | 'wrong' | 'skip',
      slow = false,
    ) => {
      const key = questionById.get(q.id)!;
      const mcq = key.type === 'MCQ';
      const answer =
        how === 'skip'
          ? null
          : mcq
            ? String(how === 'right' ? key.correctOptionIdx : (key.correctOptionIdx! + 1) % 4)
            : how === 'right'
              ? 'Light bends at the boundary because its speed changes in the new medium.'
              : 'no idea';
      return call<Graded>('POST', `/student-papers/${spId}/attempts`, {
        questionId: q.id,
        attemptIndex,
        answer,
        answerMethod: how === 'skip' ? 'SKIPPED' : mcq ? 'OPTION' : 'TYPED',
        secondsTaken: slow ? key.allocatedSeconds + 30 : 10,
      });
    };

    // Lifelines climb with the ladder: a hint after the first miss, then the
    // strong hint, theory and a video after the second. Every question carries
    // theory and a video even though the PDF gave it neither.
    const climb = (q: StudentQuestion) => {
      const first = send(q, 1, 'wrong');
      expect(first.finalized).toBe(false);
      expect(first.support?.tier).toBe('HINTS');
      const second = send(q, 2, 'wrong');
      expect(second.finalized).toBe(false);
      expect(second.support?.tier).toBe('CONTENT');
      expect(second.support?.content.theoryRef).toBeTruthy();
      expect(second.support?.content.videoRef).toBeTruthy();
      // Blank is absent, never an empty box.
      for (const v of Object.values(second.support!.content)) expect(v).not.toBe('');
      return second;
    };

    type Theory = { theory: { title: string; explanation: string; keyPoints: string[] } | null };
    const theoryHint = (q: StudentQuestion) =>
      call<Theory>('GET', `/student-papers/${spId}/theory-hint/${q.id}`).theory;

    const [green, purple, blue, orange, pink, skipped, keptAsIs] = questions;
    // The note for THIS question opens with the theory rung, not before it.
    expect(theoryHint(orange)).toBeNull();
    expect(send(green, 1, 'right').finalBin).toBe('GREEN');
    expect(send(purple, 1, 'right', true).finalBin).toBe('PURPLE');
    send(blue, 1, 'wrong');
    expect(send(blue, 2, 'right').finalBin).toBe('BLUE');
    climb(orange);
    const note = theoryHint(orange);
    expect(note?.title).toBeTruthy();
    expect(note?.explanation).toBeTruthy();
    // It teaches the idea; it never hands over an option.
    const key = questionById.get(orange.id)!;
    for (const option of key.options ?? []) {
      expect(`${note!.explanation} ${note!.keyPoints.join(' ')}`).not.toContain(option);
    }
    expect(send(orange, 3, 'right').finalBin).toBe('ORANGE');
    climb(pink);
    // The lifeline endpoint, re-read on a reload, says the same as the response.
    const reread = call<{ support: Support }>('GET', `/student-papers/${spId}/support/${pink.id}`);
    expect(reread.support?.tier).toBe('CONTENT');
    expect(send(pink, 3, 'wrong').finalBin).toBe('PINK');
    // "Mark as unanswered" on attempt 1, and "Submit anyway" on attempt 2,
    // both close in Pink — never in Blue.
    expect(send(skipped, 1, 'skip').finalBin).toBe('PINK');
    send(keptAsIs, 1, 'wrong');
    expect(send(keptAsIs, 2, 'skip').finalBin).toBe('PINK');

    // Leaving and coming back: the session remembers what is closed.
    const resumed = call<{ results: { questionId: string; finalBin: string }[] }>(
      'GET',
      `/student-papers/${spId}`,
    );
    expect(resumed.results).toHaveLength(7);
    expect(listed()?.attempt?.status).toBe('in_progress');

    // Submitting closes the rest in Pink, and the report is what was earned.
    call('POST', `/student-papers/${spId}/submit`);
    expect(listed()?.attempt).toEqual({ studentPaperId: spId, status: 'submitted' });
    const sheet = call<{
      rows: { questionId: string; bin: string }[];
      binCounts: Record<string, number>;
    }>('GET', `/reports/${spId}/mastery-sheet`);
    expect(sheet.rows).toHaveLength(questions.length);
    expect(sheet.binCounts).toEqual({
      GREEN: 1,
      PURPLE: 1,
      BLUE: 1,
      ORANGE: 1,
      PINK: questions.length - 4,
    });
    const binOf = (q: StudentQuestion) => sheet.rows.find((r) => r.questionId === q.id)?.bin;
    expect([green, purple, blue, orange].map(binOf)).toEqual(['GREEN', 'PURPLE', 'BLUE', 'ORANGE']);
  });
});
