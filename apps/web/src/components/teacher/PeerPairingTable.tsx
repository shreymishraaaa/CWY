// (9) Peer pairing table. Generate → review → activate. Drag a helper chip onto
// another pair to swap helpers; or use Override to pick a replacement.
import { useMemo, useState } from 'react';
import { motion, type PanInfo } from 'framer-motion';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { BIN_FILL } from '@/lib/bins';
import type { PeerMember, PeerPairRow } from '@/types';

export function PeerPairingTable({ paperId }: { paperId: string }) {
  const qc = useQueryClient();
  const key = ['peer-pairs', paperId];
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [overridePair, setOverridePair] = useState<PeerPairRow | null>(null);

  const { data: pairs, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => apiGet<PeerPairRow[]>(`/teacher/papers/${paperId}/peer-pairs`),
  });

  const generate = useMutation({
    mutationFn: () => apiPost(`/teacher/papers/${paperId}/peer-pairs/generate`),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  const swapTeach = useMutation({
    mutationFn: (vars: { aId: string; aTeach: string; bId: string; bTeach: string }) =>
      Promise.all([
        apiPatch(`/teacher/papers/${paperId}/peer-pairs/${vars.aId}`, { teachStudentId: vars.bTeach }),
        apiPatch(`/teacher/papers/${paperId}/peer-pairs/${vars.bId}`, { teachStudentId: vars.aTeach }),
      ]),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  const override = useMutation({
    mutationFn: (vars: { pairId: string; teachStudentId: string }) =>
      apiPatch(`/teacher/papers/${paperId}/peer-pairs/${vars.pairId}`, { teachStudentId: vars.teachStudentId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key });
      setOverridePair(null);
    },
  });

  const activate = useMutation({
    mutationFn: (pairIds: string[]) => apiPost(`/teacher/papers/${paperId}/peer-pairs/activate`, { pairIds }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  const allStudents = useMemo<PeerMember[]>(() => {
    const map = new Map<string, PeerMember>();
    for (const p of pairs ?? []) {
      map.set(p.teach.id, p.teach);
      p.help.forEach((h) => map.set(h.id, h));
    }
    return [...map.values()];
  }, [pairs]);

  function onTeachDragEnd(pair: PeerPairRow, info: PanInfo) {
    const el = document.elementFromPoint(info.point.x, info.point.y);
    const targetId = el?.closest('[data-pair-id]')?.getAttribute('data-pair-id');
    const target = pairs?.find((p) => p.id === targetId);
    if (target && target.id !== pair.id) {
      swapTeach.mutate({ aId: pair.id, aTeach: pair.teach.id, bId: target.id, bTeach: target.teach.id });
    }
  }

  if (isLoading) return <div className="h-24 animate-pulse rounded-2xl bg-slate-200" />;

  const suggested = (pairs ?? []).filter((p) => p.status === 'SUGGESTED');

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-800">Peer pairs</h3>
        <div className="flex gap-2">
          <button
            onClick={() => generate.mutate()}
            disabled={generate.isPending}
            className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200"
          >
            {generate.isPending ? 'Generating…' : 'Generate Peer Pairs'}
          </button>
          <button
            onClick={() => activate.mutate(selected.size ? [...selected] : suggested.map((p) => p.id))}
            disabled={activate.isPending || suggested.length === 0}
            className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
          >
            Activate {selected.size ? `(${selected.size})` : 'All'}
          </button>
        </div>
      </div>

      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400">
            <th className="py-2">Pick</th>
            <th className="py-2">Question</th>
            <th className="py-2">Helper</th>
            <th className="py-2">Needs help</th>
            <th className="py-2">Status</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {(pairs ?? []).map((p) => (
            <tr key={p.id} data-pair-id={p.id} className="border-b border-slate-100 align-top">
              <td className="py-2">
                <input
                  type="checkbox"
                  checked={selected.has(p.id)}
                  onChange={(e) =>
                    setSelected((s) => {
                      const next = new Set(s);
                      if (e.target.checked) next.add(p.id);
                      else next.delete(p.id);
                      return next;
                    })
                  }
                />
              </td>
              <td className="py-2 text-slate-500">{p.questionId.slice(0, 6)}</td>
              <td className="py-2">
                <motion.span
                  drag
                  dragSnapToOrigin
                  onDragEnd={(_e, info) => onTeachDragEnd(p, info)}
                  whileDrag={{ scale: 1.05, zIndex: 30 }}
                  className="inline-flex cursor-grab items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold text-white"
                  style={{ backgroundColor: BIN_FILL.GREEN }}
                >
                  {p.teach.name}
                </motion.span>
              </td>
              <td className="py-2">
                <div className="flex flex-wrap gap-1">
                  {p.help.map((h) => (
                    <span
                      key={h.id}
                      className="rounded-full px-2 py-0.5 text-xs font-medium text-white"
                      style={{ backgroundColor: BIN_FILL.ORANGE }}
                    >
                      {h.name}
                    </span>
                  ))}
                </div>
              </td>
              <td className="py-2 text-xs text-slate-500">{p.status}</td>
              <td className="py-2">
                <button onClick={() => setOverridePair(p)} className="text-xs font-medium text-slate-500 hover:text-slate-800">
                  Override
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {(pairs ?? []).length === 0 && (
        <p className="py-4 text-center text-sm text-slate-400">No pairs yet — click “Generate Peer Pairs”.</p>
      )}

      {/* Override modal */}
      {overridePair && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setOverridePair(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-4" onClick={(e) => e.stopPropagation()}>
            <h4 className="mb-2 font-semibold text-slate-800">Replace helper</h4>
            <p className="mb-2 text-xs text-slate-500">Current: {overridePair.teach.name}</p>
            <select
              className="w-full rounded-lg border border-slate-200 p-2 text-sm"
              defaultValue=""
              onChange={(e) => e.target.value && override.mutate({ pairId: overridePair.id, teachStudentId: e.target.value })}
            >
              <option value="" disabled>
                Choose a student…
              </option>
              {allStudents.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}
