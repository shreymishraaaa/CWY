/**
 * A one-time clean slate when the demo's stored shape changes.
 *
 * Everything the prototype keeps lives under a `cwy_prototype_` key. When the
 * demo content or a stored shape changes — the demo paper's questions, how a
 * sitting is kept — a browser that rehearsed on the old build would otherwise
 * replay stale papers and half-sat tests. Bumping `DATA_VERSION` clears them
 * once, on the next load; the persona chosen is kept, so nobody is signed out.
 *
 * Imported first by `main.tsx`, before any mock store reads its key.
 */
const DATA_VERSION = '2026-10-08.stage-demo-cards';
const VERSION_KEY = 'cwy_prototype_data_version';
const KEEP = new Set([VERSION_KEY, 'cwy_prototype_persona']);

try {
  if (localStorage.getItem(VERSION_KEY) !== DATA_VERSION) {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('cwy_prototype_') && !KEEP.has(key)) localStorage.removeItem(key);
    }
    localStorage.setItem(VERSION_KEY, DATA_VERSION);
  }
} catch {
  // Storage blocked: there is nothing stored to clear.
}

export {};
