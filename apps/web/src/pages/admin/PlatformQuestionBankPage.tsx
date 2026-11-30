/**
 * CWY's question bank, in the platform console (/admin/question-bank).
 *
 * Questions for every school on a board and grade, filed by topic and
 * sub-topic — with no paper around them. Students practise them under
 * Practice → Question bank, where each one counts to mastery.
 *
 * A set comes in two ways, and both land as a draft reviewed row by row in the
 * past papers' own editor before anything is published:
 *  - a PDF, which AI reads, solves and files under sub-topics, exactly as a
 *    past paper's is read;
 *  - a sheet (CSV, or a paste from Excel or Google Sheets), one question per
 *    row, filed by the topic and sub-topic names it gives.
 *
 * Publishing needs every row filed under a real sub-topic. A published set is
 * the bank's: it is not edited or deleted from here.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  MAX_PDF_BYTES,
  gradeLabel,
  type ConceptOption,
  type CurriculumLevelsDTO,
  type CurriculumTreeDTO,
  type PlatformBankSetRow,
  type PlatformPaperDraftDTO,
} from '@cwy/config/contracts';
import { apiDelete, apiErrorMessage, apiGet, apiPost, uploadToS3 } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import {
  QUESTION_SHEET_GUIDE,
  parseQuestionSheet,
  questionSheetSample,
  sheetSets,
} from '@/lib/questionSheet';
import {
  Button,
  Card,
  Field,
  Input,
  Select,
  StudentPage,
  StudentPageHeader,
  Textarea,
} from '@/components/ds';
import { QueryState } from '@/components/admin/QueryState';
import { ImportFormatGuide } from '@/components/admin/ImportFormatGuide';
import { StatePill } from './PlatformPapersPage';
import { BANK_LIST_KEY, BANK_LIST_PATH } from './PlatformPaperEditorPage';

export function PlatformQuestionBankPage() {
  const navigate = useNavigate();
  const [board, setBoard] = useState('');
  const [grade, setGrade] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');

  const levels = useQuery({
    queryKey: ['curriculum', 'levels'],
    queryFn: () => apiGet<CurriculumLevelsDTO>('/curriculum/levels'),
  });

  const search = new URLSearchParams();
  if (board) search.set('board', board);
  if (grade) search.set('grade', grade);
  const list = useQuery({
    queryKey: [...BANK_LIST_KEY, search.toString()],
    queryFn: () => apiGet<PlatformBankSetRow[]>(`/platform/papers/bank-sets?${search.toString()}`),
    // A PDF being read finishes on its own; the list notices.
    refetchInterval: (query) =>
      (query.state.data ?? []).some((row) => row.state === 'processing') ? 5_000 : false,
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/platform/papers/drafts/${id}`),
    onSuccess: () => {
      setError('');
      void queryClient.invalidateQueries({ queryKey: BANK_LIST_KEY });
    },
    onError: (err) => setError(apiErrorMessage(err)),
  });

  const rows = list.data ?? [];
  const open = (id: string) => navigate(`${BANK_LIST_PATH}/${id}`);

  return (
    <StudentPage>
      <StudentPageHeader
        title="Question bank"
        subtitle="CWY’s own questions, filed by topic and sub-topic — no paper around them. Published, they reach every student on the board and grade under Practice → Question bank, where practising one counts to mastery."
        action={
          <Button onClick={() => setAdding((v) => !v)}>
            {adding ? 'Cancel' : 'Add questions'}
          </Button>
        }
      />

      {adding && (
        <AddSetForm
          levels={levels.data}
          onCreated={(ids) => {
            void queryClient.invalidateQueries({ queryKey: BANK_LIST_KEY });
            setAdding(false);
            // One set opens in the editor; several are listed below to review in turn.
            if (ids.length === 1) open(ids[0]!);
          }}
        />
      )}

      <Card>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Board">
            {({ id }) => (
              <Select
                id={id}
                controlSize="sm"
                value={board}
                onChange={(e) => setBoard(e.target.value)}
              >
                <option value="">All boards</option>
                {levels.data?.boards.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Grade">
            {({ id }) => (
              <Select
                id={id}
                controlSize="sm"
                value={grade}
                onChange={(e) => setGrade(e.target.value)}
              >
                <option value="">All grades</option>
                {levels.data?.grades.map((g) => (
                  <option key={g.code} value={g.code}>
                    {g.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </Card>

      {error && (
        <p className="text-sm" style={{ color: 'var(--danger)' }}>
          {error}
        </p>
      )}

      <QueryState
        isPending={list.isPending}
        error={list.error}
        isEmpty={rows.length === 0}
        empty={
          <p className="text-sm text-ink-soft">
            No question sets yet. Add questions from a PDF or a sheet.
          </p>
        }
      >
        <Card padding="0">
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <button
                  type="button"
                  onClick={() => open(row.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block truncate text-sm font-semibold text-ink">{row.title}</span>
                  <span className="mt-0.5 block text-xs text-ink-soft">
                    {[
                      row.subjectName,
                      `${row.board} · Class ${gradeLabel(row.grade)}`,
                      `${row.questionCount} question${row.questionCount === 1 ? '' : 's'}`,
                      row.state !== 'published' && row.untagged > 0
                        ? `${row.untagged} without a sub-topic`
                        : null,
                      row.source === 'UPLOAD' ? `PDF · ${row.fileName}` : row.fileName,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {row.state === 'failed' && row.error && (
                    <span className="mt-1 block text-xs text-red-700">{row.error}</span>
                  )}
                </button>
                <StatePill state={row.state} />
                <div className="flex flex-none gap-2">
                  <Button size="sm" variant="secondary" onClick={() => open(row.id)}>
                    {row.state === 'published' ? 'View' : 'Review'}
                  </Button>
                  {row.state !== 'published' && row.state !== 'publishing' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={remove.isPending}
                      onClick={() => {
                        if (
                          window.confirm(`Delete the set “${row.title}”? This cannot be undone.`)
                        ) {
                          remove.mutate(row.id);
                        }
                      }}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </QueryState>
    </StudentPage>
  );
}

/**
 * Add a set: its cohort and subject, then a PDF for AI to read or a sheet of
 * questions. Board and grade come from the live tree, the subject from that
 * cohort's syllabus, and a sheet's topic names are matched against that
 * subject's own sub-topics.
 */
function AddSetForm({
  levels,
  onCreated,
}: {
  levels: CurriculumLevelsDTO | undefined;
  onCreated: (draftIds: string[]) => void;
}) {
  const [how, setHow] = useState<'upload' | 'sheet'>('upload');
  const [cohort, setCohort] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState('');
  const [sheetName, setSheetName] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');

  const [board, grade] = cohort ? cohort.split('|') : ['', ''];
  const tree = useQuery({
    queryKey: ['curriculum', 'tree', board, grade],
    enabled: Boolean(board && grade),
    queryFn: () => apiGet<CurriculumTreeDTO>(`/curriculum/tree?board=${board}&grade=${grade}`),
  });
  const subjects = useMemo(() => tree.data?.subjects ?? [], [tree.data]);
  const subject = subjects.find((s) => s.id === subjectId);
  const conceptsQuery = useQuery({
    queryKey: ['platform', 'concepts', subjectId],
    enabled: Boolean(subjectId),
    queryFn: () => apiGet<ConceptOption[]>(`/platform/papers/concepts?subjectId=${subjectId}`),
  });
  const concepts = useMemo(() => conceptsQuery.data ?? [], [conceptsQuery.data]);
  const read = useMemo(
    () => (sheet.trim() ? parseQuestionSheet(sheet, concepts) : { questions: [], errors: [] }),
    [sheet, concepts],
  );
  const untagged = read.questions.filter((q) => !q.tagged).length;
  const suggestedTitle = subject
    ? `${board} Class ${gradeLabel(grade)} ${subject.name} — bank`
    : '';
  const finalTitle = (title.trim() || suggestedTitle).slice(0, 200);
  const sets = how === 'sheet' ? sheetSets(finalTitle, read.questions) : [];

  const create = useMutation({
    mutationFn: async (): Promise<string[]> => {
      const base = { title: finalTitle, subjectId, kind: 'BANK' as const };
      if (how === 'sheet') {
        const ids: string[] = [];
        for (const set of sets) {
          const draft = await apiPost<PlatformPaperDraftDTO>('/platform/papers/drafts', {
            ...base,
            title: set.title,
            fileName: sheetName || 'Pasted sheet',
            items: set.items,
          });
          ids.push(draft.id);
        }
        return ids;
      }
      if (!file) throw new Error('Choose the PDF of questions.');
      const { uploadUrl, s3Key } = await apiPost<{ uploadUrl: string; s3Key: string }>(
        '/platform/papers/presign',
        { fileName: file.name, contentType: 'application/pdf', sizeBytes: file.size },
      );
      setProgress(0);
      await uploadToS3(uploadUrl, file, 'application/pdf', setProgress);
      // Only the key goes back — the API checks it sits under this operator's prefix.
      const draft = await apiPost<PlatformPaperDraftDTO>('/platform/papers/drafts/from-pdf', {
        ...base,
        s3Key,
        fileName: file.name,
      });
      return [draft.id];
    },
    onSuccess: onCreated,
    onError: (err) => {
      setProgress(null);
      setError(apiErrorMessage(err));
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (!subjectId) return setError('Choose the board, grade and subject.');
    if (how === 'upload' && !file) return setError('Choose the PDF of questions.');
    if (how === 'sheet' && read.questions.length === 0) {
      return setError('Add at least one question to the sheet.');
    }
    create.mutate();
  };

  return (
    <Card>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How to add questions">
          {(
            [
              ['upload', 'Upload a PDF'],
              ['sheet', 'Import a sheet'],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={how === value ? 'primary' : 'secondary'}
              aria-pressed={how === value}
              onClick={() => setHow(value)}
            >
              {label}
            </Button>
          ))}
        </div>
        <p className="text-xs text-ink-soft">
          {how === 'upload'
            ? 'AI reads the PDF, solves each question and files it under a topic and sub-topic. Nothing reaches a student until you have reviewed every row and published.'
            : 'One question per row, filed by the topic and sub-topic it names. Rows whose names match nothing come in untagged, for you to file before publishing.'}
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Board and grade" required>
            {({ id }) => (
              <Select
                id={id}
                value={cohort}
                onChange={(e) => {
                  setCohort(e.target.value);
                  setSubjectId('');
                }}
              >
                <option value="">Choose…</option>
                {levels?.cohorts.map((c) => (
                  <option key={`${c.board}|${c.grade}`} value={`${c.board}|${c.grade}`}>
                    {levels.boards.find((b) => b.code === c.board)?.label ?? c.board} ·{' '}
                    {levels.grades.find((g) => g.code === c.grade)?.label ?? gradeLabel(c.grade)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Subject" required>
            {({ id }) => (
              <Select
                id={id}
                value={subjectId}
                disabled={!cohort || tree.isPending}
                onChange={(e) => setSubjectId(e.target.value)}
              >
                <option value="">{cohort ? 'Choose…' : 'Choose a board first'}</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        <Field
          label="Title"
          hint={suggestedTitle ? `Leave blank for “${suggestedTitle}”.` : undefined}
        >
          {({ id }) => (
            <Input
              id={id}
              value={title}
              maxLength={200}
              placeholder={suggestedTitle || 'e.g. Quadratic equations — practice set'}
              onChange={(e) => setTitle(e.target.value)}
            />
          )}
        </Field>

        {how === 'upload' && (
          <Field
            label="Questions (PDF)"
            required
            hint={`Up to ${Math.floor(MAX_PDF_BYTES / 1024 / 1024)} MB.`}
          >
            {({ id }) => (
              <input
                id={id}
                type="file"
                accept="application/pdf,.pdf"
                className="text-sm"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] ?? null;
                  if (chosen && chosen.size > MAX_PDF_BYTES) {
                    setError(
                      `That file is ${Math.ceil(chosen.size / 1024 / 1024)} MB — a PDF can be at most ${Math.floor(MAX_PDF_BYTES / 1024 / 1024)} MB.`,
                    );
                    setFile(null);
                    return;
                  }
                  setError('');
                  setFile(chosen);
                }}
              />
            )}
          </Field>
        )}

        {how === 'sheet' && (
          <>
            <ImportFormatGuide
              columns={QUESTION_SHEET_GUIDE}
              sampleFileName="cwy-question-bank-sample.csv"
              sample={() => questionSheetSample(concepts)}
              rowNoun="question"
            />
            {/* Read here, into the same box a paste fills — one parser for both. */}
            <Field
              label="Sheet (CSV)"
              hint="Or paste the rows straight from Excel or Google Sheets below."
            >
              {({ id }) => (
                <input
                  id={id}
                  type="file"
                  accept=".csv,text/csv,.txt,text/plain"
                  className="text-sm"
                  onChange={async (e) => {
                    const chosen = e.target.files?.[0];
                    if (!chosen) return;
                    setSheet(await chosen.text());
                    setSheetName(chosen.name);
                  }}
                />
              )}
            </Field>
            <Field label="Rows">
              {({ id }) => (
                <Textarea
                  id={id}
                  rows={6}
                  value={sheet}
                  placeholder="Type, Question, Option A, Option B, Option C, Option D, Correct option, Answer, Marks, Topic, Sub-topic"
                  onChange={(e) => {
                    setSheet(e.target.value);
                    if (!sheetName) setSheetName('Pasted sheet');
                  }}
                />
              )}
            </Field>
            {sheet.trim() && (
              <div className="flex flex-col gap-1 text-xs">
                <p className="text-ink">
                  {read.questions.length} question{read.questions.length === 1 ? '' : 's'} read
                  {subjectId
                    ? ` · ${read.questions.length - untagged} filed under a sub-topic`
                    : ''}
                  {subjectId && untagged ? ` · ${untagged} to file in the editor` : ''}
                  {sets.length > 1 ? ` · becomes ${sets.length} sets of up to 60` : ''}
                </p>
                {!subjectId && (
                  <p className="text-ink-soft">Choose the subject to match the topic names.</p>
                )}
                {read.errors.length > 0 && (
                  <ul className="list-disc pl-5" style={{ color: 'var(--danger)' }}>
                    {read.errors.slice(0, 8).map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                    {read.errors.length > 8 && <li>…and {read.errors.length - 8} more.</li>}
                  </ul>
                )}
              </div>
            )}
          </>
        )}

        {error && (
          <p className="text-sm" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={create.isPending}>
            {create.isPending
              ? progress !== null && progress < 100
                ? `Uploading… ${progress}%`
                : 'Starting…'
              : how === 'upload'
                ? 'Upload and read'
                : sets.length > 1
                  ? `Create ${sets.length} sets`
                  : 'Create the set'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
