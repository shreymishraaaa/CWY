import { describe, expect, it } from 'vitest';
import { MAX_SCAN_PAGES, scanKeysOf, scanPageLabels } from './grading';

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
