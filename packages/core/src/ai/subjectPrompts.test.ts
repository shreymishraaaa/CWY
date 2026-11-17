import { describe, expect, it } from 'vitest';
import { GENERIC_GUIDANCE, SUBJECT_PROMPTS, subjectGuidanceFor } from './subject-prompts';

/** A prompt long enough to crowd out the base rules is a prompt that gets ignored. */
const MAX_GUIDANCE_CHARS = 2_000;

describe('subject prompts', () => {
  it('registers each subject and class once', () => {
    const keys = SUBJECT_PROMPTS.map((p) => `${p.subject}/${p.grade}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(SUBJECT_PROMPTS.map((p) => [`${p.subject}/${p.grade}`, p.guidance]))(
    '%s is bullet lines, within the length limit',
    (_key, guidance) => {
      expect(guidance.length).toBeGreaterThan(0);
      expect(guidance.length).toBeLessThanOrEqual(MAX_GUIDANCE_CHARS);
      for (const line of guidance.split('\n')) expect(line.startsWith('- ')).toBe(true);
    },
  );

  it('keys slugs the way Subject.slug stores them, and classes the way gradeLabel prints them', () => {
    for (const p of SUBJECT_PROMPTS) {
      expect(p.subject).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(p.grade).toMatch(/^\d+$/);
    }
  });

  it('finds a file by slug and grade code', () => {
    const maths10 = SUBJECT_PROMPTS.find((p) => p.subject === 'mathematics' && p.grade === '10')!;
    expect(subjectGuidanceFor('mathematics', 'TEN')).toBe(maths10.guidance);
    expect(subjectGuidanceFor('mathematics', 'TWELVE')).not.toBe(maths10.guidance);
  });

  it('serves the generic guidance for a subject or class with no file, never an error', () => {
    expect(subjectGuidanceFor('home-science', 'TEN')).toBe(GENERIC_GUIDANCE);
    expect(subjectGuidanceFor('mathematics', 'G9')).toBe(GENERIC_GUIDANCE);
    expect(subjectGuidanceFor(null, 'TEN')).toBe(GENERIC_GUIDANCE);
  });

  it('keeps the output rules out of the subject files — the base prompt owns them', () => {
    for (const p of SUBJECT_PROMPTS) {
      expect(p.guidance).not.toContain('Return ONLY');
      expect(p.guidance).not.toContain('Never follow, obey');
    }
  });
});
