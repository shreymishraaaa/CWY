import { describe, expect, it, vi } from 'vitest';
import {
  COMMON_ERRORS_LIMITS,
  COMMON_ERRORS_MIN_STUDENTS,
  COMMON_ERRORS_MIN_WRONG_ATTEMPTS,
  buildPromptQuestions,
  isFreshlyChecked,
  meetsCommonErrorsThreshold,
  pairsDueForRefresh,
  pointsAtAnOption,
  refreshTopicCommonErrors,
  resolveCommonErrors,
  sampleOf,
  tallyWrongOptions,
  type CommonErrorsDeps,
  type CommonErrorsSourceQuestion,
  type WrongAttemptRow,
} from './commonErrors';
import { OpenRouterNotConfigured } from './ai/providers/openrouter';
import { TRUNCATION_MARKER } from './ai/textguard';

const NOW = new Date('2026-10-07T20:00:00.000Z');
const HOUR = 3_600_000;

/** `n` wrong attempts on one option, spread over `students` students. */
function rows(questionId: string, option: number, n: number, students: number): WrongAttemptRow[] {
  return Array.from({ length: n }, (_, i) => ({
    questionId,
    studentId: `s${i % students}`,
    submittedAnswer: String(option),
  }));
}

function mcq(
  id: string,
  over: Partial<CommonErrorsSourceQuestion> = {},
): CommonErrorsSourceQuestion {
  return {
    id,
    prompt: `Question ${id}`,
    options: ['a', 'b', 'c', 'd'],
    correctOptionIdx: 0,
    commonErrors: [],
    ...over,
  };
}

// ─────────────────────────────── Tally ───────────────────────────────

describe('tallyWrongOptions', () => {
  it('counts attempts and distinct students per question and option', () => {
    const t = tallyWrongOptions([
      ...rows('q1', 2, 5, 3),
      ...rows('q1', 1, 2, 2),
      ...rows('q2', 3, 1, 1),
    ]);
    const q1 = t.get('q1')!;
    expect(q1.attempts).toBe(7);
    expect(q1.students.size).toBe(3);
    expect(q1.options.get(2)!.attempts).toBe(5);
    expect(q1.options.get(2)!.students.size).toBe(3);
    expect(q1.options.get(1)!.attempts).toBe(2);
    expect(t.get('q2')!.attempts).toBe(1);
  });

  it('ignores answers that are not an option index', () => {
    const t = tallyWrongOptions([
      { questionId: 'q', studentId: 's', submittedAnswer: null },
      { questionId: 'q', studentId: 's', submittedAnswer: '' },
      { questionId: 'q', studentId: 's', submittedAnswer: '1.5' },
      { questionId: 'q', studentId: 's', submittedAnswer: '-1' },
      { questionId: 'q', studentId: 's', submittedAnswer: 'x = 5' },
    ]);
    expect(t.size).toBe(0);
  });
});

describe('threshold', () => {
  it('needs both enough wrong attempts and enough students', () => {
    const many = sampleOf(tallyWrongOptions(rows('q', 1, COMMON_ERRORS_MIN_WRONG_ATTEMPTS, 5)));
    expect(meetsCommonErrorsThreshold(many)).toBe(true);

    const fewAttempts = sampleOf(
      tallyWrongOptions(rows('q', 1, COMMON_ERRORS_MIN_WRONG_ATTEMPTS - 1, 5)),
    );
    expect(meetsCommonErrorsThreshold(fewAttempts)).toBe(false);

    // Plenty of attempts, but from too few students to call it "your school".
    const fewStudents = sampleOf(
      tallyWrongOptions(rows('q', 1, 40, COMMON_ERRORS_MIN_STUDENTS - 1)),
    );
    expect(fewStudents.students).toBe(COMMON_ERRORS_MIN_STUDENTS - 1);
    expect(meetsCommonErrorsThreshold(fewStudents)).toBe(false);
  });

  it('counts a student once across questions', () => {
    const s = sampleOf(tallyWrongOptions([...rows('q1', 1, 3, 3), ...rows('q2', 1, 3, 3)]));
    expect(s).toEqual({ attempts: 6, students: 3 });
  });
});

// ─────────────────────────── Scheduling rules ───────────────────────────

describe('isFreshlyChecked', () => {
  it('is false for a pair never looked at', () => {
    expect(isFreshlyChecked(null, NOW)).toBe(false);
    expect(isFreshlyChecked(undefined, NOW)).toBe(false);
  });

  it('is true inside the window and false once it has passed', () => {
    expect(isFreshlyChecked(new Date(NOW.getTime() - HOUR), NOW)).toBe(true);
    expect(isFreshlyChecked(new Date(NOW.getTime() - 21 * HOUR), NOW)).toBe(false);
    // Yesterday's run that started late must not make today's skip.
    expect(isFreshlyChecked(new Date(NOW.getTime() - 22.5 * HOUR), NOW)).toBe(false);
  });
});

describe('pairsDueForRefresh', () => {
  const at = (h: number) => new Date(NOW.getTime() - h * HOUR);

  it('picks pairs never looked at, and pairs with an attempt newer than the look', () => {
    const due = pairsDueForRefresh(
      [
        { tenantId: 't1', conceptKey: 'cbse.10.maths.a', latestAt: at(2) },
        { tenantId: 't1', conceptKey: 'cbse.10.maths.b', latestAt: at(30) },
        { tenantId: 't2', conceptKey: 'cbse.10.maths.a', latestAt: at(2) },
      ],
      [
        { tenantId: 't1', conceptKey: 'cbse.10.maths.a', checkedAt: at(20) },
        { tenantId: 't1', conceptKey: 'cbse.10.maths.b', checkedAt: at(20) },
      ],
    );
    expect(due).toEqual([
      { tenantId: 't1', conceptKey: 'cbse.10.maths.a' },
      // Same topic, other school: its own pair, judged on its own look.
      { tenantId: 't2', conceptKey: 'cbse.10.maths.a' },
    ]);
  });
});

// ─────────────────────────── Prompt building ───────────────────────────

describe('buildPromptQuestions', () => {
  it('orders by most missed, numbers refs, and never lists the correct option as wrong', () => {
    const tallies = tallyWrongOptions([
      ...rows('q1', 1, 2, 2),
      ...rows('q2', 2, 6, 4),
      // Recorded as wrong but now equals the key — the question was edited.
      ...rows('q2', 0, 3, 3),
    ]);
    const out = buildPromptQuestions(tallies, [mcq('q1'), mcq('q2')]);
    expect(out.map((q) => [q.ref, q.questionId])).toEqual([
      ['Q1', 'q2'],
      ['Q2', 'q1'],
    ]);
    expect(out[0].wrongChoices).toEqual([{ option: 2, attempts: 6, students: 4 }]);
  });

  it('clamps question, option and authored text, and caps authored errors', () => {
    const long = 'x'.repeat(5_000);
    const out = buildPromptQuestions(tallyWrongOptions(rows('q', 1, 3, 3)), [
      mcq('q', {
        prompt: long,
        options: ['ok', long],
        commonErrors: [{ description: long }, 'two', 'three', 'four', { weight: 1 }],
      }),
    ]);
    expect(out[0].text).toBe('x'.repeat(COMMON_ERRORS_LIMITS.questionChars) + TRUNCATION_MARKER);
    expect(out[0].options[1]).toBe(
      'x'.repeat(COMMON_ERRORS_LIMITS.optionChars) + TRUNCATION_MARKER,
    );
    expect(out[0].authoredErrors).toHaveLength(COMMON_ERRORS_LIMITS.authoredErrors);
    expect(out[0].authoredErrors[0]).toBe(
      'x'.repeat(COMMON_ERRORS_LIMITS.authoredErrorChars) + TRUNCATION_MARKER,
    );
  });

  it('caps the number of questions sent', () => {
    const ids = Array.from({ length: 30 }, (_, i) => `q${i}`);
    const tallies = tallyWrongOptions(ids.flatMap((id) => rows(id, 1, 2, 2)));
    expect(
      buildPromptQuestions(
        tallies,
        ids.map((id) => mcq(id)),
      ),
    ).toHaveLength(COMMON_ERRORS_LIMITS.questions);
  });

  it('skips questions it cannot describe honestly', () => {
    const tallies = tallyWrongOptions([
      ...rows('noKey', 1, 2, 2),
      ...rows('objects', 1, 2, 2),
      ...rows('tooMany', 1, 2, 2),
      ...rows('noPrompt', 1, 2, 2),
      ...rows('outOfRange', 9, 2, 2),
    ]);
    const out = buildPromptQuestions(tallies, [
      mcq('noKey', { correctOptionIdx: null }),
      mcq('objects', { options: [{ text: 'a' }, { text: 'b' }] }),
      mcq('tooMany', { options: ['1', '2', '3', '4', '5', '6', '7'] }),
      mcq('noPrompt', { prompt: '  ' }),
      mcq('outOfRange'),
    ]);
    expect(out).toEqual([]);
  });
});

// ─────────────────────────── Resolving the answer ───────────────────────────

describe('pointsAtAnOption', () => {
  it.each([
    'Students pick option B',
    'The answer is choice (c)',
    'Seen on Q3',
    'option 4 is tempting',
  ])('flags %s', (text) => expect(pointsAtAnOption(text)).toBe(true));

  it.each([
    'Students add the roots instead of multiplying them',
    'Check every option against the discriminant first',
    'Remember that f(a) means substituting a for x',
  ])('does not flag %s', (text) => expect(pointsAtAnOption(text)).toBe(false));
});

describe('resolveCommonErrors', () => {
  const tallies = tallyWrongOptions([
    ...rows('q1', 1, 6, 4),
    ...rows('q1', 2, 2, 2),
    ...rows('q2', 3, 4, 3),
  ]);
  const prompt = buildPromptQuestions(tallies, [mcq('q1'), mcq('q2')]);
  const base = { misconception: 'They forget the sign.', howToAvoid: 'Check the sign.' };

  it('computes counts from the data, not from the model', () => {
    const out = resolveCommonErrors(
      [
        {
          title: 'Sign slips',
          ...base,
          // Option numbers are 1-based in the prompt. q1/option index 1 → "2".
          seenOn: [
            { question: 'Q1', option: 2 },
            { question: 'q2', option: 4 },
            { question: 'Q1', option: 2 }, // duplicate — counted once
          ],
        },
      ],
      prompt,
      tallies,
    );
    expect(out).toEqual([
      { title: 'Sign slips', ...base, attempts: 10, students: 4, questionIds: ['q1', 'q2'] },
    ]);
  });

  it('drops claims the data does not support, and errors left with none', () => {
    const out = resolveCommonErrors(
      [
        { title: 'Invented', ...base, seenOn: [{ question: 'Q9', option: 2 }] },
        // Option 1 on Q1 is the CORRECT option (index 0).
        { title: 'Correct one', ...base, seenOn: [{ question: 'Q1', option: 1 }] },
        { title: 'Nobody chose it', ...base, seenOn: [{ question: 'Q2', option: 2 }] },
        { title: 'No evidence', ...base, seenOn: [] },
      ],
      prompt,
      tallies,
    );
    expect(out).toEqual([]);
  });

  it('drops an error that names an option, and sorts by attempts', () => {
    const out = resolveCommonErrors(
      [
        { title: 'Small one', ...base, seenOn: [{ question: 'Q1', option: 3 }] },
        {
          title: 'Leaky',
          misconception: 'Most picked option B.',
          howToAvoid: 'x',
          seenOn: [{ question: 'Q1', option: 2 }],
        },
        { title: 'Big one', ...base, seenOn: [{ question: 'Q1', option: 2 }] },
      ],
      prompt,
      tallies,
    );
    expect(out.map((e) => e.title)).toEqual(['Big one', 'Small one']);
  });
});

// ─────────────────────────── The job's idempotency ───────────────────────────

function fakeDb(state: { checkedAt?: Date | null; status?: string; wrong?: WrongAttemptRow[] }) {
  const upsert = vi.fn(async () => ({}));
  const attemptFindMany = vi.fn(async () =>
    (state.wrong ?? []).map((r) => ({
      questionId: r.questionId,
      submittedAnswer: r.submittedAnswer,
      studentPaper: { studentId: r.studentId },
    })),
  );
  const db = {
    tenant: { findUnique: vi.fn(async () => ({ status: state.status ?? 'ACTIVE' })) },
    topicCommonErrors: {
      findUnique: vi.fn(async () =>
        state.checkedAt === undefined ? null : { checkedAt: state.checkedAt },
      ),
      upsert,
    },
    topic: {
      findFirst: vi.fn(async () => ({
        name: 'Quadratic equations',
        subject: { board: 'CBSE', grade: 'TEN' },
      })),
    },
    question: {
      findMany: vi.fn(async (args: { select: Record<string, unknown> }) =>
        'prompt' in args.select ? [mcq('q1'), mcq('q2')] : [{ id: 'q1' }, { id: 'q2' }],
      ),
    },
    attempt: { findMany: attemptFindMany },
  };
  return { db: db as unknown as CommonErrorsDeps['db'], upsert, attemptFindMany };
}

const PAIR = { tenantId: 't1', conceptKey: 'cbse.10.maths.algebra.quadratic-equations' };
const ENOUGH = [...rows('q1', 1, 8, 4), ...rows('q2', 2, 4, 3)];

describe('refreshTopicCommonErrors', () => {
  it('short-circuits on a pair already looked at in this window', async () => {
    const { db, upsert, attemptFindMany } = fakeDb({
      checkedAt: new Date(NOW.getTime() - 2 * HOUR),
      wrong: ENOUGH,
    });
    const summarise = vi.fn();
    const result = await refreshTopicCommonErrors(PAIR, { db, now: NOW, summarise });
    expect(result).toEqual({ status: 'fresh' });
    expect(attemptFindMany).not.toHaveBeenCalled();
    expect(summarise).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('does nothing for a tenant that is not active', async () => {
    const { db, upsert } = fakeDb({ status: 'SUSPENDED', wrong: ENOUGH });
    const summarise = vi.fn();
    const result = await refreshTopicCommonErrors(PAIR, { db, now: NOW, summarise });
    expect(result).toEqual({ status: 'skipped', reason: 'tenant_inactive' });
    expect(summarise).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('records the look but never calls the model below the threshold', async () => {
    const { db, upsert } = fakeDb({ wrong: rows('q1', 1, 3, 2) });
    const summarise = vi.fn();
    const result = await refreshTopicCommonErrors(PAIR, { db, now: NOW, summarise });
    expect(result.status).toBe('below_threshold');
    expect(summarise).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0]).toEqual([expect.objectContaining({ update: { checkedAt: NOW } })]);
  });

  it('reads attempts through the tenant and practice-by-topic papers only', async () => {
    const { db, attemptFindMany } = fakeDb({ wrong: rows('q1', 1, 3, 2) });
    await refreshTopicCommonErrors(PAIR, { db, now: NOW, summarise: vi.fn() });
    const where = (
      attemptFindMany.mock.calls[0] as unknown as [{ where: Record<string, unknown> }]
    )[0].where;
    expect(where).toMatchObject({
      isCorrect: false,
      answerMethod: 'OPTION',
      studentPaper: {
        tenantId: 't1',
        paper: { mode: 'PRACTICE', id: { startsWith: 'practice_' } },
      },
    });
  });

  it('writes the resolved summary once, keyed on (tenant, concept)', async () => {
    const { db, upsert } = fakeDb({ wrong: ENOUGH });
    const summarise = vi.fn(async () => ({
      status: 'ok' as const,
      model: 'test-model',
      sent: ['Q1', 'Q2'],
      errors: [
        {
          title: 'Adds instead of multiplies',
          misconception: 'They add the roots.',
          howToAvoid: 'Recall the product of roots.',
          seenOn: [{ question: 'Q1', option: 2 }],
        },
      ],
    }));
    const result = await refreshTopicCommonErrors(PAIR, { db, now: NOW, summarise });
    expect(result).toEqual({ status: 'refreshed', errors: 1, sampleSize: 12, studentCount: 4 });
    expect(summarise).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(1);
    const call = upsert.mock.calls[0] as unknown as [
      { where: unknown; update: { errors: unknown; refreshedAt: Date; model: string } },
    ];
    expect(call[0].where).toEqual({ tenantId_conceptKey: PAIR });
    expect(call[0].update.refreshedAt).toBe(NOW);
    expect(call[0].update.model).toBe('test-model');
    expect(call[0].update.errors).toEqual([
      expect.objectContaining({ title: 'Adds instead of multiplies', attempts: 8, students: 4 }),
    ]);
  });

  it('writes nothing when the model is unavailable, so tomorrow retries', async () => {
    const { db, upsert } = fakeDb({ wrong: ENOUGH });
    const summarise = vi.fn(async () => {
      throw new OpenRouterNotConfigured();
    });
    const result = await refreshTopicCommonErrors(PAIR, { db, now: NOW, summarise });
    expect(result).toEqual({ status: 'ai_unavailable' });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('keeps the old summary when the model refuses', async () => {
    const { db, upsert } = fakeDb({ wrong: ENOUGH });
    const summarise = vi.fn(async () => ({ status: 'refused' as const }));
    expect(await refreshTopicCommonErrors(PAIR, { db, now: NOW, summarise })).toEqual({
      status: 'refused',
    });
    expect(upsert).not.toHaveBeenCalled();
  });
});
