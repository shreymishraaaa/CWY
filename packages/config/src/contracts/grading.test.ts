import { describe, expect, it } from 'vitest';
import { MAX_SCAN_PAGES, scanKeysOf } from './grading';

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

  it('stop at a few sides of a copy', () => {
    expect(MAX_SCAN_PAGES).toBe(5);
  });
});
