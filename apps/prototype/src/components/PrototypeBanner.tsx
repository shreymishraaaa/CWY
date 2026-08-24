/**
 * A persistent "this is a prototype" affordance, and the fastest way to become
 * somebody else — a demo spends most of its time switching roles, and doing that
 * through sign-out → menu → persona is three clicks too many.
 */
import { useState } from 'react';
import { PERSONAS, adoptPersona, currentPersona } from '~/mock/personas';
import { surfaceForRole, surfaceHome } from '@/lib/auth';

export function PrototypeBanner() {
  const [open, setOpen] = useState(false);
  const active = currentPersona();

  return (
    <div className="fixed bottom-3 right-3 z-50 text-xs">
      {open && (
        <div className="mb-2 w-64 rounded-xl border border-line bg-paper-raised p-2 shadow-lg">
          <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
            Switch persona
          </p>
          {PERSONAS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() =>
                adoptPersona(
                  p,
                  surfaceHome(surfaceForRole(p.account.platformRole, p.account.membership?.role)),
                )
              }
              className={`block w-full rounded-lg px-2 py-1.5 text-left hover:bg-paper-sunk ${
                p.id === active?.id ? 'font-semibold text-forest' : 'text-ink'
              }`}
            >
              {p.label}
              <span className="block text-[11px] text-ink-faint">
                {p.tenantSlug ? p.tenantSlug : 'root domain'}
              </span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="rounded-full border border-line bg-paper-raised px-3 py-1.5 font-semibold text-ink shadow-sm"
      >
        Prototype{active ? ` · ${active.label}` : ''}
      </button>
    </div>
  );
}
