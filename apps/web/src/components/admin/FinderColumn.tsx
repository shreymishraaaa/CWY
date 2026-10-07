/**
 * One column of the curriculum browser.
 *
 * A Finder-style column list rather than a tree: the curriculum is six levels
 * deep, and an indented tree at that depth is unreadable by the third one — the
 * indentation alone eats half the width. Columns keep every level at full width
 * and make the path you are on visible as a row of selections, which is exactly
 * what an admin is trying to hold in their head.
 */
import type { ReactNode } from 'react';

export interface FinderItem {
  id: string;
  label: string;
  /** Secondary text on the right — a count, or what a selection covers. */
  meta?: string;
  /** Present on selectable columns; absent turns the checkbox off entirely. */
  checked?: boolean;
  /** Some but not all descendants selected. */
  partial?: boolean;
  /** No children to drill into, so no chevron. */
  leaf?: boolean;
}

export interface FinderColumnProps {
  title: string;
  items: FinderItem[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onToggle?: (id: string) => void;
  /** Rendered under the list — the "add" control on an authoring surface. */
  footer?: ReactNode;
  /**
   * Rename this row. Shown on the selected row only: one affordance per row
   * would put a control against every chapter in a fourteen-row column, and the
   * product is deliberately icon-light.
   */
  onRename?: (id: string) => void;
  /** Remove this row. Selected row only, for the same reason as rename. */
  onRemove?: (id: string) => void;
  emptyLabel?: string;
}

export function FinderColumn({
  title,
  items,
  selectedId,
  onSelect,
  onToggle,
  footer,
  onRename,
  onRemove,
  emptyLabel = 'Nothing here yet',
}: FinderColumnProps) {
  return (
    <div className="flex min-w-[200px] flex-1 flex-col border-r border-line last:border-r-0">
      <div className="border-b border-line px-3 py-2">
        <h3 className="text-[11px] font-bold uppercase tracking-wide text-ink-soft">{title}</h3>
      </div>

      <div className="flex-1 overflow-y-auto">
        {items.length === 0 && <p className="px-3 py-3 text-xs text-ink-soft">{emptyLabel}</p>}

        {items.map((item) => {
          const active = item.id === selectedId;
          return (
            <div
              key={item.id}
              className="flex items-center gap-2 px-3 py-1.5 transition-colors duration-150"
              style={{
                background: active ? 'var(--blue-bg)' : 'transparent',
                color: active ? 'var(--blue-deep)' : 'var(--text-body)',
              }}
            >
              {onToggle && item.checked !== undefined && (
                <input
                  type="checkbox"
                  className="size-3.5 shrink-0 accent-forest"
                  checked={item.checked}
                  // A partially-selected parent shows the browser's own
                  // indeterminate mark, which is set through the DOM node — the
                  // `indeterminate` property has no HTML attribute.
                  ref={(node) => {
                    if (node) node.indeterminate = Boolean(item.partial) && !item.checked;
                  }}
                  onChange={() => onToggle(item.id)}
                  aria-label={`Offer ${item.label}`}
                />
              )}

              <button
                type="button"
                className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                onClick={() => onSelect?.(item.id)}
                disabled={!onSelect}
              >
                <span className="truncate text-[13px] font-semibold">{item.label}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {item.meta && (
                    <span className="text-[11px] font-medium text-ink-soft">{item.meta}</span>
                  )}
                  {!item.leaf && onSelect && (
                    <span className="text-[11px] text-ink-soft" aria-hidden>
                      ›
                    </span>
                  )}
                </span>
              </button>

              {onRename && active && (
                <button
                  type="button"
                  className="shrink-0 text-[11px] font-semibold underline"
                  onClick={() => onRename(item.id)}
                >
                  Rename
                </button>
              )}
              {onRemove && active && (
                <button
                  type="button"
                  className="shrink-0 text-[11px] font-semibold text-danger underline"
                  onClick={() => onRemove(item.id)}
                >
                  Remove
                </button>
              )}
            </div>
          );
        })}
      </div>

      {footer && <div className="border-t border-line p-2">{footer}</div>}
    </div>
  );
}
