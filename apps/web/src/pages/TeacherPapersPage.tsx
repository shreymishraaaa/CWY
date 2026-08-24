// Teacher paper workspace: one list for every draft and published paper, with
// one creation flow for manual entry or PDF extraction.
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, uploadToS3 } from '@/lib/api';
import type { CustomPaperStatus, TeacherClassroomDTO, TeacherPaperListItem } from '@/types';
import { CustomPaperPanel } from '@/components/teacher/CustomPaperPanel';

const STATUS_LABEL: Record<CustomPaperStatus, string> = {
  draft: 'Draft',
  processing: 'Reading paper…',
  review: 'Ready to review',
  done: 'Ready to review',
  publishing: 'Publishing…',
  published: 'Published',
  failed: 'Failed',
};

const STATUS_CLASS: Record<CustomPaperStatus, string> = {
  draft: 'bg-slate-100 text-slate-700',
  processing: 'bg-amber-50 text-amber-700',
  review: 'bg-indigo-50 text-indigo-700',
  done: 'bg-indigo-50 text-indigo-700',
  publishing: 'bg-amber-50 text-amber-700',
  published: 'bg-green-50 text-green-700',
  failed: 'bg-red-50 text-red-700',
};

export function TeacherPapersPage() {
  const { paperId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const isNew = location.pathname.endsWith('/new');
  const isEditor = Boolean(paperId) && location.pathname.endsWith('/edit');

  if (isNew) return <NewPaperForm onCancel={() => navigate('/teacher/papers')} />;
  if (isEditor && paperId) {
    return (
      <CustomPaperPanel
        selectedId={paperId}
        onSelect={() => undefined}
        standalone
        onBack={() => navigate('/teacher/papers')}
      />
    );
  }

  return <PaperList />;
}

function PaperList() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<'ALL' | CustomPaperStatus>('ALL');
  const [classroomId, setClassroomId] = useState('ALL');
  const papersQuery = useQuery({
    queryKey: ['teacher-papers'],
    queryFn: () => apiGet<TeacherPaperListItem[]>('/teacher/papers'),
    refetchInterval: (query) =>
      (query.state.data ?? []).some((paper) => paper.status === 'processing') ? 5_000 : false,
  });
  const classroomsQuery = useQuery({
    queryKey: ['teacher-classrooms'],
    queryFn: () => apiGet<TeacherClassroomDTO[]>('/teacher/classrooms'),
  });

  const papers = (papersQuery.data ?? []).filter(
    (paper) =>
      (status === 'ALL' || paper.status === status) &&
      (classroomId === 'ALL' || paper.classroomId === classroomId),
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-bold text-forest">My papers</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Create, review, publish and revisit every paper from one place.
          </p>
        </div>
        <button
          onClick={() => navigate('/teacher/papers/new')}
          className="rounded-xl bg-forest px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
        >
          + New paper
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-card p-3">
        <span className="mr-1 text-xs font-semibold text-slate-500">Filter</span>
        <select
          value={status}
          onChange={(event) => setStatus(event.target.value as typeof status)}
          className="rounded-lg border border-line px-2.5 py-1.5 text-xs outline-none focus:border-forest"
        >
          <option value="ALL">All statuses</option>
          <option value="draft">Draft</option>
          <option value="processing">Reading paper</option>
          <option value="review">Ready to review</option>
          <option value="published">Published</option>
          <option value="failed">Failed</option>
        </select>
        <select
          value={classroomId}
          onChange={(event) => setClassroomId(event.target.value)}
          className="rounded-lg border border-line px-2.5 py-1.5 text-xs outline-none focus:border-forest"
        >
          <option value="ALL">All classrooms</option>
          {(classroomsQuery.data ?? []).map((classroom) => (
            <option key={classroom.id} value={classroom.id}>
              {classroom.name}
            </option>
          ))}
        </select>
        <span className="ml-auto text-xs text-slate-400">
          {papers.length} paper{papers.length === 1 ? '' : 's'}
        </span>
      </div>

      {papersQuery.isLoading ? (
        <div className="h-48 animate-pulse rounded-2xl bg-slate-100" />
      ) : papers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-card py-16 text-center">
          <p className="text-sm font-semibold text-ink">No papers match these filters.</p>
          <p className="mt-1 text-xs text-slate-500">
            Start with a blank manual paper or upload a PDF.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-card">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs font-semibold text-slate-500">
                <th className="px-4 py-3">Paper</th>
                <th className="px-4 py-3">Classroom</th>
                <th className="px-4 py-3">Subject</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3 text-center">Questions</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {papers.map((paper) => {
                const legacy = paper.id === paper.paperId;
                return (
                  <tr key={paper.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-ink">{paper.title}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {paper.board} · Grade {paper.grade === 'TEN' ? '10' : '12'}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{paper.classroomName ?? '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{paper.subjectName ?? '—'}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {paper.source === 'UPLOAD' ? 'PDF upload' : 'Manual'}
                    </td>
                    <td className="px-4 py-3 text-center text-slate-700">{paper.questionCount}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${STATUS_CLASS[paper.status]}`}
                      >
                        {STATUS_LABEL[paper.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2 text-xs font-semibold">
                        {!legacy && (
                          <button
                            onClick={() => navigate(`/teacher/papers/${paper.id}/edit`)}
                            className="text-forest hover:underline"
                          >
                            {paper.status === 'published' ? 'View paper' : 'Edit'}
                          </button>
                        )}
                        {paper.paperId && (
                          <button
                            onClick={() =>
                              navigate(
                                `/teacher/analytics?paperId=${encodeURIComponent(paper.paperId!)}`,
                              )
                            }
                            className="text-slate-600 hover:text-forest hover:underline"
                          >
                            View analytics
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function NewPaperForm({ onCancel }: { onCancel: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [classroomId, setClassroomId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [mode, setMode] = useState<'MANUAL' | 'UPLOAD'>('MANUAL');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');

  const classroomsQuery = useQuery({
    queryKey: ['teacher-classrooms'],
    queryFn: () => apiGet<TeacherClassroomDTO[]>('/teacher/classrooms'),
  });
  const classrooms = useMemo(() => classroomsQuery.data ?? [], [classroomsQuery.data]);
  const selectedClassroom = useMemo(
    () => classrooms.find((classroom) => classroom.id === classroomId) ?? null,
    [classrooms, classroomId],
  );

  useEffect(() => {
    if (!classroomId && classrooms[0]) {
      setClassroomId(classrooms[0].id);
      setSubjectId(classrooms[0].subjects[0]?.id ?? '');
    }
  }, [classroomId, classrooms]);

  const create = useMutation({
    mutationFn: async () => {
      const cleanTitle = title.trim();
      if (!cleanTitle) throw new Error('Give the paper a name.');
      if (!classroomId || !subjectId) throw new Error('Choose a classroom and subject.');

      if (mode === 'MANUAL') {
        return apiPost<{ id: string }>('/teacher/custom-papers', {
          title: cleanTitle,
          classroomId,
          subjectId,
        });
      }

      if (!file) throw new Error('Choose a PDF to upload.');
      if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        throw new Error('Only PDF files are supported.');
      }
      const { uploadUrl, s3Key } = await apiPost<{ uploadUrl: string; s3Key: string }>(
        '/uploads/paper-presign',
        {
          fileName: file.name,
          contentType: 'application/pdf',
          sizeBytes: file.size,
        },
      );
      await uploadToS3(uploadUrl, file, 'application/pdf');
      return apiPost<{ customPaperId: string }>('/teacher/custom-upload', {
        title: cleanTitle,
        s3Key,
        fileName: file.name,
        classroomId,
        subjectId,
      });
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['teacher-papers'] });
      void queryClient.invalidateQueries({ queryKey: ['custom-papers'] });
      const id = 'customPaperId' in created ? created.customPaperId : created.id;
      navigate(`/teacher/papers/${id}/edit`);
    },
    onError: (err: unknown) =>
      setError(err instanceof Error ? err.message : 'Could not create the paper.'),
  });

  const handleClassroomChange = (nextId: string) => {
    setClassroomId(nextId);
    setSubjectId(classrooms.find((classroom) => classroom.id === nextId)?.subjects[0]?.id ?? '');
  };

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
          Choose the audience first, then enter questions manually or let AI read a PDF into the
          same editor.
        </p>
      </div>

      <div className="rounded-2xl border border-line bg-card p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="mb-1.5 block text-xs font-semibold text-slate-600">Paper name</span>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="e.g. Algebra revision test"
              className="w-full rounded-xl border border-line px-3 py-2.5 text-sm outline-none focus:border-forest"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-slate-600">Classroom</span>
            <select
              value={classroomId}
              onChange={(event) => handleClassroomChange(event.target.value)}
              className="w-full rounded-xl border border-line bg-card px-3 py-2.5 text-sm outline-none focus:border-forest"
            >
              <option value="">Select classroom</option>
              {classrooms.map((classroom) => (
                <option key={classroom.id} value={classroom.id}>
                  {classroom.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-slate-600">Subject</span>
            <select
              value={subjectId}
              onChange={(event) => setSubjectId(event.target.value)}
              disabled={!selectedClassroom}
              className="w-full rounded-xl border border-line bg-card px-3 py-2.5 text-sm outline-none focus:border-forest disabled:bg-paper-sunk"
            >
              <option value="">Select subject</option>
              {(selectedClassroom?.subjects ?? []).map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <button
            onClick={() => setMode('MANUAL')}
            className={`rounded-xl border p-4 text-left ${mode === 'MANUAL' ? 'border-forest bg-forest/5 ring-1 ring-forest' : 'border-line hover:bg-paper-sunk'}`}
          >
            <p className="text-sm font-bold text-ink">Enter manually</p>
            <p className="mt-1 text-xs text-slate-500">
              Start with a blank question editor and add rows as you go.
            </p>
          </button>
          <button
            onClick={() => setMode('UPLOAD')}
            className={`rounded-xl border p-4 text-left ${mode === 'UPLOAD' ? 'border-forest bg-forest/5 ring-1 ring-forest' : 'border-line hover:bg-paper-sunk'}`}
          >
            <p className="text-sm font-bold text-ink">Upload a PDF</p>
            <p className="mt-1 text-xs text-slate-500">
              AI extracts questions, answers and hints into the editable form.
            </p>
          </button>
        </div>

        {mode === 'UPLOAD' && (
          <label className="mt-4 block rounded-xl border border-dashed border-line p-4">
            <span className="mb-1 block text-xs font-semibold text-slate-600">
              Question paper PDF
            </span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              className="block w-full text-sm text-slate-600"
            />
            {file && (
              <span className="mt-2 block text-xs text-slate-500">Selected: {file.name}</span>
            )}
          </label>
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
            disabled={create.isPending || classrooms.length === 0}
            className="rounded-xl bg-forest px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {create.isPending
              ? mode === 'UPLOAD'
                ? 'Uploading and reading…'
                : 'Creating…'
              : 'Continue to editor'}
          </button>
        </div>
      </div>
    </div>
  );
}
