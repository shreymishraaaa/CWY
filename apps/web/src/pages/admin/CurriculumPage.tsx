/**
 * Curriculum — the same screen in two modes, because it is the same tree.
 *
 * At the root domain a platform operator AUTHORS it: add a subject, a unit, a
 * chapter, a subtopic; rename any of them; open next academic year by cloning
 * this one. At a school URL an admin SELECTS from it: tick the boards, grades
 * and chapters the school actually runs. Those are different verbs guarded by
 * different capabilities, and the server enforces the difference — this file
 * only decides which controls to draw.
 *
 * Board and grade are shown as fixed lists rather than editable ones because
 * they are the MVP scope boundary: the database column type is an enum, so
 * offering an "add a board" button would promise something the schema refuses.
 * When that opens up, this column gains the same footer as the others.
 */
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost, apiPut } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { GRADE_LABEL } from '@cwy/config/contracts';
import type {
  AcademicYearDTO,
  Board,
  ChapterDTO,
  CurriculumLevel,
  CurriculumSelectionDTO,
  CurriculumSubjectDTO,
  CurriculumTreeDTO,
  Grade,
  SubTopicDTO,
  UnitDTO,
} from '@cwy/config/contracts';
import { Button, Card, Input, StudentPage, StudentPageHeader } from '@/components/ds';
import { FinderColumn, type FinderItem } from '@/components/admin/FinderColumn';
import { QueryState } from '@/components/admin/QueryState';
import { useClaims } from '@/hooks/useSession';
import { isFirstParty } from '@/lib/tenant';

const cohortKey = (board: Board, grade: Grade) => `${board}:${grade}`;

export function CurriculumPage() {
  const claims = useClaims();
  // Authoring is the platform's job at the root domain. The same operator
  // visiting a school URL is there to support that school, not to edit CWY's
  // syllabus from inside it.
  const authoring = Boolean(claims && claims.platformRole !== 'USER' && isFirstParty);

  const [board, setBoard] = useState<Board>('CBSE');
  const [grade, setGrade] = useState<Grade>('TEN');
  const [yearId, setYearId] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [unitId, setUnitId] = useState<string | null>(null);
  const [chapterId, setChapterId] = useState<string | null>(null);
  const [subtopicId, setSubtopicId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const years = useQuery({
    queryKey: ['curriculum', 'years'],
    queryFn: () => apiGet<AcademicYearDTO[]>('/curriculum/years'),
  });

  const activeYearId = yearId ?? years.data?.find((year) => year.isActive)?.id ?? null;

  const tree = useQuery({
    queryKey: ['curriculum', 'tree', board, grade, activeYearId],
    queryFn: () =>
      apiGet<CurriculumTreeDTO>(
        `/curriculum/tree?board=${board}&grade=${grade}` +
          (activeYearId ? `&academicYearId=${activeYearId}` : ''),
      ),
  });

  const subtopics = useQuery({
    queryKey: ['curriculum', 'subtopics', chapterId],
    queryFn: () => apiGet<SubTopicDTO[]>(`/curriculum/chapters/${chapterId}/subtopics`),
    enabled: Boolean(chapterId),
  });

  const selection = useQuery({
    queryKey: ['tenant-admin', 'curriculum'],
    queryFn: () => apiGet<CurriculumSelectionDTO>('/tenant-admin/curriculum'),
    enabled: !authoring,
  });

  // The school's selection, held locally while it is edited and sent as a whole.
  // Seeded from the server the first time it arrives — adjusting state during
  // render rather than from an effect, because an effect that writes would fire
  // twice under StrictMode and is banned here for exactly that reason.
  const [draft, setDraft] = useState<{ cohorts: Set<string>; chapters: Set<string> } | null>(null);
  const [seededFrom, setSeededFrom] = useState<CurriculumSelectionDTO | null>(null);
  if (selection.data && selection.data !== seededFrom) {
    setSeededFrom(selection.data);
    setDraft({
      cohorts: new Set(selection.data.grades.map((row) => cohortKey(row.board, row.grade))),
      chapters: new Set(selection.data.chapterIds),
    });
  }

  const subjects = tree.data?.subjects ?? [];
  const subject = subjects.find((row) => row.id === subjectId) ?? null;
  const unit = subject?.units.find((row) => row.id === unitId) ?? null;

  const chaptersUnder = (node: CurriculumSubjectDTO | UnitDTO): ChapterDTO[] =>
    'units' in node ? node.units.flatMap((each) => each.chapters) : node.chapters;

  const countSelected = (node: CurriculumSubjectDTO | UnitDTO): number =>
    chaptersUnder(node).filter((chapter) => draft?.chapters.has(chapter.id)).length;

  const saveSelection = useMutation({
    mutationFn: () =>
      apiPut('/tenant-admin/curriculum', {
        grades: [...(draft?.cohorts ?? [])].map((key) => {
          const [b, g] = key.split(':');
          return { board: b as Board, grade: g as Grade };
        }),
        chapterIds: [...(draft?.chapters ?? [])],
      }),
    onSuccess: () => {
      setSeededFrom(null);
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'curriculum'] });
      void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'classrooms'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const addNode = useMutation({
    mutationFn: (input: { level: CurriculumLevel; parentId: string; name: string }) =>
      apiPost('/curriculum/nodes', {
        ...input,
        ...(input.level === 'SUBJECT' ? { board, grade } : {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['curriculum'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const renameNode = useMutation({
    mutationFn: (input: { level: CurriculumLevel; id: string; name: string }) =>
      apiPatch(`/curriculum/nodes/${input.id}`, { level: input.level, name: input.name }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['curriculum'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const openNextYear = useMutation({
    mutationFn: (input: { label: string; cloneFromYearId?: string }) =>
      apiPost('/curriculum/years', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['curriculum'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const toggleCohort = (key: string) =>
    setDraft((current) => {
      if (!current) return current;
      const cohorts = new Set(current.cohorts);
      const chapters = new Set(current.chapters);
      if (cohorts.has(key)) {
        cohorts.delete(key);
        // Chapters of a cohort the school no longer runs go with it, or they
        // would be saved and then silently dropped by the server, which filters
        // chapters to offered cohorts.
        //
        // Only the cohort ON SCREEN can be cleared here: `subjects` holds the
        // tree for the selected board and grade and no other, so unticking a
        // cohort from a different column has no chapter list to clear. The
        // server does that half — which is why it filters rather than trusting
        // the payload.
        if (key === cohortKey(board, grade)) {
          for (const chapter of subjects.flatMap(chaptersUnder)) chapters.delete(chapter.id);
        }
      } else {
        cohorts.add(key);
      }
      return { cohorts, chapters };
    });

  const toggleChapters = (ids: string[]) =>
    setDraft((current) => {
      if (!current) return current;
      const chapters = new Set(current.chapters);
      const allOn = ids.every((id) => chapters.has(id));
      for (const id of ids) {
        if (allOn) chapters.delete(id);
        else chapters.add(id);
      }
      // Ticking a chapter implies running its cohort — otherwise the server
      // drops it on save and the screen appears to forget what was ticked.
      const cohorts = new Set(current.cohorts);
      if (!allOn) cohorts.add(cohortKey(board, grade));
      return { cohorts, chapters };
    });

  /**
   * Rename handler for one column, or undefined when the caller may not author.
   *
   * The name is asked for and sent; the SLUG never changes, which is what keeps
   * every question filed under this node attached to it.
   */
  const renameIn = (level: CurriculumLevel, items: { id: string; label: string }[]) => {
    if (!authoring) return undefined;
    return (id: string) => {
      const current = items.find((item) => item.id === id)?.label ?? '';
      const next = window.prompt(`Rename “${current}” to:`, current);
      if (next?.trim() && next.trim() !== current) {
        setError('');
        renameNode.mutate({ level, id, name: next.trim() });
      }
    };
  };

  const addFooter = (level: CurriculumLevel, parentId: string | null, what: string) => {
    if (!authoring || !parentId) return undefined;
    return (
      <AddInline
        placeholder={`Add ${what}`}
        pending={addNode.isPending}
        onAdd={(name) => {
          setError('');
          addNode.mutate({ level, parentId, name });
        }}
      />
    );
  };

  const selectable = !authoring && draft !== null;
  const dirty =
    selectable &&
    seededFrom !== null &&
    (draft.chapters.size !== seededFrom.chapterIds.length ||
      draft.cohorts.size !== seededFrom.grades.length ||
      seededFrom.chapterIds.some((id) => !draft.chapters.has(id)));

  const boardItems: FinderItem[] = (tree.data?.boards ?? []).map((value) => ({
    id: value,
    label: value,
  }));

  const yearItems: FinderItem[] = (years.data ?? []).map((year) => ({
    id: year.id,
    label: year.label,
    meta: year.isActive ? 'Current' : undefined,
  }));

  const gradeItems: FinderItem[] = (tree.data?.grades ?? []).map((value) => ({
    id: value,
    label: `Grade ${GRADE_LABEL[value]}`,
    checked: selectable ? draft.cohorts.has(cohortKey(board, value)) : undefined,
  }));

  const subjectItems: FinderItem[] = subjects.map((row) => ({
    id: row.id,
    label: row.name,
    meta: selectable
      ? `${countSelected(row)}/${chaptersUnder(row).length}`
      : `${row.units.length} units`,
    checked: selectable
      ? chaptersUnder(row).length > 0 && countSelected(row) === chaptersUnder(row).length
      : undefined,
    partial: selectable ? countSelected(row) > 0 : undefined,
  }));

  const unitItems: FinderItem[] = (subject?.units ?? []).map((row) => ({
    id: row.id,
    label: row.name,
    meta: selectable
      ? `${countSelected(row)}/${row.chapters.length}`
      : `${row.chapters.length} topics`,
    checked: selectable
      ? row.chapters.length > 0 && countSelected(row) === row.chapters.length
      : undefined,
    partial: selectable ? countSelected(row) > 0 : undefined,
  }));

  const chapterItems: FinderItem[] = (unit?.chapters ?? []).map((row) => ({
    id: row.id,
    label: row.name,
    meta: `${row.subtopicCount}`,
    checked: selectable ? draft.chapters.has(row.id) : undefined,
  }));

  const subtopicItems: FinderItem[] = (subtopics.data ?? []).map((row) => ({
    id: row.id,
    label: row.name,
    leaf: true,
  }));

  return (
    <StudentPage>
      <StudentPageHeader
        title="Curriculum"
        subtitle={
          authoring
            ? 'The syllabus every workspace teaches from. Schools choose which parts of it they run.'
            : 'Tick what this school runs. Classes, teacher subjects and the roster all read this.'
        }
        action={
          selectable ? (
            <Button
              disabled={!dirty || saveSelection.isPending}
              onClick={() => saveSelection.mutate()}
            >
              {saveSelection.isPending ? 'Saving…' : dirty ? 'Save selection' : 'Saved'}
            </Button>
          ) : authoring ? (
            /* Disabled until rolling a year over is a job someone has actually
               been asked to do. The mutation, the clone and the route behind it
               all still work — this is the one control that starts it, and
               starting it by accident rewrites every workspace's syllabus. */
            <Button
              variant="secondary"
              disabled
              title="Not available yet."
              onClick={() => {
                const label = window.prompt('Open which academic year?', '2027-28');
                if (!label?.trim()) return;
                setError('');
                openNextYear.mutate({
                  label: label.trim(),
                  // Cloning is the normal path: the new year starts as a copy,
                  // and every question already written keeps working because it
                  // is tagged by concept rather than by row.
                  cloneFromYearId: activeYearId ?? undefined,
                });
              }}
            >
              Open next year
            </Button>
          ) : undefined
        }
      />

      {error && <p className="text-sm text-danger">{error}</p>}

      <QueryState isPending={tree.isPending || years.isPending} error={tree.error ?? years.error}>
        <Card padding="0">
          <div className="flex h-[520px] overflow-x-auto">
            <FinderColumn
              title="Board"
              items={boardItems}
              selectedId={board}
              onSelect={(id) => {
                setBoard(id as Board);
                setSubjectId(null);
                setUnitId(null);
                setChapterId(null);
              }}
            />
            <FinderColumn
              title="Academic year"
              items={yearItems}
              selectedId={activeYearId}
              onSelect={(id) => {
                setYearId(id);
                setSubjectId(null);
                setUnitId(null);
                setChapterId(null);
              }}
            />
            <FinderColumn
              title="Grade"
              items={gradeItems}
              selectedId={grade}
              onSelect={(id) => {
                setGrade(id as Grade);
                setSubjectId(null);
                setUnitId(null);
                setChapterId(null);
              }}
              onToggle={
                selectable ? (id) => toggleCohort(cohortKey(board, id as Grade)) : undefined
              }
            />
            <FinderColumn
              title="Subject"
              items={subjectItems}
              selectedId={subjectId}
              onSelect={(id) => {
                setSubjectId(id);
                setUnitId(null);
                setChapterId(null);
              }}
              onToggle={
                selectable
                  ? (id) => {
                      const node = subjects.find((row) => row.id === id);
                      if (node) toggleChapters(chaptersUnder(node).map((each) => each.id));
                    }
                  : undefined
              }
              onRename={renameIn('SUBJECT', subjectItems)}
              footer={addFooter('SUBJECT', activeYearId, 'a subject')}
              emptyLabel="No subjects for this board and grade"
            />
            <FinderColumn
              title="Unit"
              items={unitItems}
              selectedId={unitId}
              onSelect={(id) => {
                setUnitId(id);
                setChapterId(null);
              }}
              onToggle={
                selectable
                  ? (id) => {
                      const node = subject?.units.find((row) => row.id === id);
                      if (node) toggleChapters(node.chapters.map((each) => each.id));
                    }
                  : undefined
              }
              onRename={renameIn('UNIT', unitItems)}
              footer={addFooter('UNIT', subjectId, 'a unit')}
              emptyLabel={subject ? 'No units yet' : 'Choose a subject'}
            />
            <FinderColumn
              title="Topic"
              items={chapterItems}
              selectedId={chapterId}
              onSelect={setChapterId}
              onToggle={selectable ? (id) => toggleChapters([id]) : undefined}
              onRename={renameIn('CHAPTER', chapterItems)}
              footer={addFooter('CHAPTER', unitId, 'a topic')}
              emptyLabel={unit ? 'No topics yet' : 'Choose a unit'}
            />
            <FinderColumn
              title="Sub-topic"
              items={subtopicItems}
              selectedId={subtopicId}
              onSelect={setSubtopicId}
              onRename={renameIn('SUBTOPIC', subtopicItems)}
              footer={addFooter('SUBTOPIC', chapterId, 'a sub-topic')}
              emptyLabel={chapterId ? 'No sub-topics yet' : 'Choose a topic'}
            />
          </div>
        </Card>

        {authoring && (
          <p className="text-xs text-ink-soft">
            Renaming changes the label only. The address a question is filed under never moves, so
            content stays attached.
          </p>
        )}
      </QueryState>
    </StudentPage>
  );
}

/** The "+" at the foot of an authoring column. */
function AddInline({
  placeholder,
  pending,
  onAdd,
}: {
  placeholder: string;
  pending: boolean;
  onAdd: (name: string) => void;
}) {
  const [value, setValue] = useState('');
  return (
    <form
      className="flex gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim()) {
          onAdd(value.trim());
          setValue('');
        }
      }}
    >
      <Input
        controlSize="sm"
        value={value}
        maxLength={160}
        placeholder={placeholder}
        onChange={(event) => setValue(event.target.value)}
      />
      <Button type="submit" size="sm" variant="secondary" disabled={pending || !value.trim()}>
        +
      </Button>
    </form>
  );
}
