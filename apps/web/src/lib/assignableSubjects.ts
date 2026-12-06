import type { CurriculumSubjectDTO } from '@cwy/config/contracts';

export function hasSyllabus(subject: CurriculumSubjectDTO): boolean {
  return subject.units.some((unit) => unit.chapters.length > 0);
}

export function assignableSubjects(
  subjects: readonly CurriculumSubjectDTO[],
  offeredChapterIds: ReadonlySet<string> | null | undefined,
): CurriculumSubjectDTO[] {
  if (!offeredChapterIds) return [...subjects];
  const unticked = (chapters: readonly { id: string }[]) =>
    chapters.length > 0 && !chapters.some((chapter) => offeredChapterIds.has(chapter.id));
  return subjects
    .filter((subject) => !unticked(subject.units.flatMap((unit) => unit.chapters)))
    .map((subject) => ({
      ...subject,
      units: subject.units.filter((unit) => !unticked(unit.chapters)),
    }));
}
