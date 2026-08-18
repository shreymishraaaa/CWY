import type { BinColor } from '@cwy/db';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';

/**
 * Homework auto-generation. Per student, items are added by bin (PINK/ORANGE/
 * BLUE mandatory first, then optional speed drills for GREEN/PURPLE), capped at
 * `timeCap` seconds. ORANGE/PINK items raise flags because they require teacher
 * action (reteach / addressing) before they should actually be sent.
 */

export const DEFAULT_TIME_CAP = 1800; // 30 min
const VIDEO_SECONDS = 300;
const SCAFFOLD_SECONDS = 600;
const PEER_ACTIVITY_SECONDS = 600;

export type HomeworkItemType = 'SPEED_DRILL' | 'PRACTICE' | 'VIDEO' | 'SCAFFOLD' | 'PEER_PAIR';

export interface HomeworkItem {
  type: HomeworkItemType;
  subtopicId?: string;
  questionId?: string;
  ref?: string;
  estSeconds: number;
}

export interface StudentResultInput {
  questionId: string;
  subtopicId: string;
  finalBin: BinColor;
  allocatedSeconds: number;
  videoRef?: string | null;
  scaffoldSetRef?: string | null;
}

export interface PracticeCandidate {
  questionId: string;
  allocatedSeconds: number;
}

export interface HomeworkBuild {
  items: HomeworkItem[];
  estTotalSeconds: number;
  flags: string[];
}

const BIN_PRIORITY: BinColor[] = ['PINK', 'ORANGE', 'BLUE', 'GREEN', 'PURPLE'];

/**
 * Pure: build a student's homework from their results + practice candidates.
 * `candidatesBySubtopic` is pre-sorted by frequencyCount desc.
 */
export function buildHomeworkItems(
  results: StudentResultInput[],
  candidatesBySubtopic: Map<string, PracticeCandidate[]>,
  timeCap: number,
): HomeworkBuild {
  const items: HomeworkItem[] = [];
  const flags = new Set<string>();
  let est = 0;

  const fits = (seconds: number) => est + seconds <= timeCap;
  const add = (item: HomeworkItem): boolean => {
    if (!fits(item.estSeconds)) return false;
    items.push(item);
    est += item.estSeconds;
    return true;
  };

  // Practice picks for a subtopic, excluding the already-answered question.
  const usedBySubtopic = new Map<string, Set<string>>();
  const pickPractice = (subtopicId: string, excludeQid: string, count: number): PracticeCandidate[] => {
    const used = usedBySubtopic.get(subtopicId) ?? new Set<string>();
    const picks: PracticeCandidate[] = [];
    for (const c of candidatesBySubtopic.get(subtopicId) ?? []) {
      if (picks.length >= count) break;
      if (c.questionId === excludeQid || used.has(c.questionId)) continue;
      picks.push(c);
      used.add(c.questionId);
    }
    usedBySubtopic.set(subtopicId, used);
    return picks;
  };

  // Process by bin priority (struggling first).
  const ordered = [...results].sort((a, b) => BIN_PRIORITY.indexOf(a.finalBin) - BIN_PRIORITY.indexOf(b.finalBin));

  for (const r of ordered) {
    if (r.finalBin === 'PINK') {
      flags.add('pink_needs_teacher');
      add({ type: 'SCAFFOLD', subtopicId: r.subtopicId, ref: r.scaffoldSetRef ?? undefined, estSeconds: SCAFFOLD_SECONDS });
      add({ type: 'PEER_PAIR', subtopicId: r.subtopicId, questionId: r.questionId, estSeconds: PEER_ACTIVITY_SECONDS });
    } else if (r.finalBin === 'ORANGE') {
      flags.add('orange_pending_reteach');
      if (r.videoRef) add({ type: 'VIDEO', subtopicId: r.subtopicId, ref: r.videoRef, estSeconds: VIDEO_SECONDS });
      for (const p of pickPractice(r.subtopicId, r.questionId, 3)) {
        add({ type: 'PRACTICE', subtopicId: r.subtopicId, questionId: p.questionId, estSeconds: p.allocatedSeconds });
      }
    } else if (r.finalBin === 'BLUE') {
      for (const p of pickPractice(r.subtopicId, r.questionId, 5)) {
        add({ type: 'PRACTICE', subtopicId: r.subtopicId, questionId: p.questionId, estSeconds: p.allocatedSeconds });
      }
    }
  }

  // Optional speed drills for mastered bins, only if the cap allows.
  for (const r of ordered) {
    if (r.finalBin === 'GREEN' || r.finalBin === 'PURPLE') {
      const [drill] = pickPractice(r.subtopicId, r.questionId, 1);
      if (drill) add({ type: 'SPEED_DRILL', subtopicId: r.subtopicId, questionId: drill.questionId, estSeconds: drill.allocatedSeconds });
    }
  }

  return { items, estTotalSeconds: est, flags: [...flags] };
}

export interface HomeworkPreview {
  homeworkId: string;
  studentId: string;
  items: HomeworkItem[];
  estTotalSeconds: number;
  flags: string[];
}

/* istanbul ignore next -- DB orchestration; pure logic is buildHomeworkItems */
export async function generateHomework(
  tenantId: string,
  paperId: string,
  teacherId: string,
  timeCap: number = DEFAULT_TIME_CAP,
): Promise<HomeworkPreview[]> {
  const paper = await prisma.paper.findUnique({ where: { id: paperId } });
  if (!paper) throw new Error('Paper not found');

  // Scoped to the calling teacher's workspace. A SEED paper is global, so
  // without this filter a teacher generating homework from a past-year paper
  // would sweep in every sitting by every student on the platform — and then
  // create a Homework row for each of them.
  const studentPapers = await prisma.studentPaper.findMany({
    where: { paperId, tenantId },
    select: { id: true, studentId: true },
  });
  const spToStudent = new Map(studentPapers.map((s) => [s.id, s.studentId]));

  const results = await prisma.questionResult.findMany({
    where: { studentPaperId: { in: [...spToStudent.keys()] } },
    select: {
      studentPaperId: true,
      questionId: true,
      finalBin: true,
      question: { select: { subtopicId: true, allocatedSeconds: true, videoRef: true, scaffoldSetRef: true } },
    },
  });

  // Candidate practice questions per subtopic, sorted by frequencyCount desc.
  const subtopicIds = [...new Set(results.map((r) => r.question.subtopicId))];
  const candidateQuestions = await prisma.question.findMany({
    where: { subtopicId: { in: subtopicIds }, board: paper.board, grade: paper.grade },
    orderBy: { frequencyCount: 'desc' },
    select: { id: true, subtopicId: true, allocatedSeconds: true },
  });
  const candidatesBySubtopic = new Map<string, PracticeCandidate[]>();
  for (const q of candidateQuestions) {
    const list = candidatesBySubtopic.get(q.subtopicId) ?? [];
    list.push({ questionId: q.id, allocatedSeconds: q.allocatedSeconds });
    candidatesBySubtopic.set(q.subtopicId, list);
  }

  // Group results by student.
  const byStudent = new Map<string, StudentResultInput[]>();
  for (const r of results) {
    const studentId = spToStudent.get(r.studentPaperId)!;
    const list = byStudent.get(studentId) ?? [];
    list.push({
      questionId: r.questionId,
      subtopicId: r.question.subtopicId,
      finalBin: r.finalBin,
      allocatedSeconds: r.question.allocatedSeconds,
      videoRef: r.question.videoRef,
      scaffoldSetRef: r.question.scaffoldSetRef,
    });
    byStudent.set(studentId, list);
  }

  const previews: HomeworkPreview[] = [];
  for (const [studentId, studentResults] of byStudent) {
    const build = buildHomeworkItems(studentResults, candidatesBySubtopic, timeCap);
    // Upsert on (tenantId, paperId, studentId): a double-click or retry replays
    // the same preview instead of duplicating rows; a deliberate regenerate
    // replaces the previous homework (back to PREVIEW, so it must be re-sent).
    const hw = await prisma.homework.upsert({
      where: { tenantId_paperId_studentId: { tenantId, paperId, studentId } },
      create: {
        tenantId,
        studentId,
        paperId,
        teacherId,
        board: paper.board,
        grade: paper.grade,
        items: build.items as object[],
        estTotalSeconds: build.estTotalSeconds,
        timeCap,
        flags: build.flags,
        status: 'PREVIEW',
      },
      update: {
        teacherId,
        items: build.items as object[],
        estTotalSeconds: build.estTotalSeconds,
        timeCap,
        flags: build.flags,
        status: 'PREVIEW',
        sentAt: null,
      },
    });
    previews.push({ homeworkId: hw.id, studentId, items: build.items, estTotalSeconds: build.estTotalSeconds, flags: build.flags });
  }

  logger.info('Homework generated', { paperId, students: previews.length });
  return previews;
}
