// The student's browsing screens list a subject's topics under their units,
// the level between subject and topic that the syllabus is written in.
import type { TopicUnit } from '@/types';

/** One unit's section of a topic list. */
export interface UnitGroup<T> extends TopicUnit {
  topics: T[];
}

/**
 * Topics filed under their units, units in syllabus order.
 *
 * Keyed by id, never by name: two subjects can each have an "Uploaded papers"
 * unit. Topics keep the order they arrive in, so a screen sorts them its own
 * way (by weightage, A–Z, syllabus) and each unit's section keeps that sort.
 * Units of the same order fall back to their name, as the question bank's tree
 * does — an "Uploaded papers" unit is created at order 0, beside the syllabus's
 * first.
 */
export function groupByUnit<T extends TopicUnit>(topics: readonly T[]): UnitGroup<T>[] {
  const units = new Map<string, UnitGroup<T>>();
  for (const topic of topics) {
    let unit = units.get(topic.unitId);
    if (!unit) {
      unit = {
        unitId: topic.unitId,
        unitName: topic.unitName,
        unitOrder: topic.unitOrder,
        topics: [],
      };
      units.set(topic.unitId, unit);
    }
    unit.topics.push(topic);
  }
  return [...units.values()].sort(
    (a, b) => a.unitOrder - b.unitOrder || a.unitName.localeCompare(b.unitName),
  );
}
