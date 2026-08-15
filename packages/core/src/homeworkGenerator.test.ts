import type { BinColor } from '@cwy/db';
import {
  buildHomeworkItems,
  type PracticeCandidate,
  type StudentResultInput,
} from './homeworkGenerator';

function candidates(subtopicId: string, n: number): PracticeCandidate[] {
  return Array.from({ length: n }, (_, i) => ({ questionId: `${subtopicId}-c${i}`, allocatedSeconds: 60 }));
}

function result(bin: BinColor, subtopicId = 's1', questionId = 'q1'): StudentResultInput {
  return { questionId, subtopicId, finalBin: bin, allocatedSeconds: 60, videoRef: 'vid', scaffoldSetRef: 'scaf' };
}

describe('buildHomeworkItems — rules per bin', () => {
  test('GREEN/PURPLE add no mandatory items (optional speed drill only)', () => {
    const cands = new Map([['s1', candidates('s1', 5)]]);
    const out = buildHomeworkItems([result('GREEN')], cands, 1800);
    expect(out.items.every((i) => i.type === 'SPEED_DRILL')).toBe(true);
    expect(out.items.length).toBeLessThanOrEqual(1);
  });

  test('BLUE adds 5 practice questions from the same subtopic', () => {
    const cands = new Map([['s1', candidates('s1', 10)]]);
    const out = buildHomeworkItems([result('BLUE')], cands, 1800);
    expect(out.items.filter((i) => i.type === 'PRACTICE')).toHaveLength(5);
  });

  test('ORANGE adds 1 video + 3 practice and flags pending reteach', () => {
    const cands = new Map([['s1', candidates('s1', 10)]]);
    const out = buildHomeworkItems([result('ORANGE')], cands, 1800);
    expect(out.items.filter((i) => i.type === 'VIDEO')).toHaveLength(1);
    expect(out.items.filter((i) => i.type === 'PRACTICE')).toHaveLength(3);
    expect(out.flags).toContain('orange_pending_reteach');
  });

  test('PINK adds scaffold + peer pair and flags teacher action', () => {
    const cands = new Map([['s1', candidates('s1', 10)]]);
    const out = buildHomeworkItems([result('PINK')], cands, 1800);
    expect(out.items.some((i) => i.type === 'SCAFFOLD')).toBe(true);
    expect(out.items.some((i) => i.type === 'PEER_PAIR')).toBe(true);
    expect(out.flags).toContain('pink_needs_teacher');
  });
});

describe('buildHomeworkItems — time cap', () => {
  test('never exceeds the time cap', () => {
    const cands = new Map([['s1', candidates('s1', 50)]]);
    const out = buildHomeworkItems([result('BLUE'), result('BLUE', 's1', 'q2')], cands, 180); // 3 min
    expect(out.estTotalSeconds).toBeLessThanOrEqual(180);
  });

  test('mandatory (struggling) items are prioritised over speed drills', () => {
    const cands = new Map([
      ['s1', candidates('s1', 10)],
      ['s2', candidates('s2', 10)],
    ]);
    // PINK on s1 plus GREEN on s2; tiny cap should fill with PINK work first.
    const out = buildHomeworkItems(
      [result('PINK', 's1', 'q1'), result('GREEN', 's2', 'q2')],
      cands,
      600,
    );
    expect(out.items[0].type).toBe('SCAFFOLD');
    expect(out.items.some((i) => i.type === 'SPEED_DRILL')).toBe(false);
  });
});

describe('buildHomeworkItems — practice excludes the answered question', () => {
  test('does not re-assign the question the student already attempted', () => {
    const cands = new Map([['s1', [{ questionId: 'q1', allocatedSeconds: 60 }, ...candidates('s1', 5)]]]);
    const out = buildHomeworkItems([result('BLUE', 's1', 'q1')], cands, 1800);
    expect(out.items.find((i) => i.questionId === 'q1')).toBeUndefined();
  });
});
