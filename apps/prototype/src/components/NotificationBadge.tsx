/**
 * The student's bell, with what is new.
 *
 * Shadows `@/components/dashboard/NotificationBadge`, which shows the cards due
 * and nothing else — so a paper a teacher had just set never reached it. This
 * one leads with a "New" list (`GET /me/notifications`: a paper set for the
 * child's class), then the cards due as before.
 *
 * Viewing clears it: opening the bell marks every notice it showed as seen and
 * every due card as looked at, so the count drops to nothing. The notices stay
 * on screen until the tray closes — clearing them under the reader's eyes would
 * hide what they opened it to read.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { useTaskCards } from '@/hooks/useTaskCards';
import { BIN_FILL } from '@/lib/bins';
import type { TaskCardDTO } from '@/types';
import type { StudentNotice } from '~/mock/handlers';

/** Due cards already looked at in the bell, so they stop counting. */
const CARDS_SEEN_KEY = 'cwy_prototype_cards_seen';

function readCardsSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(CARDS_SEEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function writeCardsSeen(ids: Set<string>): void {
  try {
    localStorage.setItem(CARDS_SEEN_KEY, JSON.stringify([...ids]));
  } catch {
    // Storage blocked: they count again on the next load.
  }
}

export function NotificationBadge() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data } = useTaskCards({ due: true });
  const notices = useQuery({
    queryKey: ['my-notifications'],
    queryFn: () => apiGet<StudentNotice[]>('/me/notifications'),
    refetchInterval: 15_000,
  });
  const [open, setOpen] = useState(false);
  // What was new when the tray opened — shown until it closes.
  const [showing, setShowing] = useState<StudentNotice[]>([]);
  const [cardsSeen, setCardsSeen] = useState(readCardsSeen);

  const markSeen = useMutation({
    mutationFn: (ids: string[]) => apiPost('/me/notifications/seen', { ids }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['my-notifications'] }),
  });

  const due = useMemo<TaskCardDTO[]>(
    () =>
      [...(data ?? [])].sort(
        (a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
      ),
    [data],
  );
  const fresh = notices.data ?? [];
  const count = fresh.length + due.filter((c) => !cardsSeen.has(c.id)).length;

  const toggle = () => {
    if (open) {
      setOpen(false);
      setShowing([]);
      return;
    }
    setOpen(true);
    setShowing(fresh);
    if (fresh.length > 0) markSeen.mutate(fresh.map((n) => n.id));
    const seen = new Set([...cardsSeen, ...due.map((c) => c.id)]);
    setCardsSeen(seen);
    writeCardsSeen(seen);
  };

  return (
    <div className="relative">
      <button
        onClick={toggle}
        className="relative rounded-full border border-line bg-card p-1.5 text-ink-soft transition hover:border-forest hover:text-forest"
        aria-label={count > 0 ? `${count} new notifications` : 'Notifications'}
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
          <span className="absolute -right-1 -top-1 flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-red-600 px-0.5 text-[9px] font-bold text-white">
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
            {showing.length > 0 && (
              <>
                <p className="px-2 py-1 text-sm font-semibold text-ink">New</p>
                {showing.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => {
                      setOpen(false);
                      setShowing([]);
                      navigate(n.link);
                    }}
                    className="flex w-full flex-col items-start gap-0.5 rounded-lg px-2 py-2 text-left hover:bg-slate-50"
                  >
                    <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-forest" />
                      {n.title}
                    </span>
                    <span className="pl-4 text-xs text-slate-500">{n.body}</span>
                  </button>
                ))}
                <div className="my-1 border-t border-slate-100" />
              </>
            )}
            <p className="px-2 py-1 text-sm font-semibold text-ink">Cards due</p>
            {due.length === 0 && (
              <p className="px-2 py-4 text-sm text-slate-400">Nothing due. Nice!</p>
            )}
            {due.map((c) => {
              const overdue = new Date(c.dueDate).getTime() < Date.now();
              return (
                <div
                  key={c.id}
                  className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-slate-50"
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: BIN_FILL[c.currentBin] }}
                  />
                  <span className="flex-1 truncate text-sm text-slate-700">{c.topicName}</span>
                  <span
                    className={`text-xs ${overdue ? 'font-semibold text-red-600' : 'text-slate-400'}`}
                  >
                    {overdue ? 'Overdue' : 'Due'}
                  </span>
                </div>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
