import { groupConceptsByUnit, type ConceptOption } from '@cwy/config/contracts';

export function SubtopicOptions({ concepts }: { concepts: readonly ConceptOption[] }) {
  return (
    <>
      {groupConceptsByUnit(concepts).flatMap((unit) =>
        unit.topics.map((topic) => (
          <optgroup key={topic.chapterId} label={`${unit.unitName} › ${topic.chapterName}`}>
            {topic.options.map((option) => (
              <option key={option.subtopicId} value={option.subtopicId}>
                {option.name}
              </option>
            ))}
          </optgroup>
        )),
      )}
    </>
  );
}

export interface TopicChoice {
  id: string;
  name: string;
  unitId: string;
  unitName: string;
}

export function topicChoicesOf(concepts: readonly ConceptOption[]): TopicChoice[] {
  return groupConceptsByUnit(concepts).flatMap((unit) =>
    unit.topics.map((topic) => ({
      id: topic.chapterId,
      name: topic.chapterName,
      unitId: unit.unitId,
      unitName: unit.unitName,
    })),
  );
}

export function TopicOptions({ topics }: { topics: readonly TopicChoice[] }) {
  const units = new Map<string, { name: string; topics: TopicChoice[] }>();
  for (const topic of topics) {
    const unit = units.get(topic.unitId) ?? { name: topic.unitName, topics: [] };
    unit.topics.push(topic);
    units.set(topic.unitId, unit);
  }
  return (
    <>
      {[...units].map(([unitId, unit]) => (
        <optgroup key={unitId} label={unit.name}>
          {unit.topics.map((topic) => (
            <option key={topic.id} value={topic.id}>
              {topic.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
