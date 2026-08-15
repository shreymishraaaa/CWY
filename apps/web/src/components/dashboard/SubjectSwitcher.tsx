// (5) Pill-style subject tabs. Only the student's board+grade subjects appear
// (the parent fetches them with the JWT's board+grade — never mixed).
import type { SubjectDTO } from '@/types';

interface SubjectSwitcherProps {
  subjects: SubjectDTO[];
  activeId: string | null;
  onSelect: (id: string) => void;
  loading?: boolean;
}

export function SubjectSwitcher({ subjects, activeId, onSelect, loading }: SubjectSwitcherProps) {
  if (loading) {
    return (
      <div className="flex gap-2 overflow-x-auto px-3 py-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-9 w-24 shrink-0 animate-pulse rounded-full bg-slate-200" />
        ))}
      </div>
    );
  }

  return (
    <div
      className="flex gap-2 overflow-x-auto px-3 py-3"
      role="tablist"
      aria-label="Subjects"
    >
      {subjects.map((s) => {
        const active = s.id === activeId;
        return (
          <button
            key={s.id}
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(s.id)}
            className={[
              'shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition',
              active
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50',
            ].join(' ')}
          >
            {s.name}
          </button>
        );
      })}
      {subjects.length === 0 && (
        <p className="px-1 py-2 text-sm text-slate-400">No subjects enrolled yet.</p>
      )}
    </div>
  );
}
