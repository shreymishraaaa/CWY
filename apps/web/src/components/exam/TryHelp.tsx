// The help a graded try opens on the similar-question journey: tips after the
// first try, theory, examples and explanation after the second. It is read
// from the question that try SHOWED, which is done with — the next try is a
// different question — so it can show that question's worked solution.
import type { SupportPayload } from '@/types';
import { MathText } from '@/components/exam/MathText';

interface TryHelpProps {
  support: SupportPayload;
  /** Heading override, e.g. "From your last try". */
  title?: string;
}

export function TryHelp({ support, title }: TryHelpProps) {
  const { tipsText, strongHintText, theoryRef, workedExamples } = support.content;

  if (support.tier === 'HINTS') {
    return (
      <div className="rounded-xl border border-bin-orange-border bg-bin-orange-bg p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-bin-orange-text">
          {title ?? 'Tip'}
        </p>
        <p className="mt-1 text-sm text-bin-orange-text">
          <MathText>{tipsText?.trim() || 'Think about the key idea this question tests.'}</MathText>
        </p>
      </div>
    );
  }

  const steps = (workedExamples ?? []).filter(
    (s) => String(s.explanation ?? '').trim() || String(s.step ?? '').trim(),
  );
  return (
    <div className="rounded-xl border border-line bg-paper p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        {title ?? 'Theory, examples and explanation'}
      </p>
      {theoryRef?.trim() && (
        <p className="mt-1 text-sm font-semibold text-ink">
          <MathText>{theoryRef}</MathText>
        </p>
      )}
      {strongHintText?.trim() && (
        <p className="mt-1 text-sm text-slate-700">
          <MathText>{strongHintText}</MathText>
        </p>
      )}
      {steps.length > 0 && (
        <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5 text-sm text-slate-700">
          {steps.map((s, i) => (
            <li key={i}>
              {s.step ? <span className="font-semibold">{String(s.step)} — </span> : null}
              <MathText>{String(s.explanation ?? '')}</MathText>
            </li>
          ))}
        </ol>
      )}
      {!theoryRef?.trim() && !strongHintText?.trim() && steps.length === 0 && (
        <p className="mt-1 text-sm text-slate-700">
          {tipsText?.trim() ? (
            <MathText>{tipsText}</MathText>
          ) : (
            'Read the theory note for this sub-topic before the next try.'
          )}
        </p>
      )}
    </div>
  );
}
