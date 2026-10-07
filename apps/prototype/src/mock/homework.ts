/**
 * Bucket homework — what goes home, how much of it, and where it lands.
 *
 * Three things the first version did not do:
 *
 *  - **A cap.** One unit test sent ~50 minutes to every child. The list is now
 *    worked in the order the class report prints for students — Blue, then
 *    Orange, then Pink, then the speed drills — and stops at the cap. What does
 *    not fit is counted as held back, never silently dropped.
 *  - **A note.** Each child's list comes with a short message in the teacher's
 *    voice, drafted from the list itself, which the teacher can edit.
 *  - **Somewhere to land.** "Send" answered `{ ok: true }` and reached nobody —
 *    there is no student homework screen in the product at all. A sent list is
 *    now kept and shown to the child on Today and on Assigned papers. The
 *    product's API has no student-side read for it: that part is [backend].
 */
import type { BinColor, HomeworkItem, HomeworkPreview } from '@cwy/config/contracts';
import { WORK_ORDER } from '~/mock/actionPlans';
import { subtopicById } from '~/mock/data';

/** Half an hour a night off one paper. My number, not the client's. */
export const HOMEWORK_CAP_SECONDS = 30 * 60;

/** The band each kind of item answers — which is what orders the list. */
const BAND_OF_ITEM: Record<HomeworkItem['type'], BinColor> = {
  PRACTICE: 'BLUE',
  PEER_PAIR: 'BLUE',
  VIDEO: 'ORANGE',
  SCAFFOLD: 'PINK',
  SPEED_DRILL: 'PURPLE',
};

/** Students work Blue → Orange → Pink, then revisit Purple — the report's own order. */
const WORK_RANK: BinColor[] = [...WORK_ORDER.student, 'PURPLE', 'GREEN'];

export interface HomeworkDraft extends HomeworkPreview {
  paperId: string;
  paperTitle: string;
  /** Items that did not fit under the cap, so the teacher can see what waits. */
  heldBack: number;
  /** A note in the teacher's voice, drafted from the list. Editable. */
  message: string;
  /** Already sent once — Send again replaces it (one list per paper per child). */
  sentAt: string | null;
}

/**
 * Put the list in work order and cut it at the cap.
 *
 * Anything the teacher assigned by hand comes first — that is her decision,
 * not the generator's. The first item always goes, however long: a child owed
 * one long scaffold still gets it, rather than an empty list.
 */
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

/**
 * The teacher's note, drafted from the list.
 *
 * Plain, short, in the order the child will do the work, and honest about the
 * Pink: if the teacher is going to take those in class first, the note says so
 * rather than leaving a child to sit alone with the questions they never
 * started.
 */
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

// ─────────────────────────── what the child sees ───────────────────────────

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
  /** In-app path, or an absolute URL for a video. */
  href: string;
  external: boolean;
  estMinutes: number;
  band: BinColor;
}

/**
 * An item as the child reads it: what to do, and a link that actually opens.
 *
 * `/practice` takes no topic, so a practice item names the topic and sends the
 * child to pick it; the scaffold is per sub-topic and opens directly.
 */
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

/**
 * Sent lists, kept in this browser.
 *
 * Kept rather than held in memory because the demo IS a reload: the teacher
 * sends, then switches persona to the child, and switching persona is a full
 * page load that would wipe a Map. One entry per homework id — the natural key
 * is paper × child — so sending again replaces rather than duplicates.
 */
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
  } catch {
    // Storage off: the send still answers, it just does not survive a reload.
  }
}
