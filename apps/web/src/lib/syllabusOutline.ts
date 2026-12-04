/**
 * The Syllabus viewer's reading of a syllabus: how much is in it, and what is
 * left when the operator searches it.
 */
import type { SyllabusSubjectDTO } from '@cwy/config/contracts';

export interface SyllabusTotals {
  subjects: number;
  units: number;
  topics: number;
  subtopics: number;
}

export function syllabusTotals(subjects: readonly SyllabusSubjectDTO[]): SyllabusTotals {
  const units = subjects.flatMap((subject) => subject.units);
  const topics = units.flatMap((unit) => unit.topics);
  return {
    subjects: subjects.length,
    units: units.length,
    topics: topics.length,
    subtopics: topics.reduce((sum, topic) => sum + topic.subtopics.length, 0),
  };
}

/** A name as a search reads it: case and accents aside, so "theoreme" finds "Théorème". */
const folded = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * The syllabus narrowed to what a search names, with the path to each match.
 *
 * A node whose own name matches keeps everything under it — searching
 * "Algebra" should show the Algebra unit whole. A node that only contains a
 * match keeps just the branches that lead to one, so the answer is the
 * matches in place, not the whole subject they happen to be in.
 */
export function filterSyllabus(
  subjects: readonly SyllabusSubjectDTO[],
  query: string,
): SyllabusSubjectDTO[] {
  const needle = folded(query.trim());
  if (!needle) return [...subjects];
  const hit = (name: string) => folded(name).includes(needle);

  return subjects.flatMap((subject) => {
    if (hit(subject.name)) return [subject];
    const units = subject.units.flatMap((unit) => {
      if (hit(unit.name)) return [unit];
      const topics = unit.topics.flatMap((topic) => {
        if (hit(topic.name)) return [topic];
        const subtopics = topic.subtopics.filter((subtopic) => hit(subtopic.name));
        return subtopics.length > 0 ? [{ ...topic, subtopics }] : [];
      });
      return topics.length > 0 ? [{ ...unit, topics }] : [];
    });
    return units.length > 0 ? [{ ...subject, units }] : [];
  });
}
