/**
 * A past paper a platform operator publishes reaches every student on its
 * board and grade — and leaves when it is withdrawn.
 *
 * Each step is a request a screen makes; switching persona reloads the page, so
 * the routes are imported afresh over the same storage, as in
 * `teacherPublish.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamItem } from '~/mock/paperAuthoring';
import { conceptsFor } from '~/mock/paperAuthoring';
import { ALL_SUBJECTS } from '~/mock/data';

type Handlers = typeof import('~/mock/handlers');
type Draft = { id: string; status: string; items: TeamItem[] };

let store: Map<string, string>;

async function load(): Promise<Handlers> {
  vi.resetModules();
  return import('~/mock/handlers');
}

function caller(h: Handlers) {
  return <T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    url: string,
    body: Record<string, unknown> = {},
  ) => {
    const match = h.resolve(method, url)!;
    return match.handler({ ...match.ctx, body }) as T;
  };
}

const maths = ALL_SUBJECTS.find(
  (s) => s.board === 'CBSE' && s.grade === 'TEN' && s.name === 'Mathematics',
)!;

const row = (index: number, subtopicId: string | null): TeamItem => ({
  index,
  type: 'MCQ',
  question: `Question ${index}`,
  answer: '',
  marks: 1,
  lightHint: '',
  strongHint: '',
  concept: '',
  options: ['A', 'B', 'C', 'D'],
  correctOptionIdx: 1,
  subtopicId,
});

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('platform past papers', () => {
  it('refuses an untagged row, publishes a tagged paper, and a student sees it until it is withdrawn', async () => {
    store.set('cwy_prototype_persona', 'platform-admin');
    let call = caller(await load());
    const draft = call<Draft>('POST', '/platform/papers/drafts', {
      title: 'Maths 2026',
      subjectId: maths.id,
      examYear: 2026,
    });
    const [first, second] = conceptsFor(maths.id);
    call('PATCH', `/platform/papers/drafts/${draft.id}`, {
      items: [row(1, first!.subtopicId), row(2, null)],
    });
    expect(() => call('POST', `/platform/papers/drafts/${draft.id}/publish`)).toThrow(
      /Questions 2 are not filed under a sub-topic/,
    );
    call('PATCH', `/platform/papers/drafts/${draft.id}`, {
      items: [row(1, first!.subtopicId), row(2, second!.subtopicId)],
    });
    const { paperId } = call<{ paperId: string }>(
      'POST',
      `/platform/papers/drafts/${draft.id}/publish`,
    );

    // A student, on a fresh page load.
    store.set('cwy_prototype_persona', 'platform-student');
    call = caller(await load());
    const listed = () =>
      call<{ id: string; examYear: number }[]>('GET', '/papers?board=CBSE&grade=TEN&pyq=true');
    expect(listed().find((p) => p.id === paperId)?.examYear).toBe(2026);

    // Withdrawn: off the list, and not startable.
    store.set('cwy_prototype_persona', 'platform-admin');
    call = caller(await load());
    call('POST', `/platform/papers/published/${paperId}/withdraw`);
    store.set('cwy_prototype_persona', 'platform-student');
    call = caller(await load());
    expect(listed().some((p) => p.id === paperId)).toBe(false);
    expect(() => call('POST', '/student-papers', { paperId })).toThrow(/withdrawn/);
  });

  it('round-trips a help file, and refuses another paper’s', async () => {
    store.set('cwy_prototype_persona', 'platform-admin');
    const call = caller(await load());
    const pyq = call<{ kind: string; id: string }[]>(
      'GET',
      '/platform/papers?board=CBSE&grade=TEN',
    ).find((r) => r.kind === 'PAPER')!;
    const help = call<{ paperId: string; questions: Record<string, { tipsText?: string }> }>(
      'GET',
      `/platform/papers/published/${pyq.id}/help`,
    );
    expect(
      call('PUT', `/platform/papers/published/${pyq.id}/help`, { content: help }),
    ).toMatchObject({
      updated: 0,
    });
    const first = Object.keys(help.questions)[0]!;
    help.questions[first]!.tipsText = 'A new light hint.';
    expect(
      call('PUT', `/platform/papers/published/${pyq.id}/help`, { content: help }),
    ).toMatchObject({
      updated: 1,
    });
    expect(() =>
      call('PUT', `/platform/papers/published/${pyq.id}/help`, {
        content: { ...help, paperId: 'someone_else' },
      }),
    ).toThrow(/not this one/);
  });
});
