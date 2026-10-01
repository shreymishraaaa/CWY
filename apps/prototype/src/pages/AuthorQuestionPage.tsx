/**
 * Author a question — for every teacher, into their own workspace's bank.
 *
 * Shadows `@/pages/AuthorQuestionPage`, which answered "not found" outside
 * CWY's own workspace (so the school's class teacher could not author at all),
 * took one topic, a model answer and nothing else, and saved into a bank that
 * nothing could read back.
 *
 * The question itself is edited by the **same editor as a paper's**
 * (`PaperItemEditor`): type, marks, time, word limit, maths preview, TEAM with
 * AI, and the concept tag with its re-tag. A question authored here and one
 * written into a paper cannot drift, because they are one component. Around
 * it: the board, grade and subject; **Also tests**, for a question that spans
 * topics; and difficulty.
 *
 * Saved questions land in THIS workspace's bank and come back through "Add
 * from bank" in the paper editor. A school teacher's route into their own
 * school's bank does not exist in the product: [backend].
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { useAccount, useClaims } from '@/hooks/useSession';
import type { Board, Grade } from '@cwy/config/contracts';
import { PaperItemEditor, serializeItems } from '~/components/paper/PaperEditor';
import type { ConceptOption, PaperQuestionType, TeamItem, TeamPart } from '~/mock/paperAuthoring';

interface Named {
  id: string;
  name: string;
}

const BLANK: TeamItem = {
  index: 1,
  type: 'SHORT_DESC',
  question: '',
  answer: '',
  marks: 2,
  lightHint: '',
  strongHint: '',
  concept: '',
  options: null,
  correctOptionIdx: null,
  explanation: '',
  markingScheme: [],
  mistakes: [],
  allocatedSeconds: null,
  wordLimit: null,
  subtopicId: null,
  aiDrafted: [],
};

const select =
  'rounded-lg border border-line bg-card px-2.5 py-1.5 text-sm outline-none focus:border-forest';

export function AuthorQuestionPage() {
  const claims = useClaims();
  const account = useAccount(true);
  const [board, setBoard] = useState<Board>(claims?.board ?? 'CBSE');
  const [grade, setGrade] = useState<Grade>(claims?.grade ?? 'TEN');
  const [pickedSubject, setPickedSubject] = useState('');
  const [item, setItem] = useState<TeamItem>(BLANK);
  const [alsoTests, setAlsoTests] = useState<string[]>([]);
  const [difficulty, setDifficulty] = useState<'EASY' | 'MEDIUM' | 'HARD'>('MEDIUM');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const subjects = useQuery({
    queryKey: ['subjects', board, grade],
    queryFn: () => apiGet<Named[]>(`/subjects?board=${board}&grade=${grade}`),
  });
  // The first subject until one is picked — derived, so no effect has to set it.
  const subjectId = pickedSubject || subjects.data?.[0]?.id || '';

  const conceptsQuery = useQuery({
    queryKey: ['concepts', subjectId],
    enabled: Boolean(subjectId),
    queryFn: () => apiGet<ConceptOption[]>(`/teacher/concepts?subjectId=${subjectId}`),
  });
  const concepts = useMemo(() => conceptsQuery.data ?? [], [conceptsQuery.data]);

  /** A new board, grade or subject is a new syllabus: the tags no longer apply. */
  const resetTags = () => {
    setItem((prev) => ({ ...prev, concept: '', subtopicId: null }));
    setAlsoTests([]);
  };

  const generate = useMutation({
    mutationFn: (vars: { parts: TeamPart[]; mode: 'fill' | 'rewrite' }) =>
      apiPost<TeamItem>('/teacher/team-draft', { item, subjectId, ...vars }),
    onSuccess: (drafted) => {
      setItem(drafted);
      setMsg({ ok: true, text: 'AI wrote a draft. It stays marked until you edit it.' });
    },
  });

  const tag = useMutation({
    mutationFn: () =>
      apiPost<(ConceptOption & { sure: boolean }) | null>('/teacher/tag', {
        text: item.question,
        subjectId,
      }),
    onSuccess: (t) => {
      if (!t) return;
      setItem((prev) => ({ ...prev, concept: t.name, subtopicId: t.subtopicId }));
      setAlsoTests((prev) => prev.filter((id) => id !== t.subtopicId));
      setMsg({
        ok: true,
        text: t.sure
          ? `Tagged ${t.name} · ${t.chapterName}.`
          : `Nothing in the question names a sub-topic, so ${t.name} is a best guess — check it.`,
      });
    },
  });

  const save = useMutation({
    mutationFn: () => {
      const [clean] = serializeItems([item]);
      return apiPost<{ id: string }>('/admin/questions', {
        ...clean,
        subtopicId: item.subtopicId,
        board,
        grade,
        difficulty,
        // Extra topics are tags, not a second home: the mastery sheet files a
        // question under ONE sub-topic, and two would count it twice.
        tags: alsoTests.map((id) => concepts.find((c) => c.subtopicId === id)?.name ?? id),
      });
    },
    onSuccess: () => {
      setMsg({
        ok: true,
        text: `Saved to ${account.data?.tenant?.name ?? 'your'} question bank. Pull it into any paper with “Add from bank”.`,
      });
      setItem({ ...BLANK, type: item.type, marks: item.marks });
      setAlsoTests([]);
    },
    onError: (e) => setMsg({ ok: false, text: (e as Error).message }),
  });

  const isMcq = item.type === 'MCQ';
  const options = (item.options ?? []).filter((o) => o.trim());
  const canSave =
    Boolean(item.subtopicId) &&
    item.question.trim().length >= 3 &&
    (isMcq
      ? options.length >= 2 &&
        item.correctOptionIdx !== null &&
        Boolean(item.options?.[item.correctOptionIdx!]?.trim())
      : item.answer.trim().length > 0);
  const busy = generate.isPending || tag.isPending || save.isPending;

  const byChapter = useMemo(() => {
    const groups = new Map<string, ConceptOption[]>();
    for (const c of concepts) groups.set(c.chapterName, [...(groups.get(c.chapterName) ?? []), c]);
    return [...groups];
  }, [concepts]);

  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold text-forest">Author a question</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Into {account.data?.tenant?.name ?? 'your'} question bank. It comes back in the paper
          editor under{' '}
          <Link to="/teacher/papers" className="font-semibold text-forest">
            Add from bank
          </Link>
          , with its TEAM already written.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-card p-3">
        <select
          className={select}
          value={board}
          onChange={(e) => {
            setBoard(e.target.value as Board);
            setPickedSubject('');
            resetTags();
          }}
        >
          <option value="CBSE">CBSE</option>
          <option value="ICSE">ICSE</option>
        </select>
        <select
          className={select}
          value={grade}
          onChange={(e) => {
            setGrade(e.target.value as Grade);
            setPickedSubject('');
            resetTags();
          }}
        >
          <option value="TEN">Grade 10</option>
          <option value="TWELVE">Grade 12</option>
        </select>
        <select
          className={select}
          value={subjectId}
          onChange={(e) => {
            setPickedSubject(e.target.value);
            resetTags();
          }}
        >
          {subjects.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-500">
          Difficulty
          <select
            className={select}
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}
          >
            <option value="EASY">Easy</option>
            <option value="MEDIUM">Medium</option>
            <option value="HARD">Hard</option>
          </select>
        </label>
      </div>

      <PaperItemEditor
        detailId="author"
        item={item}
        concepts={concepts}
        editable
        busy={busy}
        generating={generate.isPending}
        tagging={tag.isPending}
        onPatch={(_, patch, part) => {
          setItem((prev) => ({
            ...prev,
            ...patch,
            aiDrafted: part ? (prev.aiDrafted ?? []).filter((p) => p !== part) : prev.aiDrafted,
          }));
          setMsg(null);
        }}
        onTypeChange={(_, type: PaperQuestionType) =>
          setItem((prev) => ({
            ...prev,
            type,
            options: type === 'MCQ' ? ['', '', '', ''] : null,
            correctOptionIdx: null,
          }))
        }
        onGenerate={(parts, mode) => generate.mutate({ parts, mode })}
        onTag={() => tag.mutate()}
      />

      {/* A board question often tests two ideas at once. The concept above is
          where the mastery sheet files it; these say what else it asks. */}
      <div className="rounded-xl border border-line bg-card p-3">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Also tests
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {alsoTests.map((id) => {
            const c = concepts.find((x) => x.subtopicId === id);
            return (
              <button
                key={id}
                type="button"
                onClick={() => setAlsoTests((prev) => prev.filter((x) => x !== id))}
                className="rounded-full border border-line bg-paper-sunk px-2.5 py-1 text-xs text-ink"
                title="Remove"
              >
                {c?.name ?? id} <span className="text-slate-400">· {c?.chapterName}</span> ✕
              </button>
            );
          })}
          <select
            className={`${select} text-xs`}
            value=""
            onChange={(e) =>
              e.target.value && setAlsoTests((prev) => [...new Set([...prev, e.target.value])])
            }
          >
            <option value="">+ Add a sub-topic it also tests</option>
            {byChapter.map(([chapter, list]) => (
              <optgroup key={chapter} label={chapter}>
                {list
                  .filter(
                    (c) => c.subtopicId !== item.subtopicId && !alsoTests.includes(c.subtopicId),
                  )
                  .map((c) => (
                    <option key={c.subtopicId} value={c.subtopicId}>
                      {c.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!canSave || busy}
          onClick={() => save.mutate()}
          className="rounded-xl bg-forest px-5 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          {save.isPending ? 'Saving…' : 'Save to the bank'}
        </button>
        {!item.subtopicId && (
          <span className="text-xs text-slate-500">Tag it with a sub-topic to save it.</span>
        )}
        {msg && (
          <span className={`text-sm ${msg.ok ? 'text-forest' : 'text-danger'}`}>{msg.text}</span>
        )}
      </div>
    </div>
  );
}
