/**
 * The stage demo, start to finish: the Social Science teacher uploads a PDF,
 * the reader takes its time, the paper lands with every lifeline written, it is
 * published, and the student sits it on the real attempt ladder.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASSROOMS } from '~/mock/data';
import { DEMO_QUESTIONS } from '~/mock/demoPaper';
import { PDF_READ_MS, type TeamItem } from '~/mock/paperAuthoring';

type Handlers = typeof import('~/mock/handlers');
type Detail = { id: string; status: string; items: TeamItem[] };
type Support = { tier: string; content: Record<string, unknown> } | null;
type Graded = { finalized: boolean; finalBin?: string; support?: Support };

let store: Map<string, string>;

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

async function caller() {
  vi.resetModules();
  const h: Handlers = await import('~/mock/handlers');
  return <T>(method: 'GET' | 'POST' | 'PATCH', url: string, body: Record<string, unknown> = {}) => {
    const match = h.resolve(method, url)!;
    return match.handler({ ...match.ctx, body }) as T;
  };
}

const signInAs = (personaId: string) => store.set('cwy_prototype_persona', personaId);

function wait(ms: number) {
  const later = Date.now() + ms;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(later);
}

/** The check the product's theory note runs (`quotesAnOption`), restated. */
const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/[$\\{}()[\],.;:!?'"`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const quotes = (text: string, options: readonly string[]) => {
  const hay = ` ${fold(text)} `;
  return options.some((o) => {
    const needle = fold(o);
    return needle.length >= 8 ? hay.includes(needle) : hay.includes(` ${needle} `);
  });
};

const room = CLASSROOMS.find((c) => c.id === 'class_cbse_10_a')!;
const social = room.scope.find((s) => s.subjectName === 'Social Science')!.subjectId;

describe('the demo paper as written', () => {
  it('never names an option in anything a student reads before the last try', () => {
    for (const q of DEMO_QUESTIONS) {
      const seen = [
        q.hint,
        q.theoryNote.title,
        q.theoryNote.explanation,
        ...q.theoryNote.keyPoints,
        // The explanation's first line is the drawer's theory line; its steps
        // travel with the third-try support.
        ...q.explanation.split('\n'),
      ];
      for (const line of seen)
        expect(quotes(line, q.options), `${q.question}: ${line}`).toBe(false);
    }
  });

  it('is the paper as printed: its questions, options and answers', () => {
    expect(DEMO_QUESTIONS).toHaveLength(5);
    expect(DEMO_QUESTIONS.map((q) => q.options.length)).toEqual([4, 4, 4, 4, 3]);
    expect(DEMO_QUESTIONS.map((q) => q.options[q.correctOptionIdx])).toEqual([
      '1789',
      'Mahatma Gandhi',
      'Amritsar',
      'Dandi March',
      'Mahatma Gandhi',
    ]);
  });

  it('marks a real option correct and gives every question its lifelines', () => {
    for (const q of DEMO_QUESTIONS) {
      expect(q.options[q.correctOptionIdx]).toBeTruthy();
      expect(q.hint.trim()).not.toBe('');
      expect(q.explanation.split('\n').length).toBeGreaterThan(1);
      // One video, which plays inside the exam — not a search.
      expect(q.videoRef).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/);
    }
  });
});

describe('the stage demo', () => {
  it('reads for 30 seconds, lands filled, publishes, and is sat on the ladder', async () => {
    let call = await caller();
    signInAs('school-sst-teacher');
    const { customPaperId } = call<{ customPaperId: string }>('POST', '/teacher/custom-upload', {
      title: 'History — Nationalism',
      classroomId: room.id,
      subjectId: social,
      s3Key: 'x',
      fileName: 'history.pdf',
    });

    // Still reading just before the time is up.
    wait(PDF_READ_MS - 2_000);
    expect(call<Detail>('GET', `/teacher/custom-papers/${customPaperId}`).status).toBe(
      'processing',
    );

    // Landed — and survives a reload, as the next page load sees it.
    wait(3_000);
    call = await caller();
    const paper = call<Detail>('GET', `/teacher/custom-papers/${customPaperId}`);
    expect(paper.status).toBe('review');
    expect(paper.items.map((i) => i.question)).toEqual(DEMO_QUESTIONS.map((q) => q.question));
    for (const item of paper.items) {
      expect(item.lightHint).toBeTruthy();
      expect(item.strongHint).toBe('');
      expect(item.explanation).toBeTruthy();
      expect(item.videoRef).toBeTruthy();
      expect(item.subtopicId).toBeTruthy();
    }

    const { paperId } = call<{ paperId: string }>(
      'POST',
      `/teacher/custom-papers/${customPaperId}/publish`,
    );

    // ── The student finds it under Tests & papers → Assigned.
    call = await caller();
    signInAs('school-student');
    const assigned = call<{ id: string; title: string }[]>(
      'GET',
      '/papers?board=CBSE&grade=TEN&source=teacher',
    );
    expect(assigned.find((p) => p.id === paperId)?.title).toBe('History — Nationalism');

    // ── And in the bell, until it has been opened.
    type Notice = { id: string; title: string; link: string };
    const notices = () => call<Notice[]>('GET', '/me/notifications');
    const [notice] = notices();
    expect(notice).toMatchObject({
      title: 'New paper: History — Nationalism',
      link: '/tests/assigned',
    });
    call('POST', '/me/notifications/seen', { ids: [notice.id] });
    expect(notices()).toEqual([]);
    call = await caller();
    expect(notices()).toEqual([]);

    const { id: spId } = call<{ id: string }>('POST', '/student-papers', { paperId });
    const { questions } = call<{ questions: { id: string; text: string }[] }>(
      'GET',
      `/papers/${paperId}`,
    );
    expect(questions.map((q) => q.text)).toEqual(DEMO_QUESTIONS.map((q) => q.question));
    // This page load's copy of the bank — the one the publish registered into.
    const { questionById } = await import('~/mock/data');

    // Every question, the same ladder: one hint after the first miss, and the
    // same hint still there after the second — with the theory and the video.
    questions.forEach((question, i) => {
      const demo = DEMO_QUESTIONS[i];
      const key = questionById.get(question.id)!;
      const wrong = String((key.correctOptionIdx! + 1) % key.options!.length);
      const send = (attemptIndex: number, answer: string) =>
        call<Graded>('POST', `/student-papers/${spId}/attempts`, {
          questionId: question.id,
          attemptIndex,
          answer,
          answerMethod: 'OPTION',
          secondsTaken: 10,
        });

      expect(send(1, wrong).support?.content.tipsText).toBe(demo.hint);
      const second = send(2, wrong).support!;
      expect(second.tier).toBe('CONTENT');
      expect(second.content.tipsText).toBe(demo.hint);
      expect(second.content.strongHintText).toBeNull();
      expect(second.content.videoRef).toBe(demo.videoRef);
      expect(second.content.theoryRef).toBe(demo.explanation.split('\n')[0]);
      const theory = call<{ theory: { title: string } | null }>(
        'GET',
        `/student-papers/${spId}/theory-hint/${question.id}`,
      ).theory;
      expect(theory?.title).toBe(demo.theoryNote.title);
      // No search in front of the chosen video: the exam shows the question's own.
      const video = call<{ video: { url: string } | null }>(
        'GET',
        `/student-papers/${spId}/video-hint/${question.id}`,
      ).video;
      expect(video).toBeNull();

      expect(send(3, String(key.correctOptionIdx)).finalBin).toBe('ORANGE');
    });

    call('POST', `/student-papers/${spId}/submit`);
    const sheet = call<{ rows: { questionId: string; bin: string }[] }>(
      'GET',
      `/reports/${spId}/mastery-sheet`,
    );
    expect(sheet.rows.map((r) => r.bin)).toEqual(questions.map(() => 'ORANGE'));

    // ── Practice → Cards: every question just finished is a card, first.
    type Card = {
      id: string;
      questionId: string;
      currentBin: string;
      submittedAnswer: string;
      tipsText: string;
      videoRef: string;
    };
    const sid = 'user_school_student';
    const cards = () => call<Card[]>('GET', `/dashboard/${sid}/task-cards`);
    const mine = cards().slice(0, questions.length);
    expect(mine.map((c) => c.questionId)).toEqual(questions.map((q) => q.id));
    mine.forEach((card, i) => {
      const demo = DEMO_QUESTIONS[i];
      expect(card.currentBin).toBe('ORANGE');
      // The third try was right, so that is the answer on the card.
      expect(card.submittedAnswer).toBe(demo.options[demo.correctOptionIdx]);
      expect(card.tipsText).toBe(demo.hint);
      expect(card.videoRef).toBe(demo.videoRef);
    });
    const due = call<Card[]>('GET', `/dashboard/${sid}/task-cards?due=true`).map((c) => c.id);
    for (const card of mine) expect(due).toContain(card.id);

    // A card the student moves stays moved — across a page load too.
    call('PATCH', `/dashboard/task-cards/${mine[0].id}/move`, { targetBin: 'GREEN' });
    call = await caller();
    expect(cards().find((c) => c.id === mine[0].id)?.currentBin).toBe('GREEN');
    // And a reattempt is graded on the option the client sends.
    const second = questionById.get(mine[1].questionId)!;
    const retry = call<{ isCorrect: boolean; card: Card }>(
      'POST',
      `/dashboard/task-cards/${mine[1].id}/reattempt`,
      { selectedIdx: second.correctOptionIdx },
    );
    expect(retry.isCorrect).toBe(true);
    expect(retry.card.currentBin).toBe('GREEN');

    // ── The teacher's analytics, after the persona switch (a full page load),
    // read what this student actually did — and nobody else, who has not sat it.
    call = await caller();
    signInAs('school-sst-teacher');
    type Plan = {
      paperId: string;
      submitted: number;
      totalStudents: number;
      classAveragePercent: number;
      binCounts: Record<string, number>;
    };
    const [newest] = call<Plan[]>('GET', '/teacher/class-plans?board=CBSE&grade=TEN');
    expect(newest.paperId).toBe(paperId);
    expect(newest.submitted).toBe(1);
    expect(newest.binCounts).toMatchObject({ GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 5, PINK: 0 });
    // Orange on a 1-mark question rounds to 0 marks — the student's own report says the same.
    expect(newest.classAveragePercent).toBe(0);

    type Row = { studentPaperId: string; studentName: string; submitted: boolean; percent: number };
    const rows = call<Row[]>('GET', `/teacher/papers/${paperId}/student-plans`);
    const sat = rows.filter((r) => r.submitted);
    expect(sat).toHaveLength(1);
    expect(sat[0]).toMatchObject({ studentPaperId: spId, studentName: 'Ishaan Nair', percent: 0 });
    const plan = call<{ binCounts: Record<string, number> }>(
      'GET',
      `/teacher/student-papers/${spId}/action-plan`,
    );
    expect(plan.binCounts.ORANGE).toBe(5);
  });
});
