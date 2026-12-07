import type { TopicUnit } from '@/types';

export interface UnitGroup<T> extends TopicUnit {
  topics: T[];
}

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
