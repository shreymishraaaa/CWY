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
} catch {}

export {};
