// Past records (/teacher/past-records): the teacher's former students.
//
// When a student moves to another class or section, or a class's year ends,
// the student starts afresh — they no longer see that class's papers. Its
// teachers keep them: every sitting of a paper set for the class, with its
// marks and buckets, found here by name or admission number. Nothing is ever
// deleted; this is where the old class's record is read from.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PastRecordsDTO } from '@cwy/config/contracts';
import { apiGet } from '@/lib/api';
import {
  BinPill,
  Card,
  Field,
  Input,
  Select,
  StudentPage,
  StudentPageHeader,
  type DsBin,
} from '@/components/ds';
import { QueryState } from '@/components/admin/QueryState';
import { BIN_ORDER } from '@/lib/bins';

const formatDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—';

const marks = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

export function TeacherPastRecordsPage() {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [classroomId, setClassroomId] = useState('');
  // Debounced, so a name typed letter by letter is one request. Local state
  // only — no write happens in this effect.
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const records = useQuery({
    queryKey: ['teacher-past-records', q, classroomId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (classroomId) params.set('classroomId', classroomId);
      return apiGet<PastRecordsDTO>(`/teacher/past-records?${params.toString()}`);
    },
    placeholderData: (previous) => previous,
  });
  const data = records.data;

  return (
    <StudentPage>
      <StudentPageHeader
        title="Past records"
        subtitle="Students who have moved on from your classes — another class or section, or a year that has ended — and what they sat with you. Nothing is ever deleted."
      />

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Search" className="min-w-[220px] flex-[2]">
          {({ id }) => (
            <Input
              id={id}
              type="search"
              value={search}
              maxLength={80}
              placeholder="Name or admission number"
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
        </Field>
        <Field label="Class" className="min-w-[200px] flex-1">
          {({ id }) => (
            <Select id={id} value={classroomId} onChange={(e) => setClassroomId(e.target.value)}>
              <option value="">All your past classes</option>
              {data?.classrooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                  {room.yearLabel ? ` · ${room.yearLabel}` : ''}
                  {room.archived ? ' · year ended' : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <QueryState
        isPending={records.isPending}
        error={records.error}
        isEmpty={data?.students.length === 0}
        empty={
          <p className="text-sm text-ink-soft">
            {q || classroomId
              ? 'No former students match. Check the spelling, or choose another class.'
              : 'No student has moved on from your classes yet. When one does, their record with you appears here.'}
          </p>
        }
      >
        {data?.truncated && (
          <p className="text-xs text-ink-soft">
            Showing the first {data.students.length} — search by name or admission number to find
            the rest.
          </p>
        )}
        <div className="flex flex-col gap-3">
          {data?.students.map((student) => (
            <Card key={student.userId} padding="14px 16px">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-sm font-bold text-ink">{student.name}</span>
                {student.admissionNumber && (
                  <code
                    data-numeric=""
                    className="rounded bg-slate-100 px-1.5 py-0.5 text-fs-11 font-semibold text-ink-soft"
                  >
                    {student.admissionNumber}
                  </code>
                )}
              </div>

              {student.classes.map((place) => (
                <div key={place.classroomId} className="mt-3">
                  <p className="text-xs font-semibold text-ink-soft">
                    {place.classroomName}
                    {place.yearLabel && ` · ${place.yearLabel}`} ·{' '}
                    {place.leftAt
                      ? `${formatDate(place.enrolledAt)} to ${formatDate(place.leftAt)}`
                      : 'until the year ended'}
                  </p>
                  {place.sittings.length === 0 ? (
                    <p className="mt-1 text-xs text-ink-faint">No papers sat in this class.</p>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table
                        className="mt-1.5 w-full text-sm"
                        style={{ borderCollapse: 'collapse' }}
                      >
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-default)' }}>
                            <th className="py-1.5 pr-3 text-left font-semibold">Paper</th>
                            <th className="py-1.5 pr-3 text-left font-semibold">Sat on</th>
                            <th className="py-1.5 pr-3 text-left font-semibold">Marks</th>
                            <th className="py-1.5 text-left font-semibold">Buckets</th>
                          </tr>
                        </thead>
                        <tbody>
                          {place.sittings.map((sitting) => (
                            <tr
                              key={sitting.studentPaperId}
                              style={{ borderBottom: '1px solid var(--border-subtle)' }}
                            >
                              <td className="py-1.5 pr-3">{sitting.paperTitle}</td>
                              <td className="py-1.5 pr-3" data-numeric="">
                                {sitting.status === 'submitted'
                                  ? formatDate(sitting.submittedAt)
                                  : 'Not submitted'}
                              </td>
                              <td className="py-1.5 pr-3 font-semibold" data-numeric="">
                                {marks(sitting.earnedMarks)} / {marks(sitting.totalMarks)}
                              </td>
                              <td className="py-1.5">
                                <div className="flex flex-wrap gap-1">
                                  {BIN_ORDER.filter((bin) => sitting.bins[bin] > 0).map((bin) => (
                                    <BinPill key={bin} bin={bin.toLowerCase() as DsBin}>
                                      {sitting.bins[bin]}
                                    </BinPill>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))}
            </Card>
          ))}
        </div>
      </QueryState>
    </StudentPage>
  );
}

export default TeacherPastRecordsPage;
