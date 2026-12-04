/**
 * The `<option>` lists of every syllabus picker, so each one reads the tree the
 * same way: Unit › Topic › Sub-topic.
 *
 * A native select nests only one level, so a sub-topic picker labels each group
 * "Unit › Topic" and a topic picker groups its topics under their unit. Groups
 * are keyed by id: a unit can hold a topic named like one in another unit, and
 * grouping by name once merged the two.
 */
import { groupConceptsByUnit, type ConceptOption } from '@cwy/config/contracts';

/** Sub-topics, grouped by their topic, each group named with its unit. */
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

/** A topic, as a topic picker needs it. */
export interface TopicChoice {
  id: string;
  name: string;
  unitId: string;
  unitName: string;
}

/** The distinct topics of a subject's concept options, in syllabus order. */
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

/** Topics, grouped under their unit, in the order given. */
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
