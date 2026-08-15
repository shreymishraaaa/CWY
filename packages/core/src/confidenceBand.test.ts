import type { BinColor } from '@cwy/db';
import { computeBand, MIN_PAPERS_FOR_BAND } from './confidenceBand';

function r(studentPaperId: string, finalBin: BinColor) {
  return { studentPaperId, finalBin };
}

describe('computeBand — min papers gate', () => {
  test('fewer than 3 distinct papers → band null', () => {
    const out = computeBand([r('p1', 'GREEN'), r('p1', 'GREEN'), r('p2', 'GREEN')]);
    expect(out.papersCount).toBe(2);
    expect(out.band).toBeNull();
  });

  test('empty input → null', () => {
    expect(computeBand([]).band).toBeNull();
  });

  test('exactly 3 papers unlocks computation', () => {
    const out = computeBand([r('p1', 'GREEN'), r('p2', 'GREEN'), r('p3', 'GREEN')]);
    expect(out.papersCount).toBe(MIN_PAPERS_FOR_BAND);
    expect(out.band).toBe('GREEN');
  });
});

describe('computeBand — dominant bin → band mapping', () => {
  const base = [r('p1', 'GREEN'), r('p2', 'GREEN'), r('p3', 'GREEN')];

  test('GREEN dominant → green band', () => {
    expect(computeBand([...base, r('p4', 'GREEN')]).band).toBe('GREEN');
  });

  test('PURPLE dominant → green band', () => {
    const out = computeBand([r('p1', 'PURPLE'), r('p2', 'PURPLE'), r('p3', 'PURPLE')]);
    expect(out.band).toBe('GREEN');
    expect(out.dominantBin).toBe('PURPLE');
  });

  test('BLUE dominant → blue band', () => {
    const out = computeBand([r('p1', 'BLUE'), r('p2', 'BLUE'), r('p3', 'GREEN')]);
    expect(out.band).toBe('BLUE');
  });

  test('ORANGE dominant → orange_pink band', () => {
    const out = computeBand([r('p1', 'ORANGE'), r('p2', 'ORANGE'), r('p3', 'GREEN')]);
    expect(out.band).toBe('ORANGE_PINK');
  });

  test('PINK dominant → orange_pink band', () => {
    const out = computeBand([r('p1', 'PINK'), r('p2', 'PINK'), r('p3', 'BLUE')]);
    expect(out.band).toBe('ORANGE_PINK');
  });
});

describe('computeBand — tie-break is deterministic by bin priority', () => {
  test('GREEN beats PINK on a tie (GREEN higher priority)', () => {
    const out = computeBand([
      r('p1', 'GREEN'),
      r('p2', 'PINK'),
      r('p3', 'GREEN'),
      r('p3', 'PINK'),
    ]);
    // 2 GREEN vs 2 PINK → GREEN wins the tie.
    expect(out.dominantBin).toBe('GREEN');
    expect(out.band).toBe('GREEN');
  });
});
