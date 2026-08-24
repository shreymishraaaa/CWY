// Teacher/admin authoring tool. Builds questions through the contract-enforcing
// API (MCQ ⇒ options string[] + a correct index; descriptive ⇒ a model answer).
// Replaces hand-seeding JSON for growing the bank. Additive page (teacher shell).
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { Button, Card } from '@/components/ds';
import { isFirstParty } from '@/lib/tenant';
import { NotFoundPage } from '@/pages/NotFoundPage';

type Board = 'CBSE' | 'ICSE';
type Grade = 'TEN' | 'TWELVE';
type QType = 'MCQ' | 'SHORT_DESC' | 'MEDIUM_DESC' | 'LONG_DESC';
interface Named {
  id: string;
  name: string;
}

const Q_TYPES: { value: QType; label: string }[] = [
  { value: 'MCQ', label: 'MCQ (auto-graded)' },
  { value: 'SHORT_DESC', label: 'Short answer' },
  { value: 'MEDIUM_DESC', label: 'Medium answer' },
  { value: 'LONG_DESC', label: 'Long answer' },
];

export function AuthorQuestionPage() {
  if (!isFirstParty) return <NotFoundPage />;
  return <PlatformAuthorQuestionPage />;
}

function PlatformAuthorQuestionPage() {
  const [board, setBoard] = useState<Board>('ICSE');
  const [grade, setGrade] = useState<Grade>('TEN');
  const [subjectId, setSubjectId] = useState('');
  const [topicId, setTopicId] = useState('');
  const [subtopicId, setSubtopicId] = useState('');
  const [type, setType] = useState<QType>('MCQ');
  const [prompt, setPrompt] = useState('');
  const [options, setOptions] = useState<string[]>(['', '', '', '']);
  const [correctIdx, setCorrectIdx] = useState(0);
  const [correctAnswer, setCorrectAnswer] = useState('');
  const [maxMarks, setMaxMarks] = useState(1);
  const [difficulty, setDifficulty] = useState<'EASY' | 'MEDIUM' | 'HARD'>('MEDIUM');
  const [tags, setTags] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const subjects = useQuery({
    queryKey: ['subjects', board, grade],
    queryFn: () => apiGet<Named[]>(`/subjects?board=${board}&grade=${grade}`),
  });
  const topics = useQuery({
    queryKey: ['topics', subjectId, board, grade],
    enabled: Boolean(subjectId),
    queryFn: () => apiGet<Named[]>(`/topics?subjectId=${subjectId}&board=${board}&grade=${grade}`),
  });
  const subtopics = useQuery({
    queryKey: ['subtopics', topicId, board, grade],
    enabled: Boolean(topicId),
    queryFn: () => apiGet<Named[]>(`/subtopics?topicId=${topicId}&board=${board}&grade=${grade}`),
  });

  // Reset dependent selects when a parent changes.
  useEffect(() => {
    setSubjectId('');
    setTopicId('');
    setSubtopicId('');
  }, [board, grade]);
  useEffect(() => {
    setTopicId('');
    setSubtopicId('');
  }, [subjectId]);
  useEffect(() => {
    setSubtopicId('');
  }, [topicId]);
  // Default subject once loaded.
  useEffect(() => {
    if (!subjectId && subjects.data?.[0]) setSubjectId(subjects.data[0].id);
  }, [subjects.data, subjectId]);

  const isMcq = type === 'MCQ';
  const canSubmit = useMemo(() => {
    if (!subtopicId || prompt.trim().length < 3 || busy) return false;
    if (isMcq)
      return options.filter((o) => o.trim()).length >= 2 && Boolean(options[correctIdx]?.trim());
    return correctAnswer.trim().length > 0;
  }, [subtopicId, prompt, busy, isMcq, options, correctIdx, correctAnswer]);

  async function submit() {
    setBusy(true);
    setMsg(null);
    try {
      const cleanOptions = options.map((o) => o.trim()).filter(Boolean);
      const payload: Record<string, unknown> = {
        subtopicId,
        board,
        grade,
        type,
        prompt: prompt.trim(),
        maxMarks: Number(maxMarks),
        difficulty,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      };
      if (isMcq) {
        payload.options = cleanOptions;
        payload.correctOptionIdx = correctIdx;
      } else {
        payload.correctAnswer = correctAnswer.trim();
      }
      const r = await apiPost<{ id: string }>('/admin/questions', payload);
      setMsg({ kind: 'ok', text: `Saved ✓ (${r.id}). Add another below.` });
      setPrompt('');
      setOptions(['', '', '', '']);
      setCorrectIdx(0);
      setCorrectAnswer('');
      setTags('');
    } catch (e) {
      setMsg({ kind: 'err', text: (e as Error).message || 'Could not save. Check the fields.' });
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    'w-full rounded-[var(--control-radius)] border border-line bg-card px-[var(--control-px-sm)] text-[length:var(--control-text-sm)] outline-none h-[var(--control-h-sm)]';

  return (
    <div className="mx-auto flex max-w-[760px] flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold text-forest">Author a question</h1>
        <p className="mt-1 text-ink-soft">
          Add to the bank with the answer-key contract enforced for you.
        </p>
      </div>

      <Card>
        <div className="flex flex-col gap-4 p-1">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Board">
              <select
                className={inputCls}
                value={board}
                onChange={(e) => setBoard(e.target.value as Board)}
              >
                <option value="ICSE">ICSE</option>
                <option value="CBSE">CBSE</option>
              </select>
            </Field>
            <Field label="Grade">
              <select
                className={inputCls}
                value={grade}
                onChange={(e) => setGrade(e.target.value as Grade)}
              >
                <option value="TEN">Grade 10</option>
                <option value="TWELVE">Grade 12</option>
              </select>
            </Field>
            <Field label="Subject">
              <select
                className={inputCls}
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
              >
                <option value="">—</option>
                {subjects.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Type">
              <select
                className={inputCls}
                value={type}
                onChange={(e) => setType(e.target.value as QType)}
              >
                {Q_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Topic">
              <select
                className={inputCls}
                value={topicId}
                onChange={(e) => setTopicId(e.target.value)}
                disabled={!subjectId}
              >
                <option value="">—</option>
                {topics.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Sub-topic">
              <select
                className={inputCls}
                value={subtopicId}
                onChange={(e) => setSubtopicId(e.target.value)}
                disabled={!topicId}
              >
                <option value="">—</option>
                {subtopics.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field label="Question prompt (LaTeX in $…$ supported)">
            <textarea
              className={inputCls}
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              maxLength={4000}
            />
          </Field>

          {isMcq ? (
            <Field label="Options — pick the correct one">
              <div className="flex flex-col gap-2">
                {options.map((opt, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="correct"
                      checked={correctIdx === i}
                      onChange={() => setCorrectIdx(i)}
                    />
                    <input
                      className={inputCls}
                      placeholder={`Option ${String.fromCharCode(65 + i)}`}
                      value={opt}
                      maxLength={500}
                      onChange={(e) =>
                        setOptions((o) => o.map((x, j) => (j === i ? e.target.value : x)))
                      }
                    />
                    {options.length > 2 && (
                      <button
                        type="button"
                        className="text-xs text-ink-faint underline"
                        onClick={() => {
                          setOptions((o) => o.filter((_, j) => j !== i));
                          setCorrectIdx(0);
                        }}
                      >
                        remove
                      </button>
                    )}
                  </div>
                ))}
                {options.length < 6 && (
                  <button
                    type="button"
                    className="self-start text-xs font-semibold text-forest underline"
                    onClick={() => setOptions((o) => [...o, ''])}
                  >
                    + add option
                  </button>
                )}
              </div>
            </Field>
          ) : (
            <Field label="Model answer / marking points">
              <textarea
                className={inputCls}
                rows={4}
                value={correctAnswer}
                onChange={(e) => setCorrectAnswer(e.target.value)}
                maxLength={8000}
              />
            </Field>
          )}

          <div className="grid grid-cols-3 gap-3">
            <Field label="Marks">
              <input
                type="number"
                min={0.5}
                max={20}
                step={0.5}
                className={inputCls}
                value={maxMarks}
                onChange={(e) => setMaxMarks(Number(e.target.value))}
              />
            </Field>
            <Field label="Difficulty">
              <select
                className={inputCls}
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as 'EASY' | 'MEDIUM' | 'HARD')}
              >
                <option value="EASY">Easy</option>
                <option value="MEDIUM">Medium</option>
                <option value="HARD">Hard</option>
              </select>
            </Field>
            <Field label="Tags (comma-separated)">
              <input
                className={inputCls}
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="e.g. gst, percentage"
              />
            </Field>
          </div>

          {msg && (
            <p className={`text-sm ${msg.kind === 'ok' ? 'text-forest' : 'text-danger'}`}>
              {msg.text}
            </p>
          )}

          <div>
            <Button
              style={{ padding: '11px 20px', fontSize: '15px' }}
              disabled={!canSubmit}
              onClick={submit}
            >
              {busy ? 'Saving…' : 'Save question'}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-ink">{label}</span>
      {children}
    </label>
  );
}
