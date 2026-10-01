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
  return <T,>(method: 'GET' | 'POST' | 'PATCH', url: string, body: Record<string, unknown> = {}) => {
    const match = h.resolve(method, url)!;
    return match.handler({ ...match.ctx, body }) as T;
  };
}

const room = CLASSROOMS.find((c) => c.id === 'class_cbse_10_a')!;
const subjectNamed = (name: string) => room.scope.find((s) => s.subjectName === name)!.subjectId;
const maths = subjectNamed('Mathematics');
const science = subjectNamed('Science');

const typed = (overrides: Partial<TeamItem>): TeamItem => ({
  index: 1,
  type: 'SHORT_DESC',
  question: '',
  answer: '',
  marks: 1,
  lightHint: '',
  strongHint: '',
  concept: '',
  options: null,
  correctOptionIdx: null,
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
afterEach(() => vi.unstubAllGlobals());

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
          type: 'LONG_DESC',
          question: 'Prove that the roots of $x^2 - 5x + 6 = 0$ are 2 and 3.',
          answer: 'Factorise as (x − 2)(x − 3) = 0.',
          marks: 4,
          allocatedSeconds: 240,
          answerUnlockSeconds: 45,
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
          // An MCQ has no reading window, whatever arrives.
          answerUnlockSeconds: 30,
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
    const found = call<Detail>('GET', `/teacher/custom-papers/${uploadId}`).items;
    expect(found.length).toBeGreaterThan(0);
    const edited = [
      {
        ...found[0],
        type: 'MEDIUM_DESC' as const,
        question: 'Explain why a spoon looks bent in a glass of water.',
        answer: 'Light refracts as it passes from water to air.',
        marks: 3,
        options: null,
        correctOptionIdx: null,
        allocatedSeconds: 180,
        answerUnlockSeconds: 20,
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
    expect(() =>
      call('PATCH', `/teacher/custom-papers/${uploadId}`, { items: edited }),
    ).toThrow(/published/);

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
    expect(quadratics.paper.totalSeconds).toBe(240 + 45 + 60);
    const [long, mcq] = quadratics.questions;
    expect(long).toMatchObject({
      type: 'LONG_DESC',
      text: 'Prove that the roots of $x^2 - 5x + 6 = 0$ are 2 and 3.',
      maxMarks: 4,
      allocatedSeconds: 240,
      answerUnlockSeconds: 45,
    });
    expect(mcq).toMatchObject({ type: 'MCQ', options: ['0', '4', '−4', '1'], allocatedSeconds: 60 });
    expect(mcq.answerUnlockSeconds).toBeNull();
    for (const q of quadratics.questions) {
      expect(q).not.toHaveProperty('correctAnswer');
      expect(q).not.toHaveProperty('correctOptionIdx');
    }
    expect(sit(uploadPaper).questions[0]).toMatchObject({
      type: 'MEDIUM_DESC',
      text: 'Explain why a spoon looks bent in a glass of water.',
      maxMarks: 3,
      allocatedSeconds: 180,
      answerUnlockSeconds: 20,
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
