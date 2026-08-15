// Report header — always shows the board + grade so the curriculum is explicit.
import type { ReportHeader } from '@/types';

const GRADE_LABEL: Record<string, string> = { TEN: '10', TWELVE: '12' };

export function ReportHeaderBar({ header }: { header: ReportHeader }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="truncate text-base font-bold" style={{ color: 'var(--text-strong)' }}>{header.paperTitle}</h2>
      <span
        className="shrink-0 rounded-full px-3 py-1 text-xs font-bold text-white"
        style={{ background: 'var(--brand-forest)' }}
        title="Curriculum for this report"
      >
        Grade {GRADE_LABEL[header.grade] ?? header.grade} · {header.board}
      </span>
    </div>
  );
}
