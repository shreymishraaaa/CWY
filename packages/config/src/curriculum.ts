import { gradeLabel, type Board, type Grade } from './constants';

const SEPARATOR = '.';

const SEGMENT_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function curriculumSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function isValidCurriculumSlug(slug: string): boolean {
  return slug.length > 0 && slug.length <= 80 && SEGMENT_PATTERN.test(slug);
}

export interface CurriculumPath {
  board: Board;
  grade: Grade;
  yearSlug?: string;
  subject?: string;
  unit?: string;
  chapter?: string;
  subtopic?: string;
}

function tail(path: CurriculumPath): string[] {
  const segments: string[] = [];
  for (const value of [path.subject, path.unit, path.chapter, path.subtopic]) {
    if (!value) break;
    segments.push(value);
  }
  return segments;
}

export function curriculumKey(path: CurriculumPath & { yearSlug: string }): string {
  return [path.board.toLowerCase(), path.yearSlug, gradeLabel(path.grade), ...tail(path)].join(
    SEPARATOR,
  );
}

export function conceptKey(path: CurriculumPath): string {
  return [path.board.toLowerCase(), gradeLabel(path.grade), ...tail(path)].join(SEPARATOR);
}

export function academicYearSlug(label: string): string {
  return curriculumSlug(label);
}

export function classroomCode(board: Board, grade: Grade, section?: string | null): string {
  const base = `${board.toLowerCase()}-grade-${gradeLabel(grade)}`;
  const suffix = section ? curriculumSlug(section) : '';
  return suffix ? `${base}_${suffix}` : base;
}

export function classroomName(board: Board, grade: Grade, section?: string | null): string {
  const base = `${board} Grade ${gradeLabel(grade)}`;
  return section ? `${base} ${section.trim()}` : base;
}

export function normalizeClassroomCode(raw: string): string {
  return raw.trim().toLowerCase();
}
