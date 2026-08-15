// (10) Homework preview table. Generate → review (expand items, remove before
// send) → Send to all. Flags surface items needing teacher action first.
import { Fragment, useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiPost } from '@/lib/api';
import type { HomeworkItem, HomeworkPreview } from '@/types';

const TYPE_LABEL: Record<HomeworkItem['type'], string> = {
  SPEED_DRILL: 'Speed drill',
  PRACTICE: 'Practice',
  VIDEO: 'Video',
  SCAFFOLD: 'Scaffold',
  PEER_PAIR: 'Peer pair',
};

const FLAG_LABEL: Record<string, string> = {
  orange_pending_reteach: 'Re-teach before sending',
  pink_needs_teacher: 'Needs teacher action',
};

function mins(s: number): number {
  return Math.round(s / 60);
}

export function HomeworkPreviewTable({ previews }: { previews: HomeworkPreview[] }) {
  // Local editable copy so the teacher can remove items before sending.
  const [rows, setRows] = useState<HomeworkPreview[]>(previews);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);

  useEffect(() => setRows(previews), [previews]);

  const send = useMutation({
    mutationFn: (homeworkId: string) => apiPost(`/teacher/homework/${homeworkId}/send`),
  });

  async function sendAll() {
    setConfirming(false);
    for (const r of rows) {
      try {
        await send.mutateAsync(r.homeworkId);
        setSent((s) => new Set(s).add(r.homeworkId));
      } catch {
        /* keep going; failed rows simply aren't marked sent */
      }
    }
  }

  function removeItem(homeworkId: string, idx: number) {
    setRows((rs) =>
      rs.map((r) =>
        r.homeworkId === homeworkId
          ? { ...r, items: r.items.filter((_, i) => i !== idx), estTotalSeconds: r.items.filter((_, i) => i !== idx).reduce((a, it) => a + it.estSeconds, 0) }
          : r,
      ),
    );
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-800">Homework preview ({rows.length} students)</h3>
        <button
          onClick={() => setConfirming(true)}
          disabled={rows.length === 0}
          className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
        >
          Send to all
        </button>
      </div>

      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400">
            <th className="py-2">Student</th>
            <th className="py-2">Items</th>
            <th className="py-2">Est. time</th>
            <th className="py-2">Flags</th>
            <th className="py-2">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Fragment key={r.homeworkId}>
              <tr className="border-b border-slate-100">
                <td className="py-2 font-medium text-slate-700">
                  <button onClick={() => setExpanded((e) => (e === r.homeworkId ? null : r.homeworkId))} className="hover:underline">
                    {r.studentId.slice(0, 8)}
                  </button>
                </td>
                <td className="py-2">{r.items.length}</td>
                <td className="py-2">{mins(r.estTotalSeconds)} min</td>
                <td className="py-2">
                  {r.flags.map((f) => (
                    <span key={f} className="mr-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                      {FLAG_LABEL[f] ?? f}
                    </span>
                  ))}
                </td>
                <td className="py-2 text-xs">
                  {sent.has(r.homeworkId) ? <span className="text-green-700">Sent ✓</span> : <span className="text-slate-400">Preview</span>}
                </td>
              </tr>
              {expanded === r.homeworkId && (
                <tr className="bg-slate-50">
                  <td colSpan={5} className="px-3 py-2">
                    <ul className="space-y-1">
                      {r.items.map((it, idx) => (
                        <li key={idx} className="flex items-center justify-between text-xs">
                          <span>
                            {TYPE_LABEL[it.type]}
                            {it.questionId ? ` · ${it.questionId.slice(0, 8)}` : ''} · {mins(it.estSeconds)} min
                          </span>
                          <button onClick={() => removeItem(r.homeworkId, idx)} className="text-red-600 hover:underline">
                            remove
                          </button>
                        </li>
                      ))}
                      {r.items.length === 0 && <li className="text-xs text-slate-400">No items.</li>}
                    </ul>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setConfirming(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-4" onClick={(e) => e.stopPropagation()}>
            <h4 className="font-semibold text-slate-900">Send homework to {rows.length} students?</h4>
            <p className="mt-1 text-sm text-slate-500">Each student gets a push notification with a deep link.</p>
            <div className="mt-4 flex gap-2">
              <button onClick={() => setConfirming(false)} className="flex-1 rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700">
                Cancel
              </button>
              <button onClick={sendAll} className="flex-1 rounded-xl bg-slate-900 px-4 py-2 font-semibold text-white">
                Send all
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
