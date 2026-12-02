// Bell icon: the papers a teacher set that the student has still to finish —
// not started, or started and not submitted — and nothing else. Cards waiting
// in Pink or due for review live on the Cards page, not here: the bell is for
// work someone else is waiting on.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useAssignedPapers } from '@/hooks/useAssignedPapers';

export function NotificationBadge() {
  const { pending } = useAssignedPapers();
  const [open, setOpen] = useState(false);

  const count = pending.length;
  const label =
    count > 0
      ? `${count} paper${count === 1 ? '' : 's'} from your teachers to finish`
      : 'No papers from your teachers waiting';

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative rounded-full border border-line bg-card p-1.5 text-ink-soft transition hover:border-forest hover:text-forest"
        aria-label={label}
        aria-expanded={open}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z" strokeLinejoin="round" />
          <path d="M10 20a2 2 0 0 0 4 0" strokeLinecap="round" />
        </svg>
        {count > 0 && (
          <span className="absolute -right-1 -top-1 flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-red-600 px-0.5 text-fs-9 font-bold text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className="absolute right-0 z-50 mt-2 max-h-96 w-80 overflow-y-auto rounded-2xl border border-slate-200 bg-card p-2 shadow-xl"
          >
            <p className="px-2 py-1 text-sm font-semibold text-ink">Papers from your teachers</p>
            {count === 0 && (
              <p className="px-2 py-4 text-sm text-slate-400">Nothing waiting. Nice!</p>
            )}
            {pending.map((p) => {
              const started = p.attempt?.status === 'in_progress';
              return (
                <Link
                  key={p.id}
                  // A started paper goes straight back to where it was left.
                  to={started ? `/exam/${p.attempt!.studentPaperId}` : '/tests/assigned'}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2 rounded-lg px-2 py-2 no-underline hover:bg-slate-50"
                >
                  <span
                    className="h-2.5 w-2.5 flex-none rounded-full"
                    style={{ backgroundColor: started ? 'var(--brand-mint)' : 'var(--brand-lime)' }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-slate-700">{p.title}</span>
                    <span className="block truncate text-xs text-slate-400">
                      {p.subjectName}
                      {started ? ' · started' : ''}
                    </span>
                  </span>
                  <span className="text-xs font-semibold text-forest">
                    {started ? 'Continue →' : 'Start →'}
                  </span>
                </Link>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
