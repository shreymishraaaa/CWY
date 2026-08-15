// Mastery board — the ONE bucket UI (previously split across this component
// and a separate BinColumn.tsx Trello-style board, now retired and absorbed
// here): drag-and-drop between sacks (every sack — even collapsed ones — is
// a drop target while a card is being dragged, like a folder icon in a file
// manager), and a click-to-enlarge card (TaskCard's own flip mechanic) with
// one-click MCQ reattempt. Practice/Theory/Scaffold/Video/AI Tutor now live
// as pills on each individual TaskCard (see TaskCard.tsx) rather than as a
// row-level tab switching the whole sack's content at once.
//
// Bifurcates the bins around the Blue line: "Above Blue · mastered" (Green,
// Purple) and "Blue & below · keep growing" (Blue, Orange, Pink).
import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { BinColor, TaskCardDTO } from '@/types';
import { Sack } from '@/components/garden';
import { BIN_LABEL, BIN_NOTE } from '@/lib/bins';
import { InfoTooltip } from '@/components/InfoTooltip';
import { TaskCard } from '@/components/dashboard/TaskCard';
import type { SacKey } from '@/content/sacInfo';

const BIN_META: Record<BinColor, { label: string; note: string; maturity: number; info: SacKey }> = {
  GREEN: { label: 'Green', note: BIN_NOTE.GREEN, maturity: 100, info: 'binGreen' },
  PURPLE: { label: 'Purple', note: BIN_NOTE.PURPLE, maturity: 80, info: 'binPurple' },
  BLUE: { label: 'Blue', note: BIN_NOTE.BLUE, maturity: 56, info: 'binBlue' },
  ORANGE: { label: 'Orange', note: BIN_NOTE.ORANGE, maturity: 34, info: 'binOrange' },
  PINK: { label: 'Pink', note: BIN_NOTE.PINK, maturity: 12, info: 'binPink' },
};
// The Blue line splits mastered (above) from still-growing (Blue and below).
const ABOVE: BinColor[] = ['GREEN', 'PURPLE'];
const BELOW: BinColor[] = ['BLUE', 'ORANGE', 'PINK'];
const PAGE = 10;

const dsBin = (b: BinColor) => b.toLowerCase() as 'green' | 'purple' | 'blue' | 'orange' | 'pink';

interface MasteryBoardProps {
  byBin: Record<BinColor, TaskCardDTO[]>;
  loading?: boolean;
  dragging?: boolean;
  onMoveToGreen: (cardId: string) => Promise<unknown>;
  onMoveToBin: (cardId: string, targetBin: BinColor) => Promise<unknown>;
  onReview: (cardId: string, recalled: boolean) => void;
  onReattempt: (cardId: string, selectedIdx: number) => Promise<{ isCorrect: boolean }>;
  onDragActive: (active: boolean) => void;
}

export function MasteryBoard({
  byBin,
  loading,
  dragging,
  onMoveToGreen,
  onMoveToBin,
  onReview,
  onReattempt,
  onDragActive,
}: MasteryBoardProps) {
  const [openBin, setOpenBin] = useState<BinColor | null>(null);
  const [visible, setVisible] = useState(PAGE);

  const cardProps = (card: TaskCardDTO) => ({ card, onMoveToGreen, onMoveToBin, onReview, onReattempt, onDragActive });

  const row = (bin: BinColor) => {
    const cards = byBin[bin] ?? [];
    const meta = BIN_META[bin];
    const open = openBin === bin;

    const toggle = () => {
      setOpenBin(open ? null : bin);
      setVisible(PAGE);
    };

    return (
      <div
        key={bin}
        data-bin-dropzone={dragging ? bin : undefined}
        className="rounded-xl bg-paper transition"
        style={{
          border: dragging ? `2px dashed var(--${dsBin(bin)}-border)` : '1px solid var(--line, #e5e5e5)',
        }}
      >
        <div
          role="button"
          tabIndex={0}
          aria-expanded={open}
          onClick={toggle}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggle();
            }
          }}
          className="flex w-full cursor-pointer items-center gap-3 p-2.5 text-left"
        >
          <div className="w-[42px] flex-none"><Sack bin={dsBin(bin)} size={42} /></div>
          <div className="flex-1">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-sm font-bold text-ink">
                {meta.label} sack
                <span onClick={(e) => e.stopPropagation()}><InfoTooltip info={meta.info} label={`What the ${meta.label} sack means`} /></span>
              </span>
              <span className="flex items-center gap-2">
                <span data-numeric="" className="text-base font-bold" style={{ color: 'var(--brand-forest)' }}>{cards.length}</span>
                <span className="text-ink-faint" style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 150ms' }}>›</span>
              </span>
            </div>
            <div className="text-[11px] text-ink-faint">
              {dragging ? `Drop here to move to ${BIN_LABEL[bin]}` : meta.note}
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full" style={{ background: 'var(--track)' }}>
              <div className="h-full rounded-full" style={{ width: `${meta.maturity}%`, background: `var(--${dsBin(bin)}-border)` }} />
            </div>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              key="panel"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
              style={{ overflow: 'hidden' }}
            >
              <div className="border-t border-line px-2.5 pb-2.5 pt-2">
                {cards.length === 0 ? (
                  <p className="px-1 py-6 text-center text-xs text-ink-faint">No cards here.</p>
                ) : (
                  <div className="flex flex-col gap-3">
                    <AnimatePresence initial={false}>
                      {cards.slice(0, visible).map((card, i) => (
                        <motion.div
                          key={card.id}
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.97 }}
                          transition={{ duration: 0.22, delay: Math.min(i, 6) * 0.03 }}
                        >
                          <TaskCard {...cardProps(card)} />
                        </motion.div>
                      ))}
                    </AnimatePresence>
                    {visible < cards.length && (
                      <button
                        onClick={() => setVisible((v) => v + PAGE)}
                        className="rounded-xl border border-line bg-white py-2 text-sm font-semibold text-ink-soft hover:bg-paper-sunk"
                      >
                        Load more ({cards.length - visible})
                      </button>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  const groupHeader = (text: string) => (
    <div className="flex items-center gap-2 pt-1">
      <span className="text-[11px] font-bold uppercase tracking-wide text-ink-faint">{text}</span>
      <span className="h-px flex-1" style={{ background: 'var(--line, #e5e5e5)' }} />
    </div>
  );

  if (loading) {
    return (
      <div className="flex flex-col gap-2.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded-xl bg-paper-sunk" />
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {groupHeader('Above the Blue line · mastered')}
      {ABOVE.map(row)}

      {/* Bifurcation: the Blue line separates mastered from still-growing. */}
      <div className="my-1 flex items-center gap-2">
        <span className="h-[2px] flex-1 rounded-full" style={{ background: 'var(--blue-border, #1565C0)', opacity: 0.5 }} />
        <span className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
          style={{ background: 'var(--blue-bg)', color: 'var(--blue-text)' }}>
          The Blue line
        </span>
        <span className="h-[2px] flex-1 rounded-full" style={{ background: 'var(--blue-border, #1565C0)', opacity: 0.5 }} />
      </div>

      {groupHeader('Blue & below · keep growing')}
      {BELOW.map(row)}
    </div>
  );
}
