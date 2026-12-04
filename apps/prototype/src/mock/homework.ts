import type { BinColor, HomeworkItem, HomeworkPreview } from '@cwy/config/contracts';
import { WORK_ORDER } from '~/mock/actionPlans';
import { subtopicById } from '~/mock/data';

export const HOMEWORK_CAP_SECONDS = 30 * 60;

const BAND_OF_ITEM: Record<HomeworkItem['type'], BinColor> = {
  PRACTICE: 'BLUE',
  PEER_PAIR: 'BLUE',
  VIDEO: 'ORANGE',
  SCAFFOLD: 'PINK',
  SPEED_DRILL: 'PURPLE',
};

const WORK_RANK: BinColor[] = [...WORK_ORDER.student, 'PURPLE', 'GREEN'];

export interface HomeworkDraft extends HomeworkPreview {
  paperId: string;
  paperTitle: string;
  heldBack: number;
  message: string;
  sentAt: string | null;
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

export const topicOf = (item: HomeworkItem): string =>
  (item.subtopicId && subtopicById.get(item.subtopicId)?.name) || 'this topic';

const listOf = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

export function draftMessage(args: {
  firstName: string;
  paperTitle: string;
  items: HomeworkItem[];
  heldBack: number;
  flags: string[];
}): string {
  const { firstName, paperTitle, items, heldBack, flags } = args;
  if (items.length === 0) {
    return `${firstName}, nothing to do from ${paperTitle} — every question was a first-attempt solve. Well done.`;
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
      'We will go through the questions you did not start together in class first.',
    heldBack > 0 && `The rest comes in the next set.`,
  ]
    .filter(Boolean)
    .join(' ');
}

export interface SentHomework {
  homeworkId: string;
  studentId: string;
  paperId: string;
  paperTitle: string;
  teacherName: string;
  message: string;
  items: HomeworkItem[];
  sentAt: string;
}

export interface StudentHomeworkItem {
  label: string;
  href: string;
  external: boolean;
  estMinutes: number;
  band: BinColor;
}

export function forStudent(item: HomeworkItem): StudentHomeworkItem {
  const topic = topicOf(item);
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
        label: `Practise ${topic} — pick it in Practice`,
        href: '/practice',
        external: false,
        estMinutes,
        band,
      };
  }
}

const SENT_KEY = 'cwy_prototype_homework';

export function loadSent(): Record<string, SentHomework> {
  try {
    return JSON.parse(localStorage.getItem(SENT_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

export function saveSent(sent: Record<string, SentHomework>): void {
  try {
    localStorage.setItem(SENT_KEY, JSON.stringify(sent));
  } catch {}
}
