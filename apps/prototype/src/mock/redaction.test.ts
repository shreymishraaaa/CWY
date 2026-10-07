/**
 * Nothing a student can fetch mid-paper carries the answer key or the support
 * the attempt ladder is meant to unlock — the product's rule 1, held by the mock.
 *
 * The scheme was mocked for the teacher's TEAM panel and went straight out on
 * every exam paper too, because the strip kept its own list and the list was
 * short.
 */
import { describe, expect, it } from 'vitest';
import { ASSIST_FIELDS } from '@cwy/core/redaction';
import { resolve } from '~/mock/handlers';
import { REFERENCE_PAPER } from '~/mock/data';

const KEY_FIELDS = ['correctOptionIdx', 'correctAnswer'];

function call(method: 'GET' | 'POST', url: string, body: Record<string, unknown> = {}) {
  const match = resolve(method, url)!;
  return match.handler({ ...match.ctx, body }) as { questions: Record<string, unknown>[] };
}

describe('what a student is sent', () => {
  it('an exam paper carries no answer key and no learning support', () => {
    const { questions } = call('GET', `/papers/${REFERENCE_PAPER.id}`);
    expect(questions.length).toBeGreaterThan(0);
    for (const q of questions) {
      for (const field of [...KEY_FIELDS, ...ASSIST_FIELDS]) expect(q).not.toHaveProperty(field);
      // …while still being a question someone can answer.
      expect(q.text).toBeTruthy();
    }
  });

  it('a practice session is stripped the same way', () => {
    const { questions } = call('POST', '/practice/sessions', {});
    for (const q of questions) {
      for (const field of [...KEY_FIELDS, ...ASSIST_FIELDS]) expect(q).not.toHaveProperty(field);
    }
  });
});
