/**
 * My papers, with a third way to start one: from your own material.
 *
 * Shadows `@/pages/TeacherPapersPage` by wrapping it. The list and the editor
 * routes are the product's page, imported by file path; only `/new` is this
 * file's, because the new-paper form is where the third mode goes. The form's
 * first two modes — enter manually, upload a question paper — are the
 * product's, restated.
 *
 * "From your content" takes teaching material rather than a finished paper —
 * pasted notes, or a chapter or booklet — and makes one of three things of it:
 * new questions from what it says, the questions it already asks, or similar
 * ones. The teacher then **ticks** which to keep, and only those reach the
 * paper. See `mock/contentIngest.ts` for what the prototype can honestly read.
 */
import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, uploadToS3 } from '@/lib/api';
import type { TeacherClassroomDTO } from '@/types';
import { MathText } from '@/components/exam/MathText';
import { TeacherPapersPage as ProductPapers } from '../../../web/src/pages/TeacherPapersPage';
import type { Candidate, IngestMode, IngestResult } from '~/mock/contentIngest';

export function TeacherPapersPage() {
  const location = useLocation();
  const navigate = useNavigate();
  if (location.pathname.endsWith('/new')) {
    return <NewPaperForm onCancel={() => navigate('/teacher/papers')} />;
  }
  return <ProductPapers />;
}

type Mode = 'MANUAL' | 'UPLOAD' | 'CONTENT';

const MODES: { value: Mode; title: string; blurb: string }[] = [
  {
    value: 'MANUAL',
    title: 'Enter manually',
    blurb: 'Start with a blank question editor and add rows as you go.',
  },
  {
    value: 'UPLOAD',
    title: 'Upload a question paper',
    blurb: 'AI reads a finished paper — questions, answers and hints — into the editor.',
  },
  {
    value: 'CONTENT',
    title: 'From your content',
    blurb:
      'A chapter, your notes or a short booklet. Choose what to make of it, then tick what to keep.',
  },
];

const MAKE: { value: IngestMode; title: string; blurb: string }[] = [
  {
    value: 'FROM_CONTENT',
    title: 'Questions from this content',
    blurb: 'New questions written from what the material says.',
  },
  { value: 'SAME', title: 'The same questions', blurb: 'The questions already in it, as written.' },
  {
    value: 'SIMILAR',
    title: 'Similar questions',
    blurb: 'Those questions again, with new numbers or a new example.',
  },
];

const card = (on: boolean) =>
  `rounded-xl border p-4 text-left ${on ? 'border-forest bg-forest/5 ring-1 ring-forest' : 'border-line hover:bg-paper-sunk'}`;
const field =
  'w-full rounded-xl border border-line bg-card px-3 py-2.5 text-sm outline-none focus:border-forest disabled:bg-paper-sunk';
const label = 'mb-1.5 block text-xs font-semibold text-slate-600';

function NewPaperForm({ onCancel }: { onCancel: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [pickedRoom, setPickedRoom] = useState('');
  const [pickedSubject, setPickedSubject] = useState('');
  const [mode, setMode] = useState<Mode>('MANUAL');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');

  // From your content
  const [source, setSource] = useState<'TEXT' | 'FILES'>('TEXT');
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [chapterId, setChapterId] = useState('');
  const [make, setMake] = useState<IngestMode>('FROM_CONTENT');
  const [count, setCount] = useState(5);
  const [result, setResult] = useState<IngestResult | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());

  const classroomsQuery = useQuery({
    queryKey: ['teacher-classrooms'],
    queryFn: () => apiGet<TeacherClassroomDTO[]>('/teacher/classrooms'),
  });
  const classrooms = useMemo(() => classroomsQuery.data ?? [], [classroomsQuery.data]);
  // First room and its first subject until picked — derived, so no effect sets them.
  const classroom = classrooms.find((c) => c.id === pickedRoom) ?? classrooms[0] ?? null;
  const subjectId =
    classroom?.subjects.find((s) => s.id === pickedSubject)?.id ?? classroom?.subjects[0]?.id ?? '';

  const topics = useQuery({
    queryKey: ['topics', subjectId],
    enabled: mode === 'CONTENT' && Boolean(subjectId),
    queryFn: () => apiGet<{ id: string; name: string }[]>(`/topics?subjectId=${subjectId}`),
  });

  const audienceError = () => {
    if (!title.trim()) return 'Give the paper a name.';
    if (!classroom || !subjectId) return 'Choose a classroom and subject.';
    return '';
  };

  const opened = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ['teacher-papers'] });
    void queryClient.invalidateQueries({ queryKey: ['custom-papers'] });
    navigate(`/teacher/papers/${id}/edit`);
  };

  const create = useMutation({
    mutationFn: async () => {
      const problem = audienceError();
      if (problem) throw new Error(problem);
      const audience = { title: title.trim(), classroomId: classroom!.id, subjectId };
      if (mode === 'MANUAL')
        return (await apiPost<{ id: string }>('/teacher/custom-papers', audience)).id;
      if (mode === 'CONTENT') {
        const items = (result?.candidates ?? [])
          .filter((c) => ticked.has(c.key))
          .map((c) => c.item);
        if (items.length === 0) throw new Error('Tick at least one question to keep.');
        return (await apiPost<{ id: string }>('/teacher/custom-papers', { ...audience, items })).id;
      }
      if (!file) throw new Error('Choose a PDF to upload.');
      if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        throw new Error('Only PDF files are supported.');
      }
      const { uploadUrl, s3Key } = await apiPost<{ uploadUrl: string; s3Key: string }>(
        '/uploads/paper-presign',
        { fileName: file.name, contentType: 'application/pdf', sizeBytes: file.size },
      );
      await uploadToS3(uploadUrl, file, 'application/pdf');
      return (
        await apiPost<{ customPaperId: string }>('/teacher/custom-upload', {
          ...audience,
          s3Key,
          fileName: file.name,
        })
      ).customPaperId;
    },
    onSuccess: opened,
    onError: (err: unknown) =>
      setError(err instanceof Error ? err.message : 'Could not create the paper.'),
  });

  const read = useMutation({
    mutationFn: () => {
      if (!subjectId) throw new Error('Choose a classroom and subject.');
      if (source === 'TEXT' && !text.trim()) throw new Error('Paste the material first.');
      if (source === 'FILES' && files.length === 0) throw new Error('Choose the pages to upload.');
      if (source === 'FILES' && !chapterId) throw new Error('Say which topic the pages cover.');
      return apiPost<IngestResult>('/teacher/content-ingest', {
        text: source === 'TEXT' ? text : undefined,
        fileNames: source === 'FILES' ? files.map((f) => f.name) : undefined,
        subjectId,
        chapterId: chapterId || undefined,
        mode: make,
        count,
      });
    },
    onSuccess: (r) => {
      setResult(r);
      // Everything starts ticked: the review is for taking out, which is the
      // quicker job when most of a reading is usable.
      setTicked(new Set(r.candidates.map((c) => c.key)));
      setError('');
    },
    onError: (err: unknown) =>
      setError(err instanceof Error ? err.message : 'Could not read that.'),
  });

  const toggle = (c: Candidate) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(c.key)) next.delete(c.key);
      else next.add(c.key);
      return next;
    });

  /** Changing the material or the ask makes the last reading stale. */
  const stale = () => setResult(null);

  const continueLabel = create.isPending
    ? mode === 'UPLOAD'
      ? 'Uploading and reading…'
      : 'Creating…'
    : mode === 'CONTENT'
      ? `Create the paper with ${ticked.size} ticked`
      : 'Continue to editor';

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div>
        <button
          onClick={onCancel}
          className="mb-2 text-xs font-semibold text-slate-500 hover:text-forest"
        >
          ← My papers
        </button>
        <h1 className="text-2xl font-bold text-forest">New paper</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Choose the audience first, then how the questions arrive — typed, read from a paper, or
          made from your own material.
        </p>
      </div>

      <div className="rounded-2xl border border-line bg-card p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className={label}>Paper name</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Algebra revision test"
              className={field}
            />
          </label>
          <label className="block">
            <span className={label}>Classroom</span>
            <select
              value={classroom?.id ?? ''}
              onChange={(e) => {
                setPickedRoom(e.target.value);
                setPickedSubject('');
                setChapterId('');
                stale();
              }}
              className={field}
            >
              {classrooms.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={label}>Subject</span>
            <select
              value={subjectId}
              onChange={(e) => {
                setPickedSubject(e.target.value);
                setChapterId('');
                stale();
              }}
              disabled={!classroom}
              className={field}
            >
              {(classroom?.subjects ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          {MODES.map((m) => (
            <button
              key={m.value}
              onClick={() => setMode(m.value)}
              className={card(mode === m.value)}
            >
              <p className="text-sm font-bold text-ink">{m.title}</p>
              <p className="mt-1 text-xs text-slate-500">{m.blurb}</p>
            </button>
          ))}
        </div>

        {mode === 'UPLOAD' && (
          <label className="mt-4 block rounded-xl border border-dashed border-line p-4">
            <span className={label}>Question paper PDF</span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-slate-600"
            />
            {file && (
              <span className="mt-2 block text-xs text-slate-500">Selected: {file.name}</span>
            )}
          </label>
        )}

        {mode === 'CONTENT' && (
          <div className="mt-5 flex flex-col gap-4">
            <div className="flex gap-1.5 rounded-full bg-paper-sunk p-1 self-start" role="tablist">
              {(['TEXT', 'FILES'] as const).map((s) => (
                <button
                  key={s}
                  role="tab"
                  aria-selected={source === s}
                  onClick={() => {
                    setSource(s);
                    stale();
                  }}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${source === s ? 'bg-forest text-white' : 'text-slate-600'}`}
                >
                  {s === 'TEXT' ? 'Paste your notes' : 'Upload pages'}
                </button>
              ))}
            </div>

            {source === 'TEXT' ? (
              <label className="block">
                <span className={label}>
                  The material — notes, a chapter summary, or a worksheet
                </span>
                <textarea
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    stale();
                  }}
                  rows={7}
                  placeholder="Paste it here. Numbered lines and lines ending in ? are read as questions; full sentences as things to ask about."
                  className={`${field} resize-y`}
                />
              </label>
            ) : (
              <label className="block rounded-xl border border-dashed border-line p-4">
                <span className={label}>
                  A chapter or a 3–4 page booklet — PDF or photos of the pages
                </span>
                <input
                  type="file"
                  multiple
                  accept="application/pdf,.pdf,image/*"
                  onChange={(e) => {
                    setFiles([...(e.target.files ?? [])].slice(0, 4));
                    stale();
                  }}
                  className="block w-full text-sm text-slate-600"
                />
                {files.length > 0 && (
                  <span className="mt-2 block text-xs text-slate-500">
                    {files.map((f) => f.name).join(', ')}
                  </span>
                )}
              </label>
            )}

            <label className="block">
              <span className={label}>
                Which topic it covers {source === 'TEXT' ? '(optional — narrows the tagging)' : ''}
              </span>
              <select
                value={chapterId}
                onChange={(e) => {
                  setChapterId(e.target.value);
                  stale();
                }}
                className={field}
              >
                <option value="">
                  {source === 'TEXT' ? 'Any topic in this subject' : 'Choose a topic'}
                </option>
                {(topics.data ?? []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>

            <div>
              <span className={label}>What to make of it</span>
              <div className="grid gap-2 sm:grid-cols-3">
                {MAKE.map((m) => (
                  <button
                    key={m.value}
                    onClick={() => {
                      setMake(m.value);
                      stale();
                    }}
                    className={card(make === m.value)}
                  >
                    <p className="text-sm font-bold text-ink">{m.title}</p>
                    <p className="mt-1 text-xs text-slate-500">{m.blurb}</p>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-600">
                Up to
                <select
                  value={count}
                  onChange={(e) => {
                    setCount(Number(e.target.value));
                    stale();
                  }}
                  className="rounded-lg border border-line bg-card px-2 py-1.5 text-xs"
                >
                  {[3, 5, 8, 10, 12].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                questions
              </label>
              <button
                onClick={() => read.mutate()}
                disabled={read.isPending}
                className="rounded-xl border border-forest px-4 py-2 text-sm font-semibold text-forest hover:bg-forest/5 disabled:opacity-50"
              >
                {read.isPending ? 'Reading…' : result ? 'Read it again' : 'Read it'}
              </button>
            </div>

            {result && (
              <div className="rounded-xl border border-line">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-paper-sunk px-4 py-2.5">
                  <p className="text-sm font-bold text-ink">
                    {result.candidates.length} found · {ticked.size} ticked
                  </p>
                  <p className="text-xs text-slate-500">Only the ticked ones go into the paper.</p>
                </div>
                {result.note && (
                  <p className="border-b border-line bg-amber-50 px-4 py-2 text-xs text-amber-800">
                    {result.note}
                  </p>
                )}
                <ul>
                  {result.candidates.map((c) => (
                    <li key={c.key} className="border-b border-line last:border-b-0">
                      <label className="flex cursor-pointer items-start gap-3 px-4 py-3">
                        <input
                          type="checkbox"
                          checked={ticked.has(c.key)}
                          onChange={() => toggle(c)}
                          className="mt-1 h-4 w-4 flex-none"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm text-ink">
                            <MathText>{c.item.question}</MathText>
                          </span>
                          <span className="mt-0.5 block text-xs text-slate-500">
                            {c.item.marks} marks · {c.item.concept || 'untagged'}
                            {c.item.concept && !c.tagSure && (
                              <span className="font-semibold text-amber-700">
                                {' '}
                                (best guess — check it)
                              </span>
                            )}
                            {c.source && c.source !== c.item.question && (
                              <>
                                {' '}
                                · from: “
                                {c.source.length > 90 ? `${c.source.slice(0, 90)}…` : c.source}”
                              </>
                            )}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {error && (
          <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {error}
          </p>
        )}
        {classrooms.length === 0 && !classroomsQuery.isLoading && (
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            You need a classroom assignment before creating a paper.
          </p>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="rounded-xl border border-line px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-paper-sunk"
          >
            Cancel
          </button>
          <button
            onClick={() => create.mutate()}
            disabled={
              create.isPending ||
              classrooms.length === 0 ||
              (mode === 'CONTENT' && (!result || ticked.size === 0))
            }
            className="rounded-xl bg-forest px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {continueLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
