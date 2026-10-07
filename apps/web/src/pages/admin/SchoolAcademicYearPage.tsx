/**
 * School admin → Academic year.
 *
 * CWY publishes each year's syllabus; the school starts it when it is ready.
 * Starting copies what the school SET UP — its curriculum selection, every
 * class (same code, so next year's import names the same classes) and who
 * teaches what in it, class teachers included — and closes last year: its
 * classes are archived and their rosters end. Students are not deleted; they
 * keep their history and have no class until imported again, grade by grade.
 *
 * Last in the console's order because it reads every step above it: it is the
 * curriculum, staff and classrooms of this year that get carried into the next.
 *
 * The super admin reaches the same page under Schools → Manage, as audited
 * support — same handler, same rules.
 */
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiErrorMessage, apiGet, apiPost } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import type {
  AcademicYearStatusDTO,
  DroppedAssignmentDTO,
  StartAcademicYearResultDTO,
} from '@cwy/config/contracts';
import { Button, Card, StudentPage, StudentPageHeader } from '@/components/ds';
import { QueryState } from '@/components/admin/QueryState';

const REASON: Record<DroppedAssignmentDTO['reason'], string> = {
  subject: 'the subject is not in the new syllabus',
  unit: 'the unit is not in the new syllabus',
  staff: 'the teacher is no longer active',
};

function Count({ n, label }: { n: number; label: string }) {
  return (
    <div className="rounded-xl border border-line bg-card px-4 py-3">
      <p className="text-2xl font-bold text-forest">{n}</p>
      <p className="mt-0.5 text-xs text-ink-soft">{label}</p>
    </div>
  );
}

function Dropped({ rows }: { rows: DroppedAssignmentDTO[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="rounded-xl border border-line bg-paper-sunk px-4 py-3">
      <p className="text-xs font-semibold text-ink">
        {rows.length} teacher assignment{rows.length === 1 ? '' : 's'} will not carry over
      </p>
      <ul className="mt-1.5 space-y-0.5 text-xs text-ink-soft">
        {rows.map((row, i) => (
          <li key={i}>
            {row.teacherName} · {row.classroomName} · {row.subjectName}
            {row.unitName ? ` (${row.unitName})` : ''} — {REASON[row.reason]}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs text-ink-soft">
        Assign these again under Classrooms once the new year has started.
      </p>
    </div>
  );
}

export function SchoolAcademicYearPage() {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<StartAcademicYearResultDTO | null>(null);

  const status = useQuery({
    queryKey: ['tenant-admin', 'academic-year'],
    queryFn: () => apiGet<AcademicYearStatusDTO>('/tenant-admin/academic-year'),
  });
  const data = status.data;
  const next = data?.next ?? null;
  const preview = data?.preview ?? null;

  const start = useMutation({
    mutationFn: (academicYearId: string) =>
      apiPost<StartAcademicYearResultDTO>('/tenant-admin/academic-year/start', { academicYearId }),
    onSuccess: (result) => {
      setDone(result);
      setConfirming(false);
      setError('');
      // Every school screen reads "this year" — the classes, the curriculum,
      // the rosters all just moved.
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin'] });
    },
    onError: (err: unknown) => {
      setConfirming(false);
      setError(apiErrorMessage(err));
    },
  });

  const blocked = Boolean(preview && preview.missingCohorts.length > 0);

  return (
    <StudentPage>
      <StudentPageHeader
        title="Academic year"
        subtitle="Start CWY’s next academic year when your school is ready. Until then everything stays on the current one."
      />

      {error && <p className="text-sm text-danger">{error}</p>}

      {done && !done.alreadyStarted && (
        <Card title={`${done.academicYear.label} has started`}>
          <p className="text-sm text-ink">
            {done.classes} class{done.classes === 1 ? '' : 'es'} and {done.teacherAssignments}{' '}
            teacher assignment{done.teacherAssignments === 1 ? '' : 's'} were copied
            {done.classTeachers > 0 &&
              `, with ${done.classTeachers} class teacher${done.classTeachers === 1 ? '' : 's'}`}
            . {done.previousYear.label} is now read-only.
          </p>
          <p className="mt-2 text-sm text-ink-soft">
            Next: import this year’s students under Students, one grade at a time, using the same
            class codes as last year.
          </p>
          {done.droppedAssignments.length > 0 && (
            <div className="mt-3">
              <Dropped rows={done.droppedAssignments} />
            </div>
          )}
        </Card>
      )}

      <QueryState isPending={status.isPending} error={status.error}>
        {data && (
          <div className="flex flex-col gap-4">
            <Card title="Current year">
              <p className="text-2xl font-bold text-forest">{data.current.label}</p>
              <p className="mt-1 text-sm text-ink-soft">
                Your classes, curriculum and rosters are this year’s.
              </p>
            </Card>

            {!next ? (
              <Card title="Next year">
                <p className="text-sm text-ink-soft">
                  {data.available.length === 0
                    ? 'CWY has not published a later academic year yet. It will appear here when it does.'
                    : `CWY has opened ${data.available.map((y) => y.label).join(', ')}, but not yet for ${[
                        ...new Set(data.available.flatMap((y) => y.missingBoards)),
                      ].join(', ')}. It can be started once the syllabus is there.`}
                </p>
              </Card>
            ) : (
              <Card title={`Start ${next.label}`}>
                <p className="text-sm text-ink-soft">
                  What starting {next.label} will do, as of now:
                </p>
                {preview && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-4">
                    <Count n={preview.classes} label="classes copied forward" />
                    <Count n={preview.classTeachers} label="class teachers kept" />
                    <Count n={preview.teacherAssignments} label="teacher assignments copied" />
                    <Count n={preview.studentsToReimport} label="students to import again" />
                  </div>
                )}
                {preview && (
                  <div className="mt-3 flex flex-col gap-3">
                    <Dropped rows={preview.droppedAssignments} />
                    {blocked && (
                      <p className="rounded-xl bg-red-50 px-4 py-3 text-xs text-red-700">
                        {next.label} has no syllabus yet for {preview.missingCohorts.join(', ')},
                        which your classes run. Ask CWY to add it before starting.
                      </p>
                    )}
                  </div>
                )}

                {confirming ? (
                  <div
                    className="mt-4 rounded-xl border px-4 py-3"
                    style={{
                      borderColor: 'var(--bin-orange-border)',
                      background: 'var(--bin-orange-bg)',
                    }}
                    role="alertdialog"
                    aria-label={`Start ${next.label}?`}
                  >
                    <p
                      className="text-sm font-semibold"
                      style={{ color: 'var(--bin-orange-deep)' }}
                    >
                      Start {next.label}?
                    </p>
                    <p className="mt-1 text-sm" style={{ color: 'var(--bin-orange-deep)' }}>
                      Classes and teacher assignments copy forward. Students must be imported again
                      per grade. Last year stays read-only.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button disabled={start.isPending} onClick={() => start.mutate(next.id)}>
                        {start.isPending ? 'Starting…' : `Yes, start ${next.label}`}
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={start.isPending}
                        onClick={() => setConfirming(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4">
                    <Button disabled={blocked} onClick={() => setConfirming(true)}>
                      Start {next.label}
                    </Button>
                  </div>
                )}
              </Card>
            )}
          </div>
        )}
      </QueryState>
    </StudentPage>
  );
}
