import type { Board, Grade } from '@cwy/db';
import { academicYearOfTenant, prisma } from '@cwy/db';
import type { AnalyticsSummary, BandLevel, BinColor } from '@cwy/config';

const MASTER_BINS: BinColor[] = ['GREEN', 'PURPLE'];
const STRUGGLE_BINS: BinColor[] = ['ORANGE', 'PINK'];

export const DOMINANT_TO_BAND: Record<BinColor, BandLevel> = {
  GREEN: 'GREEN',
  PURPLE: 'GREEN',
  BLUE: 'BLUE',
  ORANGE: 'ORANGE_PINK',
  PINK: 'ORANGE_PINK',
};

const TOPIC_FOR_ANALYTICS = {
  id: true,
  name: true,
  subjectId: true,
  conceptKey: true,
  subject: { select: { name: true, conceptKey: true } },
} as const;

interface AnalyticsAgg {
  attempts: number;
  mastered: number;
}

function describeError(entry: unknown): string {
  return typeof entry === 'object' && entry !== null && 'description' in entry
    ? String((entry as { description: unknown }).description)
    : String(entry);
}

export async function computeAnalyticsSummary(
  tenantId: string,
  studentId: string,
  board: Board,
  grade: Grade,
): Promise<AnalyticsSummary> {
  const year = await academicYearOfTenant(prisma, tenantId);
  const [allSubjects, allTopics] = await Promise.all([
    prisma.subject.findMany({
      where: { board, grade, academicYearId: year.id },
      select: { id: true, name: true, conceptKey: true },
    }),
    prisma.topic.findMany({
      where: { subject: { board, grade, academicYearId: year.id } },
      select: { id: true, name: true, subjectId: true, conceptKey: true },
    }),
  ]);
  const subjectNameById = new Map(allSubjects.map((s) => [s.id, s.name]));
  const subjectByConcept = new Map(allSubjects.map((s) => [s.conceptKey, s.id]));
  const topicByConcept = new Map(allTopics.map((t) => [t.conceptKey, t]));

  const bySubject = new Map<string, AnalyticsAgg>();
  const byTopic = new Map<string, AnalyticsAgg & { topicName: string; subjectId: string }>();
  for (const subject of allSubjects) bySubject.set(subject.id, { attempts: 0, mastered: 0 });
  for (const topic of allTopics) {
    byTopic.set(topic.id, {
      attempts: 0,
      mastered: 0,
      topicName: topic.name,
      subjectId: topic.subjectId,
    });
  }

  const [examResults, practiceResults] = await Promise.all([
    prisma.questionResult.findMany({
      where: { studentPaper: { tenantId, studentId }, question: { board, grade } },
      select: {
        finalBin: true,
        question: {
          select: {
            commonErrors: true,
            subtopic: { select: { name: true, topic: { select: TOPIC_FOR_ANALYTICS } } },
          },
        },
      },
    }),
    prisma.practiceResult.findMany({
      where: { tenantId, studentId, board, grade },
      select: { bin: true, questionId: true },
    }),
  ]);

  const practiceQIds = [...new Set(practiceResults.map((p) => p.questionId))];
  const practiceQuestions = practiceQIds.length
    ? await prisma.question.findMany({
        where: { id: { in: practiceQIds } },
        select: {
          id: true,
          commonErrors: true,
          subtopic: { select: { name: true, topic: { select: TOPIC_FOR_ANALYTICS } } },
        },
      })
    : [];
  const practiceQById = new Map(practiceQuestions.map((q) => [q.id, q]));

  function inYear(topic: {
    id: string;
    name: string;
    subjectId: string;
    conceptKey: string;
    subject: { name: string; conceptKey: string };
  }): { id: string; name: string; subjectId: string } {
    const own = topicByConcept.get(topic.conceptKey);
    if (own) return own;
    const subjectId = subjectByConcept.get(topic.subject.conceptKey) ?? topic.subjectId;
    if (!subjectNameById.has(subjectId)) subjectNameById.set(subjectId, topic.subject.name);
    return { id: topic.id, name: topic.name, subjectId };
  }

  const errorAgg = new Map<
    string,
    { description: string; subtopicName: string; frequency: number }
  >();

  function record(
    bin: BinColor,
    commonErrors: unknown[],
    subtopicName: string,
    topic: { id: string; name: string; subjectId: string },
  ): void {
    const mastered = MASTER_BINS.includes(bin) ? 1 : 0;

    const subject = bySubject.get(topic.subjectId) ?? { attempts: 0, mastered: 0 };
    subject.attempts += 1;
    subject.mastered += mastered;
    bySubject.set(topic.subjectId, subject);

    const topicAgg = byTopic.get(topic.id) ?? {
      attempts: 0,
      mastered: 0,
      topicName: topic.name,
      subjectId: topic.subjectId,
    };
    topicAgg.attempts += 1;
    topicAgg.mastered += mastered;
    byTopic.set(topic.id, topicAgg);

    if (STRUGGLE_BINS.includes(bin)) {
      for (const entry of commonErrors ?? []) {
        const description = describeError(entry);
        const key = `${subtopicName}::${description}`;
        const agg = errorAgg.get(key) ?? { description, subtopicName, frequency: 0 };
        agg.frequency += 1;
        errorAgg.set(key, agg);
      }
    }
  }

  for (const result of examResults) {
    record(
      result.finalBin,
      (result.question.commonErrors as unknown[]) ?? [],
      result.question.subtopic.name,
      inYear(result.question.subtopic.topic),
    );
  }
  for (const practice of practiceResults) {
    const question = practiceQById.get(practice.questionId);
    if (!question) continue;
    record(
      practice.bin,
      (question.commonErrors as unknown[]) ?? [],
      question.subtopic.name,
      inYear(question.subtopic.topic),
    );
  }

  const masteryPct = (agg: AnalyticsAgg): number =>
    agg.attempts ? Math.round((agg.mastered / agg.attempts) * 100) : 0;

  const subjectBreakdown = [...bySubject.entries()]
    .map(([subjectId, agg]) => ({
      subjectId,
      subjectName: subjectNameById.get(subjectId) ?? 'Unknown',
      attempts: agg.attempts,
      masteryPct: masteryPct(agg),
    }))
    .sort((a, b) => b.attempts - a.attempts);

  const topicBreakdown = [...byTopic.entries()]
    .map(([topicId, agg]) => ({
      topicId,
      topicName: agg.topicName,
      subjectId: agg.subjectId,
      subjectName: subjectNameById.get(agg.subjectId) ?? 'Unknown',
      attempts: agg.attempts,
      masteryPct: masteryPct(agg),
    }))
    .sort((a, b) => b.attempts - a.attempts);

  const commonErrors = [...errorAgg.values()]
    .sort((a, b) => b.frequency - a.frequency)
    .slice(0, 10);

  return {
    totalAttempts: examResults.length + practiceResults.length,
    subjectBreakdown,
    topicBreakdown,
    commonErrors,
  };
}

export function dominantBinOf(counts: Record<BinColor, number>): BinColor {
  const order: BinColor[] = ['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK'];
  let dominant: BinColor = 'GREEN';
  let max = -1;
  for (const bin of order) {
    if (counts[bin] > max) {
      max = counts[bin];
      dominant = bin;
    }
  }
  return dominant;
}

export async function computeProgressTimeline(
  tenantId: string,
  studentId: string,
  board: Board,
  grade: Grade,
): Promise<
  Array<{
    topicId: string;
    topicName: string;
    papers: Array<{
      studentPaperId: string;
      date: Date;
      counts: Record<BinColor, number>;
      band: BandLevel;
    }>;
  }>
> {
  const results = await prisma.questionResult.findMany({
    where: { studentPaper: { tenantId, studentId }, question: { board, grade } },
    select: {
      finalBin: true,
      studentPaperId: true,
      studentPaper: { select: { submittedAt: true, startedAt: true } },
      question: {
        select: { subtopic: { select: { topic: { select: { id: true, name: true } } } } },
      },
    },
  });

  interface PaperAgg {
    studentPaperId: string;
    date: Date;
    counts: Record<BinColor, number>;
  }
  const topics = new Map<string, { topicName: string; papers: Map<string, PaperAgg> }>();

  for (const result of results) {
    const topic = result.question.subtopic.topic;
    const date = result.studentPaper.submittedAt ?? result.studentPaper.startedAt;
    const entry = topics.get(topic.id) ?? { topicName: topic.name, papers: new Map() };
    const paper =
      entry.papers.get(result.studentPaperId) ??
      ({
        studentPaperId: result.studentPaperId,
        date,
        counts: { GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 },
      } satisfies PaperAgg);
    paper.counts[result.finalBin] += 1;
    entry.papers.set(result.studentPaperId, paper);
    topics.set(topic.id, entry);
  }

  return [...topics.entries()].map(([topicId, entry]) => ({
    topicId,
    topicName: entry.topicName,
    papers: [...entry.papers.values()]
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map((paper) => ({
        studentPaperId: paper.studentPaperId,
        date: paper.date,
        counts: paper.counts,
        band: DOMINANT_TO_BAND[dominantBinOf(paper.counts)],
      })),
  }));
}

export async function computeEffort(
  tenantId: string,
  studentId: string,
  board: Board,
  grade: Grade,
): Promise<{
  totalHours: number;
  avgSessionMin: number;
  daysPerWeek: number;
}> {
  const sessions = await prisma.studentPaper.findMany({
    where: { tenantId, studentId, paper: { board, grade } },
    select: { totalTimeOnTask: true, startedAt: true },
  });

  const totalSeconds = sessions.reduce((acc, s) => acc + s.totalTimeOnTask, 0);
  const totalHours = Math.round((totalSeconds / 3600) * 10) / 10;
  const avgSessionMin = sessions.length ? Math.round(totalSeconds / sessions.length / 60) : 0;

  const days = new Set(sessions.map((s) => s.startedAt.toISOString().slice(0, 10)));
  let weeks = 1;
  if (sessions.length > 1) {
    const times = sessions.map((s) => s.startedAt.getTime());
    const spanDays = (Math.max(...times) - Math.min(...times)) / 86_400_000;
    weeks = Math.max(1, spanDays / 7);
  }
  const daysPerWeek = Math.round((days.size / weeks) * 10) / 10;

  return { totalHours, avgSessionMin, daysPerWeek };
}
