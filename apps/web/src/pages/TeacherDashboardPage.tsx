// (6) Teacher dashboard.
//
// The classroom selector is the context for everything else: a paper is set FOR
// a class, in a subject the teacher holds there, and board and grade are read
// from the class rather than chosen separately — picking a cohort that did not
// match the class you are teaching was a way to produce a paper nobody could
// sit. The question list is shown Pink-first (action-oriented).
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, uploadToS3 } from '@/lib/api';
import { decodeClaims } from '@/lib/auth';
import type {
  Board,
  Grade,
  HomeworkPreview,
  TeacherClassroomDTO,
  TeacherOverview,
  TeacherPaperListItem,
} from '@/types';
import { ClassStatsBar } from '@/components/teacher/ClassStatsBar';
import { QuestionAnalysisCard } from '@/components/teacher/QuestionAnalysisCard';
import { PeerPairingTable } from '@/components/teacher/PeerPairingTable';
import { HomeworkPreviewTable } from '@/components/teacher/HomeworkPreviewTable';
import { CustomPaperPanel } from '@/components/teacher/CustomPaperPanel';
import { StudentResultsTable } from '@/components/teacher/StudentResultsTable';
import { Select } from '@/components/ds';

const GRADE_LABEL: Record<Grade, string> = { TEN: '10', TWELVE: '12' };
type Panel = 'none' | 'peers' | 'homework' | 'minitest' | 'custom' | 'students';

export function TeacherDashboardPage() {
  const claims = useMemo(() => decodeClaims(), []);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { paperId } = useParams();

  const [classroomId, setClassroomId] = useState('');
  const [panel, setPanel] = useState<Panel>('none');
  // Dismissible "no subject in this class" banner. Keyed by classroom, because
  // a teacher can hold Mathematics in 10-A and nothing in 10-B — dismissing it
  // once must not hide a different class's warning.
  const [subjectBannerDismissed, setSubjectBannerDismissed] = useState<string | null>(null);
  const [previews, setPreviews] = useState<HomeworkPreview[] | null>(null);
  const [miniSubtopics, setMiniSubtopics] = useState<Set<string>>(new Set());
  const [miniCount, setMiniCount] = useState(3);

  const classroomsQuery = useQuery({
    queryKey: ['teacher-classrooms'],
    queryFn: () => apiGet<TeacherClassroomDTO[]>('/teacher/classrooms'),
  });

  // The first of the teacher's own classes until they choose another. Board and
  // grade follow from it — they are the class's, not a separate choice.
  const classrooms = classroomsQuery.data ?? [];
  const classroom = classrooms.find((row) => row.id === classroomId) ?? classrooms[0] ?? null;
  const board: Board = classroom?.board ?? claims?.board ?? 'CBSE';
  const grade: Grade = classroom?.grade ?? claims?.grade ?? 'TEN';

  const papersQuery = useQuery({
    queryKey: ['teacher-papers', board, grade],
    queryFn: () => apiGet<TeacherPaperListItem[]>(`/teacher/papers?board=${board}&grade=${grade}`),
  });

  const overviewQuery = useQuery({
    queryKey: ['teacher-overview', paperId],
    enabled: Boolean(paperId),
    queryFn: () => apiGet<TeacherOverview>(`/teacher/papers/${paperId}/overview`),
    refetchInterval: 5 * 60 * 1000,
  });

  // Auto-select the first paper for this board+grade if none chosen.
  useEffect(() => {
    if (!paperId && papersQuery.data?.length) {
      navigate(`/teacher/papers/${papersQuery.data[0].id}`, { replace: true });
    }
  }, [paperId, papersQuery.data, navigate]);

  const homeworkGen = useMutation({
    mutationFn: () => apiPost<HomeworkPreview[]>('/teacher/homework/generate', { paperId }),
    onSuccess: (data) => {
      setPreviews(data);
      setPanel('homework');
    },
  });

  const miniTest = useMutation({
    mutationFn: () =>
      apiPost('/teacher/mini-tests', {
        paperId,
        subtopicIds: [...miniSubtopics],
        questionCount: miniCount,
      }),
    onSuccess: () => {
      setMiniSubtopics(new Set());
      setPanel('none');
    },
  });

  const [uploading, setUploading] = useState(false);
  const [customPaperId, setCustomPaperId] = useState<string | null>(null);
  // Presigned upload: the PDF goes straight to S3 and the worker fetches, parses
  // and solves it. Previously this multiparted the file through the API, which
  // then parsed it in-process — file bytes no longer pass through Express at all.
  const handleUploadCustomPaper = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        throw new Error('Only PDF files are supported.');
      }

      const { uploadUrl, s3Key } = await apiPost<{ uploadUrl: string; s3Key: string }>(
        '/uploads/paper-presign',
        { fileName: file.name, contentType: 'application/pdf', sizeBytes: file.size },
      );

      await uploadToS3(uploadUrl, file, 'application/pdf');

      if (!classroom) throw new Error('Choose a class before uploading a paper.');
      const subject = classroom.subjects[0];
      if (!subject) {
        throw new Error('You are not assigned a subject in this class yet.');
      }

      const { customPaperId: newId } = await apiPost<{ customPaperId: string; status: string }>(
        '/teacher/custom-upload',
        {
          title: file.name.replace(/\.pdf$/i, ''),
          s3Key,
          fileName: file.name,
          classroomId: classroom.id,
          subjectId: subject.id,
        },
      );

      // Open the assessment panel on the new paper; it polls until the AI is done.
      setCustomPaperId(newId);
      setPanel('custom');
      queryClient.invalidateQueries({ queryKey: ['custom-papers'] });
    } catch (err) {
      alert(`Upload failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const overview = overviewQuery.data;

  // Pink-first ordering: most struggling questions on top.
  const sortedStats = useMemo(() => {
    if (!overview) return [];
    return [...overview.questionStats].sort(
      (a, b) =>
        b.binCounts.PINK * 2 + b.binCounts.ORANGE - (a.binCounts.PINK * 2 + a.binCounts.ORANGE),
    );
  }, [overview]);

  const actionByQuestion = useMemo(() => {
    const m = new Map<string, TeacherOverview['recommendedActions'][number]>();
    overview?.recommendedActions.forEach((a) => m.set(a.questionId, a));
    return m;
  }, [overview]);

  const subtopics = useMemo(() => {
    const m = new Map<string, string>();
    overview?.questionStats.forEach((q) => m.set(q.subtopicId, q.subtopicName));
    return [...m.entries()];
  }, [overview]);

  const ageMinutes = overview ? (Date.now() - new Date(overview.computedAt).getTime()) / 60000 : 0;

  return (
    <div className="min-h-full bg-slate-50">
      {/* Top nav: class/section selector */}
      <div className="sticky top-0 z-30 border-b border-slate-200 bg-card/95 px-4 py-2 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-2 text-base font-bold text-ink">Teacher</h1>
          <Select
            controlSize="sm"
            value={classroom?.id ?? ''}
            onChange={(e) => setClassroomId(e.target.value)}
            style={{ width: 'auto', minWidth: '9rem' }}
          >
            <option value="" disabled>
              {classrooms.length === 0 ? 'No classes yet' : 'Select a class…'}
            </option>
            {classrooms.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </Select>
          <Select
            controlSize="sm"
            value={paperId ?? ''}
            onChange={(e) => e.target.value && navigate(`/teacher/papers/${e.target.value}`)}
            style={{ width: 'auto', minWidth: '10rem' }}
          >
            <option value="" disabled>
              Select a paper…
            </option>
            {(papersQuery.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </Select>

          <label className="ml-2 cursor-pointer rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-slate-800">
            {uploading ? 'Uploading...' : '+ Upload Paper'}
            <input
              type="file"
              className="hidden"
              accept="application/pdf,.pdf"
              disabled={uploading || !classroom}
              onChange={handleUploadCustomPaper}
            />
          </label>

          <button
            onClick={() => setPanel((p) => (p === 'custom' ? 'none' : 'custom'))}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
              panel === 'custom'
                ? 'bg-forest/10 text-forest ring-1 ring-forest/30'
                : 'text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            AI Answers
          </button>

          <span className="ml-auto rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
            {classroom?.subjects.length
              ? `${classroom.subjects.map((s) => s.name).join(', ')} · `
              : ''}
            Grade {GRADE_LABEL[grade]} · {board}
          </span>
        </div>
      </div>

      <main className="mx-auto max-w-5xl space-y-4 px-4 py-4">
        {/* No subject HERE: uploads are blocked for this class until the school
            admin gives the teacher a subject in it. Read from the server's own
            answer to "what may I set a paper for", not from the session's
            cached claims — those are five minutes stale and school-wide, and a
            teacher's scope is per classroom. */}
        {classroom && classroom.subjects.length === 0 && subjectBannerDismissed !== classroom.id && (
          <div className="flex items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
            <p className="text-sm text-amber-800">
              <span className="font-semibold">
                You don't take a subject in {classroom.name}.
              </span>{' '}
              You can view this class's existing data, but uploading or publishing a paper for it is
              disabled. Ask your school admin to assign you a subject in this class under{' '}
              <span className="font-medium">Classrooms</span>.
            </p>
            <button
              onClick={() => setSubjectBannerDismissed(classroom.id)}
              className="shrink-0 text-xs font-semibold text-amber-700 hover:text-amber-900"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Assessment view: uploaded papers solved by AI (independent of analytics). */}
        {panel === 'custom' && (
          <CustomPaperPanel selectedId={customPaperId} onSelect={setCustomPaperId} />
        )}

        {!paperId ? (
          <p className="py-10 text-center text-slate-500">
            Select a paper to view class analytics.
          </p>
        ) : overviewQuery.isLoading ? (
          <div className="h-24 animate-pulse rounded-2xl bg-slate-200" />
        ) : !overview ? (
          <p className="py-10 text-center text-slate-500">Couldn't load this paper's overview.</p>
        ) : (
          <>
            <ClassStatsBar
              overview={overview}
              ageMinutes={ageMinutes}
              onRefresh={() => overviewQuery.refetch()}
            />

            {/* Actions panel */}
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setPanel('peers')}
                className="rounded-xl bg-card px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
              >
                Generate Peer Pairs
              </button>
              <button
                onClick={() => homeworkGen.mutate()}
                disabled={homeworkGen.isPending}
                className="rounded-xl bg-card px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
              >
                {homeworkGen.isPending ? 'Generating…' : 'Auto-generate Homework'}
              </button>
              <button
                onClick={() => setPanel('minitest')}
                className="rounded-xl bg-card px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
              >
                Create Mini Test
              </button>
              <button
                onClick={() => setPanel((p) => (p === 'students' ? 'none' : 'students'))}
                className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                  panel === 'students'
                    ? 'bg-forest/10 text-forest ring-1 ring-forest/30'
                    : 'bg-card text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                Student results
              </button>
            </div>

            {panel === 'students' && <StudentResultsTable paperId={paperId} />}
            {panel === 'peers' && <PeerPairingTable paperId={paperId} />}
            {panel === 'homework' && previews && <HomeworkPreviewTable previews={previews} />}
            {panel === 'minitest' && (
              <div className="rounded-2xl border border-slate-200 bg-card p-4">
                <h3 className="mb-2 text-sm font-semibold text-ink">Create mini test</h3>
                <div className="mb-3 space-y-1">
                  {subtopics.map(([id, name]) => (
                    <label key={id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={miniSubtopics.has(id)}
                        onChange={(e) =>
                          setMiniSubtopics((s) => {
                            const next = new Set(s);
                            if (e.target.checked) next.add(id);
                            else next.delete(id);
                            return next;
                          })
                        }
                      />
                      {name}
                    </label>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-sm text-slate-600">Questions:</label>
                  <select
                    value={miniCount}
                    onChange={(e) => setMiniCount(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 px-2 py-1 text-sm"
                  >
                    {[3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => miniTest.mutate()}
                    disabled={miniSubtopics.size === 0 || miniTest.isPending}
                    className="ml-auto rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
                  >
                    {miniTest.isPending ? 'Creating…' : miniTest.isSuccess ? 'Created ✓' : 'Create'}
                  </button>
                </div>
              </div>
            )}

            {/* Question list (Pink-first) */}
            <div className="space-y-3">
              {sortedStats.map((stat, i) => (
                <QuestionAnalysisCard
                  key={stat.questionId}
                  stat={stat}
                  index={i}
                  action={actionByQuestion.get(stat.questionId)}
                />
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
