import { buildGroups, MAX_GROUP_SIZE } from './peerPairing';

describe('buildGroups — greedy 1:1', () => {
  test('equal pools pair one-to-one', () => {
    const { groups, unpairedNeedy } = buildGroups(['n1', 'n2'], ['h1', 'h2']);
    expect(groups).toHaveLength(2);
    expect(groups.every((g) => g.helpStudentIds.length === 1)).toBe(true);
    expect(unpairedNeedy).toHaveLength(0);
  });
});

describe('buildGroups — leftover needy folded into groups, capped at 4', () => {
  test('extra needy distributed round-robin', () => {
    // 1 helper, 3 needy → one group of 4 (1 teach + 3 help).
    const { groups, unpairedNeedy } = buildGroups(['n1', 'n2', 'n3'], ['h1']);
    expect(groups).toHaveLength(1);
    expect(groups[0].teachStudentId).toBe('h1');
    expect(groups[0].helpStudentIds).toHaveLength(3);
    expect(unpairedNeedy).toHaveLength(0);
  });

  test('never exceeds max group size of 4', () => {
    // 1 helper, 5 needy → group caps at 3 learners; 2 remain unpaired.
    const { groups, unpairedNeedy } = buildGroups(['n1', 'n2', 'n3', 'n4', 'n5'], ['h1']);
    expect(groups[0].helpStudentIds.length + 1).toBeLessThanOrEqual(MAX_GROUP_SIZE);
    expect(groups[0].helpStudentIds).toHaveLength(3);
    expect(unpairedNeedy).toHaveLength(2);
  });

  test('two helpers, four needy → two groups of 2 learners each', () => {
    const { groups, unpairedNeedy } = buildGroups(['n1', 'n2', 'n3', 'n4'], ['h1', 'h2']);
    expect(groups).toHaveLength(2);
    expect(groups[0].helpStudentIds).toHaveLength(2);
    expect(groups[1].helpStudentIds).toHaveLength(2);
    expect(unpairedNeedy).toHaveLength(0);
  });
});

describe('buildGroups — edge cases', () => {
  test('no helpers → no groups, all needy unpaired', () => {
    const { groups, unpairedNeedy } = buildGroups(['n1', 'n2'], []);
    expect(groups).toHaveLength(0);
    expect(unpairedNeedy).toEqual(['n1', 'n2']);
  });

  test('no needy → no groups', () => {
    const { groups, unpairedNeedy } = buildGroups([], ['h1', 'h2']);
    expect(groups).toHaveLength(0);
    expect(unpairedNeedy).toHaveLength(0);
  });

  test('more helpers than needy → leftover helpers simply unused', () => {
    const { groups } = buildGroups(['n1'], ['h1', 'h2', 'h3']);
    expect(groups).toHaveLength(1);
    expect(groups[0].helpStudentIds).toEqual(['n1']);
  });
});
