/**
 * Which of a class's subjects and units a teacher can be given — the rule behind
 * every school picker that assigns one (a classroom's Teachers, the staff form,
 * the staff import's sample).
 *
 * All of them, less what the school has unticked. Unticked means a subject or
 * unit whose topics exist and none of which the school offers: a teacher scoped
 * there would teach work no student sees. One CWY has not written a syllabus
 * for yet has nothing to untick, so it stays. Hiding it refused a school its
 * Physics teacher until CWY filled Physics in, which the school could neither
 * do nor choose otherwise. The whole subject keeps meaning all of it, so the
 * topics CWY adds later — offered to the school the moment they exist
 * (`offerChapterToFollowers`) — reach that teacher too.
 *
 * Deliberately wider than the server's `offeredSubjectWhere`, which decides
 * what STUDENTS see and leaves an empty subject out: there is nothing in it for
 * them to open.
 */
import type { CurriculumSubjectDTO } from '@cwy/config/contracts';

/** Has CWY written any topic under this subject yet? */
export function hasSyllabus(subject: CurriculumSubjectDTO): boolean {
  return subject.units.some((unit) => unit.chapters.length > 0);
}

/**
 * `offeredChapterIds` is the workspace's selection, or null for one that
 * follows the whole tree (CWY's own), which unticks nothing.
 */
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
