/**
 * Upload content → questions: what the material is read as, and what reaches
 * the paper. The teacher's four options, as agreed: from the content, the same
 * questions, similar ones, and only what she ticks.
 */
import { describe, expect, it } from 'vitest';
import { askFact, factsIn, questionsIn, readContent, varyQuestion } from '~/mock/contentIngest';
import { resolve } from '~/mock/handlers';
import { ALL_CHAPTERS, ALL_SUBJECTS, CLASSROOMS } from '~/mock/data';
import type { TeamItem } from '~/mock/paperAuthoring';

const maths = ALL_SUBJECTS.find(
  (s) => s.name === 'Mathematics' && s.board === 'CBSE' && s.grade === 'TEN',
)!;
const realNumbers = ALL_CHAPTERS.find(
  (c) => c.subjectId === maths.id && c.name === 'Real numbers',
)!;

const NOTES = `Real numbers — class notes
The HCF of two numbers is the largest number that divides both of them exactly.
Every composite number can be written as a product of primes in exactly one way.
1. Find the HCF of 12 and 18.
2. Express 140 as a product of its prime factors.
Is the square root of 2 rational?`;

describe('reading pasted material', () => {
  it('finds the questions it already asks — numbered, or ending in a question mark', () => {
    expect(questionsIn(NOTES)).toEqual([
      'Find the HCF of 12 and 18.',
      'Express 140 as a product of its prime factors.',
      'Is the square root of 2 rational?',
    ]);
  });

  it('takes the sentences that state something as the facts to ask about', () => {
    const facts = factsIn(NOTES);
    expect(facts.some((f) => f.startsWith('The HCF of two numbers is'))).toBe(true);
    for (const f of facts) expect(f.endsWith('?')).toBe(false);
  });

  it('asks a fact back, with the sentence as the answer', () => {
    const { question, answer } = askFact(
      'The HCF of two numbers is the largest number that divides both.',
    );
    expect(question).toBe('What is the HCF of two numbers?');
    expect(answer).toContain('largest number');
  });

  it('makes a similar question by moving every number, deterministically', () => {
    const v = varyQuestion('Find the HCF of 12 and 18.', 's');
    expect(v).not.toBe('Find the HCF of 12 and 18.');
    expect(v).toMatch(/^Find the HCF of \d+ and \d+\.$/);
    expect(varyQuestion('Find the HCF of 12 and 18.', 's')).toBe(v);
  });
});

describe('the three things to make', () => {
  const run = (mode: 'FROM_CONTENT' | 'SAME' | 'SIMILAR') =>
    readContent({ text: NOTES, subjectId: maths.id, chapterId: realNumbers.id, mode, count: 10 });

  it('SAME hands back the questions as written', () => {
    expect(run('SAME').candidates.map((c) => c.item.question)).toEqual(questionsIn(NOTES));
  });

  it('SIMILAR changes each one, and says what it came from', () => {
    const { candidates } = run('SIMILAR');
    expect(candidates).toHaveLength(3);
    for (const c of candidates) expect(c.item.question).not.toBe(c.source);
  });

  it('FROM_CONTENT writes new questions, answered by the material', () => {
    const { candidates } = run('FROM_CONTENT');
    expect(candidates.length).toBeGreaterThan(0);
    for (const c of candidates) expect(c.item.answer).toBe(c.source);
  });

  it('tags everything inside the topic the teacher named', () => {
    const names = new Set(realNumbers.subtopics.map((s) => s.name));
    for (const c of run('SAME').candidates) expect(names.has(c.item.concept ?? '')).toBe(true);
  });

  it('says so when it cannot read a file, rather than pretending it did', () => {
    const r = readContent({
      fileNames: ['chapter1.pdf'],
      subjectId: maths.id,
      chapterId: realNumbers.id,
      mode: 'SAME',
      count: 5,
    });
    expect(r.note).toMatch(/cannot read chapter1\.pdf/);
    expect(r.candidates.length).toBeGreaterThan(0);
  });
});

describe('only what is ticked reaches the paper', () => {
  it('creates a paper holding exactly the ticked questions, ready to review', () => {
    const { candidates } = readContent({
      text: NOTES,
      subjectId: maths.id,
      chapterId: realNumbers.id,
      mode: 'SAME',
      count: 10,
    });
    const ticked = [candidates[0], candidates[2]].map((c) => c.item);
    const room = CLASSROOMS[0];
    const create = resolve('POST', '/teacher/custom-papers')!;
    const { id } = create.handler({
      ...create.ctx,
      body: {
        title: 'From notes',
        classroomId: room.id,
        subjectId: room.scope[0].subjectId,
        items: ticked,
      },
    }) as { id: string };
    const get = resolve('GET', `/teacher/custom-papers/${id}`)!;
    const detail = get.handler(get.ctx) as { status: string; items: TeamItem[] };
    expect(detail.status).toBe('review');
    expect(detail.items.map((i) => i.question)).toEqual(ticked.map((i) => i.question));
    expect(detail.items.map((i) => i.index)).toEqual([1, 2]);
  });
});
