import type { BinColor, BinCounts, HomeworkItem, StudentHomeworkItem } from '@cwy/config/contracts';
import { HOMEWORK_CAP_SECONDS, WORK_ORDER, bandShare } from '@cwy/config/contracts';
import { NEEDS_TEACHER_SHARE } from './actionPlans';

const EST_SECONDS = {
  SCAFFOLD: 600,
  VIDEO: 420,
  PRACTICE: 300,
  SPEED_DRILL: 240,
  ASSIGNED: 900,
} as const;

const BAND_OF_ITEM: Record<HomeworkItem['type'], BinColor> = {
  PRACTICE: 'BLUE',
  PEER_PAIR: 'BLUE',
  VIDEO: 'ORANGE',
  SCAFFOLD: 'PINK',
  SPEED_DRILL: 'PURPLE',
};

const WORK_RANK: BinColor[] = [...WORK_ORDER.student, 'PURPLE', 'GREEN'];

export interface HomeworkRow {
  questionId: string;
  subtopicId: string;
  bin: BinColor | null;
  videoRef: string | null;
}

export function bucketItems(rows: HomeworkRow[]): HomeworkItem[] {
  return rows.flatMap((row): HomeworkItem[] => {
    switch (row.bin) {
      case 'PINK':
        return [{ type: 'SCAFFOLD', subtopicId: row.subtopicId, estSeconds: EST_SECONDS.SCAFFOLD }];
      case 'ORANGE':
        return row.videoRef
          ? [
              {
                type: 'VIDEO',
                ref: row.videoRef,
                subtopicId: row.subtopicId,
                estSeconds: EST_SECONDS.VIDEO,
              },
            ]
          : [{ type: 'SCAFFOLD', subtopicId: row.subtopicId, estSeconds: EST_SECONDS.SCAFFOLD }];
      case 'BLUE':
        return [
          {
            type: 'PRACTICE',
            questionId: row.questionId,
            subtopicId: row.subtopicId,
            estSeconds: EST_SECONDS.PRACTICE,
          },
        ];
      case 'PURPLE':
        return [
          { type: 'SPEED_DRILL', subtopicId: row.subtopicId, estSeconds: EST_SECONDS.SPEED_DRILL },
        ];
      default:
        return [];
    }
  });
}

export function assignedItems(
  rows: HomeworkRow[],
  practicePicks: Map<string, string[]>,
): HomeworkItem[] {
  const behindOn = new Set(
    rows.filter((r) => r.bin === 'ORANGE' || r.bin === 'PINK').map((r) => r.subtopicId),
  );
  return [...behindOn].flatMap((subtopicId) =>
    (practicePicks.get(subtopicId) ?? []).map((ref): HomeworkItem => ({
      type: 'PRACTICE',
      subtopicId,
      ref,
      estSeconds: EST_SECONDS.ASSIGNED,
    })),
  );
}

export function capItems(
  assigned: HomeworkItem[],
  generated: HomeworkItem[],
  cap = HOMEWORK_CAP_SECONDS,
): { items: HomeworkItem[]; heldBack: number } {
  const ordered = [
    ...assigned,
    ...[...generated].sort(
      (a, b) => WORK_RANK.indexOf(BAND_OF_ITEM[a.type]) - WORK_RANK.indexOf(BAND_OF_ITEM[b.type]),
    ),
  ];
  const items: HomeworkItem[] = [];
  let used = 0;
  for (const item of ordered) {
    if (items.length > 0 && used + item.estSeconds > cap) continue;
    items.push(item);
    used += item.estSeconds;
  }
  return { items, heldBack: ordered.length - items.length };
}

export function homeworkFlags(binCounts: BinCounts): string[] {
  return [
    ...(bandShare(binCounts, 'PINK') >= NEEDS_TEACHER_SHARE ? ['pink_needs_teacher'] : []),
    ...(bandShare(binCounts, 'ORANGE') >= NEEDS_TEACHER_SHARE ? ['orange_pending_reteach'] : []),
  ];
}

const listOf = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

export function draftMessage(args: {
  firstName: string;
  paperTitle: string;
  items: HomeworkItem[];
  heldBack: number;
  flags: string[];
  topicOf: (item: HomeworkItem) => string;
}): string {
  const { firstName, paperTitle, items, heldBack, flags, topicOf } = args;
  if (items.length === 0) {
    return `${firstName}, nothing to do from ${paperTitle} — every question you reached was a first-attempt solve. Well done.`;
  }
  const byType = (type: HomeworkItem['type']) => [
    ...new Set(items.filter((i) => i.type === type).map(topicOf)),
  ];
  const parts = [
    byType('PRACTICE').length && `practise ${listOf(byType('PRACTICE'))}`,
    byType('VIDEO').length && `watch the short video on ${listOf(byType('VIDEO'))}`,
    byType('SCAFFOLD').length && `rebuild ${listOf(byType('SCAFFOLD'))} from the basics`,
    byType('SPEED_DRILL').length && `a timed drill on ${listOf(byType('SPEED_DRILL'))}`,
  ].filter(Boolean) as string[];
  const minutes = Math.round(items.reduce((s, i) => s + i.estSeconds, 0) / 60);

  return [
    `${firstName}, from ${paperTitle}: ${listOf(parts)}. About ${minutes} minutes.`,
    flags.includes('pink_needs_teacher') &&
      'We will go through the questions you did not solve together in class first.',
    heldBack > 0 && 'The rest comes in the next set.',
  ]
    .filter(Boolean)
    .join(' ');
}

export function itemLabel(item: HomeworkItem, topic: string): string {
  switch (item.type) {
    case 'SCAFFOLD':
      return `Scaffold from basics · ${topic}`;
    case 'VIDEO':
      return `Video · ${topic}`;
    case 'SPEED_DRILL':
      return `Speed drill · ${topic}`;
    case 'PEER_PAIR':
      return `Peer pair · ${topic}`;
    default:
      return item.ref ? `Practice set · ${topic}` : `Practice · ${topic}`;
  }
}

export function forStudent(item: HomeworkItem, topic: string): StudentHomeworkItem {
  const estMinutes = Math.max(1, Math.round(item.estSeconds / 60));
  const band = BAND_OF_ITEM[item.type];
  switch (item.type) {
    case 'SCAFFOLD':
      return {
        label: `Rebuild ${topic} from the basics`,
        href: `/learn/basics/${item.subtopicId}`,
        external: false,
        estMinutes,
        band,
      };
    case 'VIDEO':
      return { label: `Watch: ${topic}`, href: item.ref ?? '', external: true, estMinutes, band };
    case 'SPEED_DRILL':
      return {
        label: `Timed drill: ${topic}`,
        href: '/practice/weak-areas',
        external: false,
        estMinutes,
        band,
      };
    default:
      return {
        label: item.ref ? `Practice set: ${topic}` : `Practise ${topic} — pick it in Practice`,
        href: item.ref?.startsWith('/') ? item.ref : '/practice',
        external: false,
        estMinutes,
        band,
      };
  }
}
