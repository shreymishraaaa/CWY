import { describe, expect, it } from 'vitest';
import {
  MAX_SCAN_PAGES,
  passesWrittenAnswer,
  scanKeysOf,
  scanPageLabels,
  writtenPassMark,
} from './grading';

describe('the pages of a scanned answer', () => {
  it('are every page, in order, when the attempt has pages', () => {
    expect(scanKeysOf({ s3Key: 'a', scanKeys: ['a', 'b', 'c'] })).toEqual(['a', 'b', 'c']);
  });

  it('are the one key of an attempt from before pages', () => {
    expect(scanKeysOf({ s3Key: 'only', scanKeys: [] })).toEqual(['only']);
    expect(scanKeysOf({ s3Key: 'only' })).toEqual(['only']);
  });

  it('are none for a typed answer', () => {
    expect(scanKeysOf({ s3Key: null, scanKeys: [] })).toEqual([]);
  });

  it('stop at ten sides of a copy', () => {
    expect(MAX_SCAN_PAGES).toBe(10);
  });

  it('are named to the grader in order, and a one-page scan is not named at all', () => {
    expect(scanPageLabels(3)).toEqual(['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3']);
    expect(scanPageLabels(1)).toEqual([]);
    expect(scanPageLabels(0)).toEqual([]);
  });
});

describe('the pass mark of a written question', () => {
  it('is all of a 1-mark question, half of a 2-mark one and 70% from 3 marks up', () => {
    expect(writtenPassMark(1)).toBe(1);
    expect(writtenPassMark(2)).toBe(1);
    expect(writtenPassMark(3)).toBe(2.1);
    expect(writtenPassMark(4)).toBe(2.8);
    expect(writtenPassMark(5)).toBe(3.5);
    expect(writtenPassMark(10)).toBe(7);
    expect(writtenPassMark(12)).toBe(8.4);
  });

  it('is passed at it and failed below it', () => {
    expect([passesWrittenAnswer(1, 1), passesWrittenAnswer(0.5, 1)]).toEqual([true, false]);
    expect([passesWrittenAnswer(1, 2), passesWrittenAnswer(0.5, 2)]).toEqual([true, false]);
    expect([passesWrittenAnswer(3.5, 5), passesWrittenAnswer(3, 5)]).toEqual([true, false]);
    expect([passesWrittenAnswer(2.5, 3), passesWrittenAnswer(2, 3)]).toEqual([true, false]);
    expect(passesWrittenAnswer(Number.NaN, 5)).toBe(false);
  });
});
