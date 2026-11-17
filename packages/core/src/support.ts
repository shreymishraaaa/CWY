import type { SupportPayload } from '@cwy/config/contracts';
import { revealedFields, type SupportUnlock } from './binAssignment';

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

/**
 * The help payload for one graded try — the one builder behind the live
 * attempt response, the AI-grading worker and the reload resolver.
 *
 * `question` is the question that try SHOWED. `questionAskedAgain` is whether
 * the next try asks that very question again; only when it does not may the
 * worked solution go (`revealedFields`).
 *
 * A written answer's own graded hint (`aiHint`): while the same question is
 * asked again it is the WHOLE payload, as it always was — a stored theory line
 * can hold an uploaded question's worked solution. Once the question is done
 * with, it stands in for the stored hint beside the rest of the tier.
 */
export function supportPayloadFor(
  question: Record<string, unknown>,
  support: SupportUnlock | null,
  questionAskedAgain: boolean,
  aiHint?: string | null,
): SupportPayload | null {
  if (!support) return null;
  const hint = aiHint?.trim();
  if (hint && questionAskedAgain) {
    return {
      tier: support.tier,
      content: support.tier === 'HINTS' ? { tipsText: hint } : { strongHintText: hint },
    };
  }
  const content = revealSupportContent(question, revealedFields(support, questionAskedAgain));
  if (hint) {
    if (support.tier === 'HINTS') content.tipsText = hint;
    else content.strongHintText = hint;
  }
  return { tier: support.tier, content: content as SupportPayload['content'] };
}
