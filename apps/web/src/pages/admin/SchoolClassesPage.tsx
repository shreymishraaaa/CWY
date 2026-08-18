/**
 * School admin → Classes.
 *
 * Classroom enrolment is what makes a student a teacher's student — this screen
 * is therefore the one that grants teachers their access. It replaced inferring
 * the relationship from paper history, which granted access the school never
 * gave and withheld access it did.
 */
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPost, apiPut } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { BOARDS, GRADES, GRADE_LABEL, MEMBERSHIP_ROLE_LABEL } from '@cwy/config/contracts';
import type { Board, Grade, MembershipRole } from '@cwy/config/contracts';
import { Button, Card, Field, Input, Select, StudentPage, StudentPageHeader } from '@/components/ds';
import { QueryState } from '@/components/admin/QueryState';

interface ClassroomRow {
  id: string;
  name: string;
  board: Board;
  grade: Grade;
  section: string | null;
  academicYear: string | null;
  studentCount: number;
  teachers: { membershipId: string; name: string; assignmentType: string }[];
}

interface StaffRow {
  membershipId: string;
  name: string;
  role: MembershipRole;
  status: string;
}

interface StudentRow {
  membershipId: string;
  name: string;
  board: Board | null;
  grade: Grade | null;
  loginId: string | null;
  classrooms: { id: string; name: string }[];
}

export function SchoolClassesPage() {
  const classrooms = useQuery({
    queryKey: ['tenant-admin', 'classrooms'],
    queryFn: () => apiGet<ClassroomRow[]>('/tenant-admin/classrooms'),
  });
  const staff = useQuery({
    queryKey: ['tenant-admin', 'staff'],
    queryFn: () => apiGet<StaffRow[]>('/tenant-admin/staff'),
  });
  const students = useQuery({
    queryKey: ['tenant-admin', 'students'],
    queryFn: () => apiGet<StudentRow[]>('/tenant-admin/students'),
  });

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [board, setBoard] = useState<Board>('CBSE');
  const [grade, setGrade] = useState<Grade>('TEN');
  const [section, setSection] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  const createClassroom = useMutation({
    mutationFn: () =>
      apiPost<ClassroomRow>('/tenant-admin/classrooms', {
        name: name.trim(),
        board,
        grade,
        ...(section.trim() ? { section: section.trim() } : {}),
        ...(academicYear.trim() ? { academicYear: academicYear.trim() } : {}),
      }),
    onSuccess: () => {
      setShowForm(false);
      setName('');
      setSection('');
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'classrooms'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const setTeachers = useMutation({
    mutationFn: ({ classroomId, membershipIds }: { classroomId: string; membershipIds: string[] }) =>
      apiPut(`/tenant-admin/classrooms/${classroomId}/teachers`, {
        membershipIds,
        assignmentType: 'SUBJECT_TEACHER',
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'classrooms'] }),
    onError: (err: Error) => setError(err.message),
  });

  const enroll = useMutation({
    mutationFn: ({ classroomId, membershipIds }: { classroomId: string; membershipIds: string[] }) =>
      apiPost(`/tenant-admin/classrooms/${classroomId}/enroll`, { membershipIds }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'classrooms'] });
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'students'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const teachingStaff = (staff.data ?? []).filter(
    (member) =>
      member.status === 'ACTIVE' && (member.role === 'TEACHER' || member.role === 'COUNSELLOR'),
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (name.trim()) createClassroom.mutate();
  };

  return (
    <StudentPage>
      <StudentPageHeader
        title="Classes"
        subtitle="Assign teachers and enrol students. A teacher sees only the students in their own classes."
        action={
          <Button onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Cancel' : 'Add a class'}
          </Button>
        }
      />

      {error && <p className="text-sm text-danger">{error}</p>}

      {showForm && (
        <Card title="Add a class">
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
            <div className="flex flex-wrap gap-3">
              <Field label="Class name" className="min-w-[200px] flex-1" required>
                {({ id }) => (
                  <Input
                    id={id}
                    autoFocus
                    value={name}
                    maxLength={80}
                    placeholder="10-A Mathematics"
                    onChange={(e) => setName(e.target.value)}
                  />
                )}
              </Field>
              <Field label="Academic year" className="min-w-[140px] flex-1">
                {({ id }) => (
                  <Input
                    id={id}
                    value={academicYear}
                    maxLength={20}
                    placeholder="2026-27"
                    onChange={(e) => setAcademicYear(e.target.value)}
                  />
                )}
              </Field>
            </div>
            <div className="flex flex-wrap gap-3">
              <Field label="Board" className="min-w-[130px] flex-1">
                {({ id }) => (
                  <Select id={id} value={board} onChange={(e) => setBoard(e.target.value as Board)}>
                    {BOARDS.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Grade" className="min-w-[130px] flex-1">
                {({ id }) => (
                  <Select id={id} value={grade} onChange={(e) => setGrade(e.target.value as Grade)}>
                    {GRADES.map((value) => (
                      <option key={value} value={value}>
                        Grade {GRADE_LABEL[value]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Section" className="min-w-[110px] flex-1">
                {({ id }) => (
                  <Input
                    id={id}
                    value={section}
                    maxLength={20}
                    placeholder="A"
                    onChange={(e) => setSection(e.target.value)}
                  />
                )}
              </Field>
            </div>
            <div>
              <Button type="submit" disabled={createClassroom.isPending}>
                {createClassroom.isPending ? 'Creating…' : 'Create class'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <QueryState
        isPending={classrooms.isPending}
        error={classrooms.error}
        isEmpty={classrooms.data?.length === 0}
        empty={
          <p className="text-sm text-ink-soft">
            No classes yet. Create one, then assign a teacher and enrol students — that is what
            gives a teacher access to their students&rsquo; work.
          </p>
        }
      >
      <div className="flex flex-col gap-2.5">
        {classrooms.data?.map((classroom) => {
          const isOpen = expanded === classroom.id;
          const assigned = new Set(classroom.teachers.map((t) => t.membershipId));
          // Students in the same cohort who are not already enrolled here.
          const candidates = (students.data ?? []).filter(
            (student) =>
              student.board === classroom.board &&
              student.grade === classroom.grade &&
              !student.classrooms.some((c) => c.id === classroom.id),
          );

          return (
            <Card key={classroom.id} padding="14px 16px">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-base font-bold text-forest">{classroom.name}</h3>
                  <p className="mt-0.5 text-xs text-ink-soft">
                    {classroom.board} · Grade {GRADE_LABEL[classroom.grade]}
                    {classroom.section && ` · Section ${classroom.section}`}
                    {classroom.academicYear && ` · ${classroom.academicYear}`} ·{' '}
                    {classroom.studentCount} students
                    {classroom.teachers.length > 0 &&
                      ` · ${classroom.teachers.map((t) => t.name).join(', ')}`}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => setExpanded(isOpen ? null : classroom.id)}
                >
                  {isOpen ? 'Close' : 'Manage'}
                </Button>
              </div>

              {isOpen && (
                <div className="mt-4 flex flex-col gap-4 border-t border-line pt-4">
                  <div>
                    <h4 className="mb-2 text-sm font-semibold text-ink">Teachers</h4>
                    <div className="flex flex-wrap gap-2">
                      {teachingStaff.length === 0 && (
                        <p className="text-sm text-ink-soft">
                          No teachers yet — add them under Staff first.
                        </p>
                      )}
                      {teachingStaff.map((member) => {
                        const on = assigned.has(member.membershipId);
                        return (
                          <button
                            key={member.membershipId}
                            type="button"
                            disabled={setTeachers.isPending}
                            onClick={() => {
                              const next = on
                                ? [...assigned].filter((id) => id !== member.membershipId)
                                : [...assigned, member.membershipId];
                              setError('');
                              setTeachers.mutate({
                                classroomId: classroom.id,
                                membershipIds: next,
                              });
                            }}
                            style={{
                              padding: '5px 11px',
                              borderRadius: 999,
                              fontSize: 12.5,
                              fontWeight: 600,
                              cursor: 'pointer',
                              border: `1px solid ${on ? 'var(--bin-blue-border)' : 'var(--border-default)'}`,
                              background: on ? 'var(--bin-blue-bg)' : 'var(--surface-card)',
                              color: on ? 'var(--bin-blue-deep)' : 'var(--text-hint)',
                            }}
                          >
                            {on ? '✓ ' : ''}
                            {member.name}
                            <span style={{ opacity: 0.6, fontWeight: 500 }}>
                              {' '}
                              · {MEMBERSHIP_ROLE_LABEL[member.role]}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <h4 className="mb-2 text-sm font-semibold text-ink">
                      Enrol students ({candidates.length} available in this cohort)
                    </h4>
                    {candidates.length === 0 ? (
                      <p className="text-sm text-ink-soft">
                        Every {classroom.board} Grade {GRADE_LABEL[classroom.grade]} student is
                        already in this class.
                      </p>
                    ) : (
                      <>
                        <div className="flex flex-wrap gap-2">
                          {candidates.slice(0, 40).map((student) => (
                            <button
                              key={student.membershipId}
                              type="button"
                              disabled={enroll.isPending}
                              onClick={() => {
                                setError('');
                                enroll.mutate({
                                  classroomId: classroom.id,
                                  membershipIds: [student.membershipId],
                                });
                              }}
                              style={{
                                padding: '5px 11px',
                                borderRadius: 999,
                                fontSize: 12.5,
                                fontWeight: 600,
                                cursor: 'pointer',
                                border: '1px solid var(--border-default)',
                                background: 'var(--surface-card)',
                                color: 'var(--text-body)',
                              }}
                            >
                              + {student.name}
                            </button>
                          ))}
                        </div>
                        <div className="mt-3">
                          <Button
                            variant="secondary"
                            disabled={enroll.isPending}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Enrol all ${candidates.length} ${classroom.board} Grade ${GRADE_LABEL[classroom.grade]} students into ${classroom.name}?`,
                                )
                              ) {
                                setError('');
                                enroll.mutate({
                                  classroomId: classroom.id,
                                  membershipIds: candidates.map((s) => s.membershipId),
                                });
                              }
                            }}
                          >
                            Enrol all {candidates.length}
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </Card>
          );
        })}
      </div>
      </QueryState>
    </StudentPage>
  );
}
