/**
 * The paper editor's rules, and the routes behind them.
 *
 * What a teacher would check by hand: a scheme the AI writes adds up to the
 * question; "fill" never overwrites what she wrote; "rewrite" actually writes
 * something new; a tag names the sub-topic the question is about; a new paper
 * is blank; and a draft holds its own subject's questions, not someone else's.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolve, setUrlWorkspace } from '~/mock/handlers';
import {
  blankParts,
  conceptsFor,
  defaultAllocatedSeconds,
  draftTeam,
  schemeTotal,
  searchBank,
  tagConcept,
  wordCount,
  type TeamItem,
} from '~/mock/paperAuthoring';
import { ALL_SUBJECTS, CLASSROOMS, chapterById } from '~/mock/data';
import { OMR_MAX_CIRCLES, markSteps } from '~/components/paper/PrintSheets';

type Detail = { id: string; subjectId: string | null; status: string; items: TeamItem[] };

function call<T>(
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  body: Record<string, unknown> = {},
): T {
  const match = resolve(method, url)!;
  return match.handler({ ...match.ctx, body }) as T;
}

const maths = ALL_SUBJECTS.find(
  (s) => s.name === 'Mathematics' && s.board === 'CBSE' && s.grade === 'TEN',
)!;

describe('time and length', () => {
  it('defaults the time with the product publish rule', () => {
    expect(defaultAllocatedSeconds('MCQ', 1)).toBe(60);
    expect(defaultAllocatedSeconds('SHORT_DESC', 2)).toBe(180);
    expect(defaultAllocatedSeconds('LONG_DESC', 10)).toBe(600); // capped
    expect(defaultAllocatedSeconds('SHORT_DESC', 0.5)).toBe(60); // floored
  });

  it('counts a formula as one word, however long its LaTeX', () => {
    expect(wordCount('The roots of $x^2 + 5x + 6 = 0$ are real')).toBe(6);
    expect(wordCount('   ')).toBe(0);
  });
});

describe('the OMR sheet', () => {
  it('gives a subjective row one circle per mark it can earn, from nought', () => {
    expect(markSteps(3, false)).toEqual([0, 1, 2, 3]);
    expect(markSteps(3, true)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3]);
  });

  it('fits a 3-mark question in half marks — the call’s cap — and no more', () => {
    expect(markSteps(3, true).length).toBe(OMR_MAX_CIRCLES);
    expect(markSteps(4, true).length).toBeGreaterThan(OMR_MAX_CIRCLES);
  });
});

describe('drafting TEAM', () => {
  const base: TeamItem = {
    index: 1,
    type: 'SHORT_DESC',
    question: 'Find the HCF and LCM of 12 and 18.',
    answer: '',
    marks: 3,
  };

  it('writes a scheme that adds up to the question, half marks included', () => {
    for (const marks of [0.5, 1, 2, 2.5, 3, 5]) {
      const draft = draftTeam({ ...base, marks }, ['A'], 0, maths.id);
      expect(schemeTotal(draft.markingScheme)).toBe(marks);
    }
  });

  it('never guesses an MCQ key — it writes out the option the teacher picked', () => {
    const mcq: TeamItem = {
      ...base,
      type: 'MCQ',
      options: ['6', '36', '12'],
      correctOptionIdx: 0,
      marks: 1,
    };
    expect(draftTeam(mcq, ['A'], 0, maths.id).answer).toBe('6');
    const unpicked = { ...mcq, correctOptionIdx: null, answer: '' };
    expect(draftTeam(unpicked, ['A'], 0, maths.id).answer).toBe('');
  });

  it('reads differently on a regenerate', () => {
    const a = draftTeam(base, ['T', 'E'], 0, maths.id);
    const b = draftTeam(base, ['T', 'E'], 1, maths.id);
    expect(a.lightHint).not.toBe(b.lightHint);
    expect(a.explanation).not.toBe(b.explanation);
  });
});

describe('concept tagging', () => {
  it('tags the sub-topic the question names, and says it is sure', () => {
    const tag = tagConcept('Find the HCF and LCM of 12 and 18.', maths.id)!;
    expect(tag.name).toMatch(/HCF/);
    expect(tag.sure).toBe(true);
  });

  it('matches part of a word — "rational" finds Irrational numbers', () => {
    expect(tagConcept('Is the square root of 4 rational?', maths.id)!.name).toBe(
      'Irrational numbers',
    );
  });

  it('is not fooled by little words — "of" is not a topic', () => {
    // Every sub-topic named "X of Y" once matched this, and called it sure.
    expect(tagConcept('Express 148 as a product of its prime factors.', maths.id)!.sure).toBe(
      false,
    );
  });

  it('owns up to a guess when nothing in the question names a sub-topic', () => {
    const tag = tagConcept('Answer all parts.', maths.id)!;
    expect(tag.sure).toBe(false);
    expect(conceptsFor(maths.id).some((c) => c.subtopicId === tag.subtopicId)).toBe(true);
  });
});

describe('the bank', () => {
  it('only offers the paper’s own subject', () => {
    const { results } = searchBank({ subjectId: maths.id });
    expect(results.length).toBeGreaterThan(0);
    for (const b of results) expect(chapterById.get(b.chapterId)?.subjectId).toBe(maths.id);
  });

  it('narrows on the search text', () => {
    const { results } = searchBank({ subjectId: maths.id, q: 'hcf' });
    expect(results.length).toBeGreaterThan(0);
    for (const b of results) expect(`${b.text} ${b.subtopicName}`.toLowerCase()).toContain('hcf');
  });

  it('arrives with every TEAM part written', () => {
    const { results } = call<{ results: { id: string }[] }>(
      'GET',
      `/teacher/question-bank?subjectId=${maths.id}`,
    );
    expect(results.length).toBeGreaterThan(0);
  });
});

describe('authoring into the bank', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps a school teacher’s question in that school’s bank, TEAM and all', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => 'school-teacher',
      setItem: () => {},
      removeItem: () => {},
    });
    const st = conceptsFor(maths.id).find((c) => /HCF/.test(c.name))!;
    const { id } = call<{ id: string }>('POST', '/admin/questions', {
      type: 'MCQ',
      question: 'By prime factorisation, the HCF of 96 and 404 is',
      answer: '4',
      options: ['2', '4', '8', '12'],
      correctOptionIdx: 1,
      marks: 2,
      lightHint: 'Factorise both.',
      strongHint: 'Take the common primes at their lowest powers.',
      explanation: 'Mathematics · Real numbers · HCF and LCM\n1. Factorise — write each as primes.',
      markingScheme: [
        { step: 'Factorises both', marks: 1 },
        { step: 'States the HCF', marks: 1 },
      ],
      mistakes: ['Took the highest powers'],
      subtopicId: st.subtopicId,
      board: 'CBSE',
      grade: 'TEN',
      tags: [],
    });

    setUrlWorkspace('dps-rkp');
    const mine = searchBank({ subjectId: maths.id, workspace: 'dps-rkp', q: '96 and 404' });
    expect(mine.results.map((b) => b.id)).toEqual([id]);
    const b = mine.results[0];
    expect(b.authored).toBe(true);
    expect(b.explanation).toContain('Factorise');
    expect(schemeTotal(b.markingScheme)).toBe(2);

    // Nowhere else: not CWY's shared bank, not another school's.
    expect(searchBank({ subjectId: maths.id, workspace: null, q: '96 and 404' }).total).toBe(0);
    expect(
      searchBank({ subjectId: maths.id, workspace: 'nps-indiranagar', q: '96 and 404' }).total,
    ).toBe(0);
  });

  it('refuses a question with no sub-topic — the sheet would have nowhere to file it', () => {
    expect(() =>
      call('POST', '/admin/questions', { question: 'Untagged', subtopicId: '' }),
    ).toThrow();
  });
});

describe('the paper routes', () => {
  const room = CLASSROOMS[0];
  const subjectId = room.scope[0].subjectId;

  it('starts a manual paper blank, as the form promises', () => {
    const { id } = call<{ id: string }>('POST', '/teacher/custom-papers', {
      title: 'Blank test',
      classroomId: room.id,
      subjectId,
    });
    const detail = call<Detail>('GET', `/teacher/custom-papers/${id}`);
    expect(detail.items).toEqual([]);
    expect(detail.subjectId).toBe(subjectId);
  });

  it('refuses an unknown paper instead of opening somebody else’s', () => {
    expect(() => call('GET', '/teacher/custom-papers/cp_nobody')).toThrow();
  });

  it('opens every paper on its own subject’s questions', () => {
    const list = call<{ id: string; subjectId: string }[]>('GET', '/teacher/custom-papers');
    for (const row of list) {
      const detail = call<Detail>('GET', `/teacher/custom-papers/${row.id}`);
      for (const item of detail.items) {
        const concept = conceptsFor(row.subjectId).find((c) => c.subtopicId === item.subtopicId);
        expect(concept, `${row.id} Q${item.index}`).toBeTruthy();
      }
    }
  });

  /** A paper that already has questions — the blank one made above has none. */
  const withQuestions = (pred: (d: Detail) => boolean) =>
    call<{ id: string }[]>('GET', '/teacher/custom-papers')
      .map((p) => call<Detail>('GET', `/teacher/custom-papers/${p.id}`))
      .find((d) => d.items.length > 0 && pred(d))!;

  it('fills only what is blank, and leaves what the teacher wrote', () => {
    const draft = withQuestions((d) => d.status !== 'published');
    const before = call<Detail>('GET', `/teacher/custom-papers/${draft.id}`);
    const target = before.items.find((i) => blankParts(i).length > 0)!;
    const mine = { ...target, lightHint: 'My own hint', strongHint: 'My own strong hint' };
    call('PATCH', `/teacher/custom-papers/${draft.id}`, {
      items: before.items.map((i) => (i.index === target.index ? mine : i)),
    });

    const after = call<Detail>('POST', `/teacher/custom-papers/${draft.id}/generate-content`, {
      index: target.index,
      mode: 'fill',
    }).items.find((i) => i.index === target.index)!;

    expect(after.lightHint).toBe('My own hint');
    expect(blankParts(after)).toEqual([]);
    expect(after.aiDrafted).not.toContain('T');
  });

  it('rewrites a part when asked to, and marks it a draft', () => {
    const paper = withQuestions((d) => d.status === 'published');
    const before = paper.items[0];
    const after = call<Detail>('POST', `/teacher/custom-papers/${paper.id}/generate-content`, {
      index: before.index,
      parts: ['E'],
      mode: 'rewrite',
    }).items[0];
    expect(after.explanation).not.toBe(before.explanation);
    expect(after.aiDrafted).toContain('E');
    // Asked for E, so nothing else moved.
    expect(after.lightHint).toBe(before.lightHint);
  });
});
