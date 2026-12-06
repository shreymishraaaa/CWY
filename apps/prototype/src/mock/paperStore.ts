import type { TeacherPaperListItem } from '@cwy/config/contracts';
import type { MockPaper, MockQuestion } from '~/mock/data';
import type { TeamItem } from '~/mock/paperAuthoring';

const KEY = 'cwy_prototype_papers';

export interface StoredPapers {
  created: TeacherPaperListItem[];
  edits: [string, TeamItem[]][];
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
  } catch {}
}
