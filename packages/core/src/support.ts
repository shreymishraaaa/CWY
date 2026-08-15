/**
 * Project ONLY a support tier's allowlisted fields off a Question, used to
 * reveal hints / re-teach content at the exact moment a ladder rung unlocks.
 * Shared by the synchronous exam route and the async AI grading worker so the
 * reveal is identical everywhere. Omits null/undefined and empty-array values.
 */
export function revealSupportContent(
  question: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = question[f];
    if (v === null || v === undefined) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[f] = v;
  }
  return out;
}
