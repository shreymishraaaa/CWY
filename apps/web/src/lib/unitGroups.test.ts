import { describe, expect, it } from 'vitest';
import { groupByUnit } from './unitGroups';

const topic = (name: string, unitId: string, unitName: string, unitOrder: number) => ({
  name,
  unitId,
  unitName,
  unitOrder,
});

describe('groupByUnit', () => {
  it('puts units in syllabus order whatever order the topics arrive in', () => {
    const groups = groupByUnit([
      topic('Quadratic equations', 'alg', 'Algebra', 1),
      topic('Real numbers', 'num', 'Number systems', 0),
      topic('Polynomials', 'alg', 'Algebra', 1),
    ]);
    expect(groups.map((g) => g.unitName)).toEqual(['Number systems', 'Algebra']);
  });

  it("keeps each unit's topics in the order they were given", () => {
    const [algebra] = groupByUnit([
      topic('Quadratic equations', 'alg', 'Algebra', 1),
      topic('Polynomials', 'alg', 'Algebra', 1),
      topic('Linear equations', 'alg', 'Algebra', 1),
    ]);
    expect(algebra.topics.map((t) => t.name)).toEqual([
      'Quadratic equations',
      'Polynomials',
      'Linear equations',
    ]);
  });

  it('orders units of the same order by name, so an uploaded-papers unit has a fixed place', () => {
    const groups = groupByUnit([
      topic('Class test 1', 'up', 'Uploaded papers', 0),
      topic('Real numbers', 'num', 'Number systems', 0),
    ]);
    expect(groups.map((g) => g.unitName)).toEqual(['Number systems', 'Uploaded papers']);
  });

  it('keeps two units of the same name apart', () => {
    const groups = groupByUnit([
      topic('Class test 1', 'up-maths', 'Uploaded papers', 0),
      topic('Unit test', 'up-science', 'Uploaded papers', 0),
    ]);
    expect(groups).toHaveLength(2);
  });
});
