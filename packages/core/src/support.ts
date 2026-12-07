import type { SupportPayload } from '@cwy/config/contracts';
import { revealedFields, type SupportUnlock } from './binAssignment';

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
