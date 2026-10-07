import { describe, expect, it } from 'vitest';
import {
  THEORY_NOTE_FORMAT,
  THEORY_NOTE_TEMPLATE,
  describeTheoryNoteErrors,
  theoryNoteSchema,
} from './theory';

describe('theory note format', () => {
  it('accepts the template it hands authors', () => {
    expect(theoryNoteSchema.safeParse(THEORY_NOTE_TEMPLATE).success).toBe(true);
  });

  it('accepts the smallest useful note', () => {
    const minimal = {
      format: THEORY_NOTE_FORMAT,
      title: 'Zeroes of a polynomial',
      sections: [{ heading: 'Meaning', body: 'A zero makes $p(x) = 0$.' }],
    };
    expect(theoryNoteSchema.safeParse(minimal).success).toBe(true);
  });

  it('rejects a misspelt key instead of uploading an empty note', () => {
    const typo = {
      format: THEORY_NOTE_FORMAT,
      title: 'Zeroes',
      section: [{ heading: 'Meaning', body: 'x' }],
    };
    const result = theoryNoteSchema.safeParse(typo);
    expect(result.success).toBe(false);
    if (!result.success) {
      const lines = describeTheoryNoteErrors(result.error);
      expect(lines.some((line) => line.startsWith('sections'))).toBe(true);
      expect(lines.some((line) => line.includes('section'))).toBe(true);
    }
  });

  it('names the field in the author’s own terms', () => {
    const bad = {
      format: THEORY_NOTE_FORMAT,
      title: 'Zeroes',
      sections: [{ heading: 'Meaning', body: '' }],
    };
    const result = theoryNoteSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(describeTheoryNoteErrors(result.error)[0]).toMatch(/^sections\[0\]\.body: /);
    }
  });

  it('rejects a file written for another format', () => {
    expect(
      theoryNoteSchema.safeParse({ ...THEORY_NOTE_TEMPLATE, format: 'cwy.theory/2' }).success,
    ).toBe(false);
  });
});
