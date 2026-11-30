/**
 * The student's question bank, without a database: where a question is filed,
 * the tree built from it, what the student is told of its source, the order a
 * sub-topic lists in, and the practice paper a selection is sat on.
 */
import { describe, expect, it } from 'vitest';
import {
  QUESTION_BANK_PAPER_PREFIX,
  bankListOrder,
  bankPracticePaperId,
  bankSourceOf,
  buildBankTree,
  placeBankQuestions,
  type BankNodeRow,
  type BankQuestionRow,
} from './questionBank';
import { PRACTICE_TOPIC_PAPER_PREFIX } from './commonErrors';

const subject = { id: 'sub_maths', name: 'Mathematics', order: 0 };
const algebra = { id: 'unit_alg', name: 'Algebra', order: 1, subject };
const geometry = { id: 'unit_geo', name: 'Geometry', order: 0, subject };

function node(id: string, name: string, order: number, topic: BankNodeRow['topic']): BankNodeRow {
  return { id, name, order, conceptKey: `concept.${id}`, topic };
}
const quadratics = { id: 'topic_quad', name: 'Quadratic equations', order: 0, unit: algebra };
const triangles = { id: 'topic_tri', name: 'Triangles', order: 0, unit: geometry };
const factorise = node('st_factor', 'Factorisation', 1, quadratics);
const formula = node('st_formula', 'Quadratic formula', 0, quadratics);
const similarity = node('st_similar', 'Similarity', 0, triangles);
const uploaded = node('st_upload', 'Mock test 1', 0, {
  id: 'topic_upload',
  name: 'Uploaded papers',
  order: 99,
  unit: algebra,
});

function question(over: Partial<BankQuestionRow> & { id: string }): BankQuestionRow {
  return {
    conceptKey: 'concept.st_factor',
    subtopicId: 'st_factor_2025',
    ownerTenantId: null,
    boardYears: [],
    frequencyCount: 0,
    ...over,
  };
}

const offered = new Map([factorise, formula, similarity].map((n) => [n.conceptKey, n.id]));

describe('where a bank question is listed', () => {
  it('files CWY questions by concept, whichever year they were written against', () => {
    expect(placeBankQuestions([question({ id: 'q1' })], offered)).toEqual([
      { questionId: 'q1', nodeId: 'st_factor', fromTeacher: false },
    ]);
  });

  it("files a teacher's question by concept, else under the sub-topic it was published into", () => {
    const placed = placeBankQuestions(
      [
        question({ id: 't1', ownerTenantId: 'school' }),
        question({
          id: 't2',
          ownerTenantId: 'school',
          conceptKey: 'school.upload',
          subtopicId: 'st_upload',
        }),
      ],
      offered,
    );
    expect(placed).toEqual([
      { questionId: 't1', nodeId: 'st_factor', fromTeacher: true },
      { questionId: 't2', nodeId: 'st_upload', fromTeacher: true },
    ]);
  });

  it('drops a CWY question whose concept the school does not offer', () => {
    expect(
      placeBankQuestions([question({ id: 'q1', conceptKey: 'not.offered' })], offered),
    ).toEqual([]);
  });
});

describe('the tree the student browses', () => {
  const nodes = new Map([factorise, formula, similarity, uploaded].map((n) => [n.id, n]));

  it('holds only branches with a question, in curriculum order, with counts', () => {
    const tree = buildBankTree(nodes, [
      { questionId: 'q1', nodeId: 'st_factor', fromTeacher: false },
      { questionId: 'q2', nodeId: 'st_factor', fromTeacher: true },
      { questionId: 'q3', nodeId: 'st_formula', fromTeacher: false },
      { questionId: 'q4', nodeId: 'st_similar', fromTeacher: false },
    ]);
    expect(tree.subjects).toHaveLength(1);
    const [maths] = tree.subjects;
    expect(maths!.questionCount).toBe(4);
    // Geometry (order 0) before Algebra (order 1).
    expect(maths!.units.map((u) => u.name)).toEqual(['Geometry', 'Algebra']);
    const quad = maths!.units[1]!.topics[0]!;
    expect(quad.questionCount).toBe(3);
    expect(quad.subtopics).toEqual([
      { subtopicId: 'st_formula', name: 'Quadratic formula', questionCount: 1, fromTeachers: 0 },
      { subtopicId: 'st_factor', name: 'Factorisation', questionCount: 2, fromTeachers: 1 },
    ]);
  });

  it('is empty when there is nothing to practise', () => {
    expect(buildBankTree(nodes, [])).toEqual({ subjects: [] });
  });
});

describe('what the student is told of a source', () => {
  it("names the teacher's paper for a school's question", () => {
    expect(bankSourceOf({ ownerTenantId: 'school', boardYears: [] }, 'Unit test 2')).toEqual({
      kind: 'TEACHER',
      paperTitle: 'Unit test 2',
    });
  });

  it('gives past board papers their years, newest first, and the rest are CWY’s', () => {
    expect(bankSourceOf({ ownerTenantId: null, boardYears: [2019, 2024] }, undefined)).toEqual({
      kind: 'PAST_PAPER',
      years: [2024, 2019],
    });
    expect(bankSourceOf({ ownerTenantId: null, boardYears: [] }, undefined)).toEqual({
      kind: 'CWY',
    });
  });

  it('lists the class’s own questions first, then past papers, then CWY, most asked first', () => {
    const rows = [
      { id: 'cwy', source: { kind: 'CWY' as const }, frequencyCount: 9 },
      { id: 'pyq-rare', source: { kind: 'PAST_PAPER' as const, years: [2020] }, frequencyCount: 1 },
      {
        id: 'pyq-often',
        source: { kind: 'PAST_PAPER' as const, years: [2024] },
        frequencyCount: 4,
      },
      { id: 'mine', source: { kind: 'TEACHER' as const, paperTitle: 'UT' }, frequencyCount: 0 },
    ];
    expect([...rows].sort(bankListOrder).map((r) => r.id)).toEqual([
      'mine',
      'pyq-often',
      'pyq-rare',
      'cwy',
    ]);
  });
});

describe('the practice paper a selection is sat on', () => {
  it('is the same for the same questions in any order, and differs for another set', () => {
    const a = bankPracticePaperId('Tenant1', ['q2', 'q1']);
    expect(a).toBe(bankPracticePaperId('Tenant1', ['q1', 'q2']));
    expect(a).not.toBe(bankPracticePaperId('Tenant1', ['q1']));
    expect(a).not.toBe(bankPracticePaperId('tenant2', ['q1', 'q2']));
  });

  it('is named apart from Practice by topic, whose prefix the common errors read', () => {
    const id = bankPracticePaperId('t', ['q1']);
    expect(id.startsWith(QUESTION_BANK_PAPER_PREFIX)).toBe(true);
    expect(id.startsWith(PRACTICE_TOPIC_PAPER_PREFIX)).toBe(false);
    expect(id).toBe(id.toLowerCase());
  });
});
