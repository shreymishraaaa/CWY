/**
 * The Syllabus viewer (/admin/syllabus) — CWY's syllabus, read end to end.
 *
 * The Curriculum studio edits one node at a time, a column per level; this
 * reads one board · grade · year whole: every subject, its units, their topics
 * and sub-topics, in syllabus order. Read-only — a change is made in the
 * studio. Boards, grades and years come from the API, so a board or grade an
 * operator adds is here on the next fetch, with its units, without a change to
 * this page.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type {
  AcademicYearDTO,
  Board,
  Grade,
  SyllabusDTO,
  SyllabusSubjectDTO,
  SyllabusUnitDTO,
} from '@cwy/config/contracts';
import { apiGet } from '@/lib/api';
import { filterSyllabus, syllabusTotals } from '@/lib/syllabusOutline';
import { useCurriculumLevels } from '@/hooks/useCurriculumLevels';
import {
  Button,
  Card,
  Field,
  Input,
  Select,
  StudentPage,
  StudentPageHeader,
} from '@/components/ds';
import { AdminBlock } from '@/components/admin/AdminBlocks';
import { QueryState } from '@/components/admin/QueryState';

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

export function PlatformSyllabusPage() {
  const levels = useCurriculumLevels();
  const years = useQuery({
    queryKey: ['curriculum', 'years'],
    queryFn: () => apiGet<AcademicYearDTO[]>('/curriculum/years'),
  });

  const [picked, setPicked] = useState<{ board?: Board; grade?: Grade; yearId?: string }>({});
  const [search, setSearch] = useState('');
  // Expand all / Collapse all re-mount every unit with that state; a unit
  // opened or closed by hand afterwards keeps what the operator did.
  const [units, setUnits] = useState<{ open: boolean; round: number }>({ open: true, round: 0 });

  // Until something is picked: the first board · grade CWY has a syllabus for,
  // in the current year — derived, so no effect has to set it.
  const firstTaught = levels.data?.cohorts[0];
  const board = picked.board ?? firstTaught?.board ?? levels.data?.boards[0]?.code ?? null;
  const grade = picked.grade ?? firstTaught?.grade ?? levels.data?.grades[0]?.code ?? null;
  const yearId = picked.yearId ?? years.data?.find((year) => year.isActive)?.id ?? null;

  const syllabus = useQuery({
    queryKey: ['curriculum', 'syllabus', board, grade, yearId],
    enabled: Boolean(board && grade && yearId),
    queryFn: () =>
      apiGet<SyllabusDTO>(
        `/curriculum/syllabus?board=${board}&grade=${grade}&academicYearId=${yearId}`,
      ),
  });

  const subjects = useMemo(() => syllabus.data?.subjects ?? [], [syllabus.data]);
  const shown = useMemo(() => filterSyllabus(subjects, search), [subjects, search]);
  // A unit's number is its place in the whole subject, so a search that shows
  // only Algebra still calls it Unit 2.
  const unitNumber = useMemo(
    () => new Map(subjects.flatMap((subject) => subject.units.map((unit, i) => [unit.id, i + 1]))),
    [subjects],
  );
  const totals = syllabusTotals(shown);
  const searching = search.trim() !== '';

  return (
    <StudentPage>
      <StudentPageHeader
        title="Syllabus"
        subtitle="One board and grade, subject by subject, unit by unit, down to the sub-topic — the order students meet it in."
        action={
          <Link to="/admin/curriculum" className="text-sm font-semibold text-forest">
            Edit in Curriculum ↗
          </Link>
        }
      />

      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Board">
            {({ id }) => (
              <Select
                id={id}
                value={board ?? ''}
                onChange={(event) => setPicked((p) => ({ ...p, board: event.target.value }))}
              >
                {(levels.data?.boards ?? []).map((row) => (
                  <option key={row.code} value={row.code}>
                    {row.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Grade">
            {({ id }) => (
              <Select
                id={id}
                value={grade ?? ''}
                onChange={(event) => setPicked((p) => ({ ...p, grade: event.target.value }))}
              >
                {(levels.data?.grades ?? []).map((row) => (
                  <option key={row.code} value={row.code}>
                    {row.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Academic year">
            {({ id }) => (
              <Select
                id={id}
                value={yearId ?? ''}
                onChange={(event) => setPicked((p) => ({ ...p, yearId: event.target.value }))}
              >
                {(years.data ?? []).map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.label}
                    {year.isActive ? ' · current' : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Search">
            {({ id }) => (
              <Input
                id={id}
                type="search"
                value={search}
                placeholder="A unit, topic or sub-topic"
                onChange={(event) => setSearch(event.target.value)}
              />
            )}
          </Field>
        </div>
      </Card>

      <QueryState
        // `isLoading`, not `isPending`, for the syllabus: with no board or grade
        // to ask for it never runs, and the empty state should say so.
        isPending={levels.isPending || years.isPending || syllabus.isLoading}
        error={levels.error ?? years.error ?? syllabus.error}
      >
        <section
          aria-label={searching ? 'What the search found' : 'What this syllabus holds'}
          className="grid grid-cols-2 gap-3 lg:grid-cols-4"
        >
          <AdminBlock
            label="Subjects"
            value={totals.subjects}
            detail={searching ? 'With a match' : 'In this board and grade'}
            tone="GREEN"
          />
          <AdminBlock
            label="Units"
            value={totals.units}
            detail="Between subject and topic"
            tone="PURPLE"
          />
          <AdminBlock
            label="Topics"
            value={totals.topics}
            detail="Chapters, as schools say"
            tone="BLUE"
          />
          <AdminBlock
            label="Sub-topics"
            value={totals.subtopics}
            detail="What questions are filed under"
            tone="ORANGE"
          />
        </section>

        {subjects.length === 0 ? (
          <Card>
            <p className="text-sm text-ink-soft">
              No syllabus for this board and grade in{' '}
              {syllabus.data?.academicYear.label ?? 'this year'} yet. Subjects, units and topics are
              added in{' '}
              <Link to="/admin/curriculum" className="font-semibold text-forest">
                Curriculum
              </Link>
              .
            </p>
          </Card>
        ) : shown.length === 0 ? (
          <Card>
            <p className="text-sm text-ink-soft">
              Nothing in this syllabus is called “{search.trim()}”.
            </p>
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-fs-11 font-bold uppercase tracking-widest text-ink-soft">
                Jump to
              </span>
              {shown.map((subject) => (
                <button
                  key={subject.id}
                  type="button"
                  onClick={() =>
                    document
                      .getElementById(`syllabus-${subject.id}`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                  className="rounded-full border border-line bg-card px-3 py-1 text-xs font-semibold text-forest hover:border-forest"
                >
                  {subject.name}
                </button>
              ))}
              {!searching && (
                <span className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setUnits((u) => ({ open: true, round: u.round + 1 }))}
                  >
                    Expand all
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setUnits((u) => ({ open: false, round: u.round + 1 }))}
                  >
                    Collapse all
                  </Button>
                </span>
              )}
            </div>

            {shown.map((subject) => (
              <SubjectOutline
                key={subject.id}
                subject={subject}
                unitNumber={unitNumber}
                // A search shows its matches open; otherwise the last expand or
                // collapse decides, and the key re-mounts each unit to apply it.
                open={searching || units.open}
                round={searching ? `search:${search}` : `round:${units.round}`}
              />
            ))}
          </>
        )}
      </QueryState>
    </StudentPage>
  );
}

function SubjectOutline({
  subject,
  unitNumber,
  open,
  round,
}: {
  subject: SyllabusSubjectDTO;
  unitNumber: ReadonlyMap<string, number>;
  open: boolean;
  round: string;
}) {
  const { units, topics, subtopics } = syllabusTotals([subject]);
  return (
    <Card
      id={`syllabus-${subject.id}`}
      title={subject.name}
      hint={`${plural(units, 'unit')} · ${plural(topics, 'topic')} · ${plural(subtopics, 'sub-topic')}`}
      style={{ scrollMarginTop: '1rem' }}
    >
      {subject.units.length === 0 ? (
        <p className="text-sm text-ink-soft">No units yet.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {subject.units.map((unit, index) => (
            <li key={`${unit.id}:${round}`}>
              <UnitOutline
                unit={unit}
                position={unitNumber.get(unit.id) ?? index + 1}
                open={open}
              />
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function UnitOutline({
  unit,
  position,
  open,
}: {
  unit: SyllabusUnitDTO;
  position: number;
  open: boolean;
}) {
  return (
    <details open={open} className="group rounded-xl border border-line bg-paper">
      <summary className="flex cursor-pointer list-none items-baseline gap-3 px-3.5 py-2.5">
        <span
          aria-hidden="true"
          className="w-3 flex-none text-xs text-ink-soft transition-transform duration-150 group-open:rotate-90"
        >
          ›
        </span>
        <span className="text-fs-11 font-bold uppercase tracking-widest text-ink-soft">
          Unit {position}
        </span>
        <span className="min-w-0 flex-1 text-sm font-bold text-forest">{unit.name}</span>
        <span className="flex-none text-xs text-ink-soft">
          {plural(unit.topics.length, 'topic')}
        </span>
      </summary>
      {unit.topics.length === 0 ? (
        <p className="px-3.5 pb-3 pl-9 text-sm text-ink-soft">No topics yet.</p>
      ) : (
        <ol className="flex flex-col gap-2.5 px-3.5 pb-3.5 pl-9">
          {unit.topics.map((topic) => (
            <li key={topic.id} className="border-t border-line pt-2.5 first:border-t-0 first:pt-0">
              <p className="text-sm font-semibold text-ink">{topic.name}</p>
              {topic.subtopics.length === 0 ? (
                <p className="mt-0.5 text-xs text-ink-soft">No sub-topics yet.</p>
              ) : (
                <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
                  {topic.subtopics.map((subtopic) => (
                    <li key={subtopic.id}>{subtopic.name}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}
