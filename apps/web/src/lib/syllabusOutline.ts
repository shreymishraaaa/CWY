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

const folded = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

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
