/**
 * The teacher's papers, kept across page loads.
 *
 * Switching persona is a full navigation (see `adoptPersona`), so anything held
 * only in module memory is gone by the time the student signs in — which is why
 * a paper a teacher published never reached the class. This is the prototype's
 * stand-in for the database: one localStorage entry, read once at load.
 *
 * Every access is guarded. A private window, blocked storage or the node test
 * runner all answer as "nothing stored", and the prototype starts clean.
 */
import type { TeacherPaperListItem } from '@cwy/config/contracts';
import type { MockPaper, MockQuestion } from '~/mock/data';
import type { TeamItem } from '~/mock/paperAuthoring';

const KEY = 'cwy_prototype_papers';

export interface StoredPapers {
  /** Papers made in the editor, newest first. */
  created: TeacherPaperListItem[];
  /** The editor's rows per custom paper id. */
  edits: [string, TeamItem[]][];
  /** What a publish produced, per custom paper id. */
  published: [string, { paper: MockPaper; questions: MockQuestion[] }][];
}

const EMPTY: StoredPapers = { created: [], edits: [], published: [] };

export function readPapers(): StoredPapers {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<StoredPapers>;
    return {
      created: Array.isArray(parsed.created) ? parsed.created : [],
      edits: Array.isArray(parsed.edits) ? parsed.edits : [],
      published: Array.isArray(parsed.published) ? parsed.published : [],
    };
  } catch {
    return EMPTY;
  }
}

export function writePapers(state: StoredPapers): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage full or blocked: the paper still works for the rest of this load.
  }
}
