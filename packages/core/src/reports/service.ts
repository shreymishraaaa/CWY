import { prisma, resourcePicksOf } from '@cwy/db';
import type {
  BinColor,
  HomeworkDraft,
  HomeworkItem,
  PaperMode,
  StudentHomework,
  Grade,
} from '@cwy/config/contracts';
import { gradeLabel, HOMEWORK_CAP_SECONDS, paperCodeFor } from '@cwy/config/contracts';
import { resolveStudentNames } from '../students';
import type {
  PaperSitting,
  SittingQuestion,
  SittingResult,
  SittingStudent,
  StudentSitting,
} from './actionPlans';
import { buildStudentActionPlan } from './actionPlans';
import type { SheetInput, SheetQuestion } from './masterySheet';
import {
  assignedItems,
  bucketItems,
  capItems,
  draftMessage,
  forStudent,
  homeworkFlags,
  itemLabel,
} from './homework';

export interface SittingTarget {
  paperId: string;
  classroomId: string | null;
}

const targetKey = (t: SittingTarget) => `${t.paperId}:${t.classroomId ?? ''}`;

const gradeSection = (grade: Grade, section: string | null | undefined): string =>
  `Grade ${gradeLabel(grade)}${section ? ` · ${section}` : ''}`;

function asCommonErrors(value: unknown[]): { description: string; weight: number }[] {
  return value
    .map((entry) =>
      typeof entry === 'string'
        ? { description: entry, weight: 1 }
        : typeof entry === 'object' && entry !== null
          ? {
              description: String((entry as { description?: unknown }).description ?? ''),
              weight: Number((entry as { weight?: unknown }).weight ?? 1) || 1,
            }
          : null,
    )
    .filter((e): e is { description: string; weight: number } => Boolean(e?.description));
}

async function loadQuestions(ids: string[]) {
  const rows = await prisma.question.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: {
      id: true,
      type: true,
      prompt: true,
      maxMarks: true,
      allocatedSeconds: true,
      frequencyCount: true,
      videoRef: true,
      commonErrors: true,
      markingScheme: true,
      subtopicId: true,
      subtopic: {
        select: {
          name: true,
          topic: {
            select: {
              id: true,
              name: true,
              order: true,
              unit: { select: { id: true, name: true, order: true } },
            },
          },
        },
      },
    },
  });
  return new Map(rows.map((q) => [q.id, q]));
}

type QuestionRow =
  Awaited<ReturnType<typeof loadQuestions>> extends Map<string, infer R> ? R : never;

function sittingQuestions(
  questionIds: string[],
  byId: Map<string, QuestionRow>,
): SittingQuestion[] {
  return questionIds.flatMap((id, i): SittingQuestion[] => {
    const q = byId.get(id);
    if (!q) return [];
    return [
      {
        id: q.id,
        qNumber: i + 1,
        type: q.type,
        maxMarks: q.maxMarks,
        allocatedSeconds: q.allocatedSeconds,
        subtopicId: q.subtopicId,
        subtopicName: q.subtopic.name,
        topicId: q.subtopic.topic.id,
        topicName: q.subtopic.topic.name,
        topicOrder: q.subtopic.topic.order,
        unitId: q.subtopic.topic.unit.id,
        unitName: q.subtopic.topic.unit.name,
        unitOrder: q.subtopic.topic.unit.order,
        commonErrors: asCommonErrors(q.commonErrors as unknown[]),
        markingScheme: q.markingScheme,
      },
    ];
  });
}

async function secondsBySessionQuestion(spIds: string[]): Promise<Map<string, number>> {
  if (spIds.length === 0) return new Map();
  const sums = await prisma.attempt.groupBy({
    by: ['studentPaperId', 'questionId'],
    where: { studentPaperId: { in: spIds } },
    _sum: { secondsTaken: true },
  });
  return new Map(
    sums.map((s) => [`${s.studentPaperId}:${s.questionId}`, s._sum.secondsTaken ?? 0]),
  );
}

async function rosterEntries(
  tenantId: string,
  studentIds: string[],
): Promise<Map<string, SittingStudent>> {
  const names = await resolveStudentNames(studentIds);
  const profiles = studentIds.length
    ? await prisma.tenantMembership.findMany({
        where: { tenantId, userId: { in: studentIds } },
        select: { userId: true, studentProfile: { select: { rollNumber: true } } },
      })
    : [];
  const roll = new Map(profiles.map((p) => [p.userId, p.studentProfile?.rollNumber ?? null]));
  return new Map(
    studentIds.map((id) => [
      id,
      { id, name: names.get(id) ?? id, rollNumber: roll.get(id) ?? '—' },
    ]),
  );
}

export async function loadPaperSittings(
  tenantId: string,
  targets: SittingTarget[],
): Promise<Map<string, PaperSitting>> {
  const out = new Map<string, PaperSitting>();
  if (targets.length === 0) return out;

  const paperIds = [...new Set(targets.map((t) => t.paperId))];
  const classroomIds = [
    ...new Set(targets.map((t) => t.classroomId).filter((id): id is string => Boolean(id))),
  ];

  const [papers, classrooms, principal] = await Promise.all([
    prisma.paper.findMany({
      where: { id: { in: paperIds }, OR: [{ visibility: 'GLOBAL' }, { ownerTenantId: tenantId }] },
      select: {
        id: true,
        title: true,
        board: true,
        grade: true,
        mode: true,
        createdAt: true,
        totalMarks: true,
        questionIds: true,
        subjectId: true,
        subject: { select: { name: true } },
        createdBy: true,
        classroomId: true,
      },
    }),
    classroomIds.length
      ? prisma.classroom.findMany({
          where: { id: { in: classroomIds }, tenantId },
          select: {
            id: true,
            name: true,
            section: true,
            grade: true,
            archivedAt: true,
            enrollments: {
              where: {
                tenantId,
                membership: { tenantId, role: 'STUDENT' },
                OR: [
                  { classroom: { archivedAt: { not: null } } },
                  { leftAt: null, membership: { status: 'ACTIVE' } },
                ],
              },
              select: { enrolledAt: true, leftAt: true, membership: { select: { userId: true } } },
            },
            teacherScope: {
              where: { tenantId },
              select: {
                subjectId: true,
                subject: { select: { name: true } },
                membership: { select: { user: { select: { name: true } } } },
              },
            },
          },
        })
      : Promise.resolve([]),
    prisma.tenantMembership.findFirst({
      where: { tenantId, role: 'SCHOOL_ADMIN', status: 'ACTIVE' },
      orderBy: { joinedAt: 'asc' },
      select: { user: { select: { name: true } } },
    }),
  ]);

  const paperById = new Map(papers.map((p) => [p.id, p]));
  const uploaders = await prisma.tenantMembership.findMany({
    where: {
      tenantId,
      role: 'TEACHER',
      userId: { in: [...new Set(papers.map((p) => p.createdBy))] },
    },
    select: { userId: true, user: { select: { name: true } } },
  });
  const uploaderName = new Map(uploaders.map((m) => [m.userId, m.user.name]));
  const classroomById = new Map(classrooms.map((c) => [c.id, c]));

  const sittingsQuery = await prisma.studentPaper.findMany({
    where: { tenantId, paperId: { in: paperIds } },
    orderBy: { startedAt: 'desc' },
    select: { id: true, studentId: true, paperId: true, status: true, startedAt: true },
  });
  const latestByTarget = new Map<string, Map<string, (typeof sittingsQuery)[number]>>();
  for (const target of targets) {
    const room = target.classroomId ? classroomById.get(target.classroomId) : null;
    const roster = room ? new Map(room.enrollments.map((e) => [e.membership.userId, e])) : null;
    const latest = new Map<string, (typeof sittingsQuery)[number]>();
    for (const sp of sittingsQuery) {
      if (sp.paperId !== target.paperId || latest.has(sp.studentId)) continue;
      if (target.classroomId && !roster?.has(sp.studentId)) continue;
      const enrollment = roster?.get(sp.studentId);
      if (
        room?.archivedAt &&
        enrollment &&
        (sp.startedAt < enrollment.enrolledAt ||
          sp.startedAt > (enrollment.leftAt ?? room.archivedAt))
      )
        continue;
      latest.set(sp.studentId, sp);
    }
    latestByTarget.set(targetKey(target), latest);
  }

  const rosterIdsFor = (t: SittingTarget): string[] => {
    if (t.classroomId) {
      const room = classroomById.get(t.classroomId);
      return room ? room.enrollments.map((e) => e.membership.userId) : [];
    }
    return [...latestByTarget.get(targetKey(t))!.keys()];
  };

  const allStudentIds = [...new Set(targets.flatMap(rosterIdsFor))];
  const spIds = [
    ...new Set(
      [...latestByTarget.values()].flatMap((latest) => [...latest.values()].map((sp) => sp.id)),
    ),
  ];

  const [questions, results, seconds, people, pending] = await Promise.all([
    loadQuestions(papers.flatMap((p) => p.questionIds)),
    spIds.length
      ? prisma.questionResult.findMany({
          where: { studentPaperId: { in: spIds } },
          select: {
            studentPaperId: true,
            questionId: true,
            finalBin: true,
            earnedMarks: true,
            overTime: true,
          },
        })
      : Promise.resolve([]),
    secondsBySessionQuestion(spIds),
    rosterEntries(tenantId, allStudentIds),
    prisma.attempt.findMany({
      where: { studentPaperId: { in: spIds }, isCorrect: null },
      select: { studentPaperId: true, questionId: true },
    }),
  ]);

  const resultsBySp = new Map<string, Map<string, SittingResult>>();
  for (const r of results) {
    const map = resultsBySp.get(r.studentPaperId) ?? new Map<string, SittingResult>();
    map.set(r.questionId, {
      bin: r.finalBin,
      earnedMarks: r.earnedMarks,
      overTime: r.overTime,
      secondsTaken: seconds.get(`${r.studentPaperId}:${r.questionId}`) ?? 0,
    });
    resultsBySp.set(r.studentPaperId, map);
  }

  const pendingBySp = new Map<string, Set<string>>();
  for (const attempt of pending) {
    if (resultsBySp.get(attempt.studentPaperId)?.has(attempt.questionId)) continue;
    const pendingQuestions = pendingBySp.get(attempt.studentPaperId) ?? new Set<string>();
    pendingQuestions.add(attempt.questionId);
    pendingBySp.set(attempt.studentPaperId, pendingQuestions);
  }

  for (const target of targets) {
    const paper = paperById.get(target.paperId);
    if (!paper) continue;
    const room = target.classroomId ? classroomById.get(target.classroomId) : null;
    if (target.classroomId && !room) continue;

    const rosterIds = rosterIdsFor(target);
    const roster = rosterIds
      .map((id) => people.get(id))
      .filter((s): s is SittingStudent => Boolean(s))
      .sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));

    const sittings = new Map<string, StudentSitting>();
    for (const student of roster) {
      const sp = latestByTarget.get(targetKey(target))!.get(student.id);
      if (!sp) continue;
      sittings.set(student.id, {
        studentPaperId: sp.id,
        submitted: sp.status === 'submitted',
        results: resultsBySp.get(sp.id) ?? new Map(),
        pendingQuestionIds: pendingBySp.get(sp.id) ?? new Set(),
      });
    }

    const homeClass = !paper.classroomId || room?.id === paper.classroomId;
    const uploadedBy = homeClass ? uploaderName.get(paper.createdBy) : undefined;
    const subjectTeachers = uploadedBy
      ? [uploadedBy]
      : room
        ? [
            ...new Set(
              room.teacherScope
                .filter(
                  (s) => s.subjectId === paper.subjectId || s.subject.name === paper.subject.name,
                )
                .map((s) => s.membership.user.name),
            ),
          ]
        : [];

    out.set(targetKey(target), {
      header: {
        paperId: paper.id,
        paperCode: paperCodeFor(paper.id),
        paperTitle: paper.title,
        subject: paper.subject.name,
        board: paper.board,
        grade: paper.grade,
        mode: paper.mode as PaperMode,
        classroomId: room?.id ?? null,
        gradeSection: gradeSection(room?.grade ?? paper.grade, room?.section),
        className: room?.name ?? 'Everyone in this workspace',
        principal: principal?.user.name ?? '—',
        subjectTeacher: subjectTeachers.join(', ') || '—',
        date: paper.createdAt.toISOString(),
        totalMarks: paper.totalMarks,
      },
      subjectId: paper.subjectId,
      subjectName: paper.subject.name,
      questions: sittingQuestions(paper.questionIds, questions),
      roster,
      sittings,
    });
  }
  return out;
}

export async function loadPaperSitting(
  tenantId: string,
  target: SittingTarget,
): Promise<PaperSitting | null> {
  return (await loadPaperSittings(tenantId, [target])).get(targetKey(target)) ?? null;
}

export async function loadMasterySheetInput(
  tenantId: string,
  studentPaperId: string,
): Promise<SheetInput | null> {
  const sp = await prisma.studentPaper.findFirst({
    where: { id: studentPaperId, tenantId },
    select: {
      id: true,
      studentId: true,
      submittedAt: true,
      paper: {
        select: {
          title: true,
          board: true,
          grade: true,
          mode: true,
          questionIds: true,
          subject: { select: { name: true } },
        },
      },
    },
  });
  if (!sp) return null;

  const [questions, results, seconds, cards, names, membership, pending] = await Promise.all([
    loadQuestions(sp.paper.questionIds),
    prisma.questionResult.findMany({
      where: { studentPaperId: sp.id },
      select: {
        questionId: true,
        finalBin: true,
        earnedMarks: true,
        attemptsUsed: true,
        overTime: true,
      },
    }),
    secondsBySessionQuestion([sp.id]),
    prisma.taskCard.findMany({
      where: { tenantId, studentId: sp.studentId, questionId: { in: sp.paper.questionIds } },
      select: { questionId: true, currentBin: true },
    }),
    resolveStudentNames([sp.studentId]),
    prisma.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId: sp.studentId } },
      select: {
        studentProfile: { select: { section: true } },
        classroomEnrollment: {
          where: { leftAt: null, classroom: { archivedAt: null } },
          select: { classroom: { select: { section: true } } },
          take: 1,
        },
      },
    }),
    prisma.attempt.findMany({
      where: { studentPaperId: sp.id, isCorrect: null },
      select: { questionId: true, reviewReason: true },
    }),
  ]);

  const subtopicIds = [...new Set([...questions.values()].map((q) => q.subtopicId))];
  const picks = await videoPickCounts(tenantId, subtopicIds);
  const inReview = new Set(cards.filter((c) => c.currentBin !== 'GREEN').map((c) => c.questionId));

  const sheetQuestions: SheetQuestion[] = sp.paper.questionIds.flatMap((id, i) => {
    const q = questions.get(id);
    if (!q) return [];
    return [
      {
        id: q.id,
        qNumber: i + 1,
        prompt: q.prompt ?? '',
        type: q.type,
        maxMarks: q.maxMarks,
        allocatedSeconds: q.allocatedSeconds,
        subtopicId: q.subtopicId,
        subtopicName: q.subtopic.name,
        topicName: q.subtopic.topic.name,
        unitId: q.subtopic.topic.unit.id,
        unitName: q.subtopic.topic.unit.name,
        frequencyCount: q.frequencyCount,
        commonError: asCommonErrors(q.commonErrors as unknown[])[0]?.description ?? null,
        videosOnHand: (q.videoRef ? 1 : 0) + (picks.get(q.subtopicId) ?? 0),
      },
    ];
  });

  const section =
    membership?.classroomEnrollment[0]?.classroom.section ?? membership?.studentProfile?.section;

  return {
    studentPaperId: sp.id,
    studentId: sp.studentId,
    studentName: names.get(sp.studentId) ?? 'Student',
    gradeSection: gradeSection(sp.paper.grade, section),
    subject: sp.paper.subject.name,
    paperTitle: sp.paper.title,
    board: sp.paper.board,
    grade: sp.paper.grade,
    mode: sp.paper.mode as PaperMode,
    submittedAt: sp.submittedAt?.toISOString() ?? null,
    questions: sheetQuestions,
    pendingReviews: new Map(pending.map((a) => [a.questionId, a.reviewReason ?? 'grading'])),
    results: new Map(
      results.map((r) => [
        r.questionId,
        {
          bin: r.finalBin,
          earnedMarks: r.earnedMarks,
          attemptsUsed: r.attemptsUsed,
          overTime: r.overTime,
          secondsTaken: seconds.get(`${sp.id}:${r.questionId}`) ?? 0,
          inReview: inReview.has(r.questionId),
        },
      ]),
    ),
  };
}

async function videoPickCounts(
  tenantId: string,
  subtopicIds: string[],
): Promise<Map<string, number>> {
  const picks = await resourcePicksOf(prisma, tenantId, subtopicIds, 'VIDEO');
  return new Map([...picks].map(([subtopicId, list]) => [subtopicId, list.length]));
}

export async function loadStudentSheetInputs(
  tenantId: string,
  studentId: string,
  subjectNames: Set<string> | null,
): Promise<(SheetInput & { paperId: string; date: string })[]> {
  const sps = await prisma.studentPaper.findMany({
    where: { tenantId, studentId },
    orderBy: { startedAt: 'desc' },
    select: {
      id: true,
      paperId: true,
      startedAt: true,
      paper: { select: { subject: { select: { name: true } } } },
    },
  });
  const seen = new Set<string>();
  const kept = sps.filter((sp) => {
    if (seen.has(sp.paperId)) return false;
    seen.add(sp.paperId);
    return !subjectNames || subjectNames.has(sp.paper.subject.name);
  });

  const inputs = await Promise.all(kept.map((sp) => loadMasterySheetInput(tenantId, sp.id)));
  return inputs.flatMap((input, i) =>
    input && (input.results.size > 0 || input.pendingReviews?.size)
      ? [{ ...input, paperId: kept[i]!.paperId, date: kept[i]!.startedAt.toISOString() }]
      : [],
  );
}

async function practicePicks(
  tenantId: string,
  subtopicIds: string[],
): Promise<Map<string, string[]>> {
  const picks = await resourcePicksOf(prisma, tenantId, subtopicIds, 'PRACTICE');
  return new Map([...picks].map(([subtopicId, list]) => [subtopicId, list.map((p) => p.url)]));
}

const subtopicNameFor = (sitting: PaperSitting) => {
  const names = new Map(sitting.questions.map((q) => [q.subtopicId, q.subtopicName]));
  return (item: HomeworkItem) => (item.subtopicId && names.get(item.subtopicId)) || 'this topic';
};

export async function generateBucketHomework(
  tenantId: string,
  sitting: PaperSitting,
  teacherId: string,
): Promise<HomeworkDraft[]> {
  const [videos, picks] = await Promise.all([
    prisma.question.findMany({
      where: { id: { in: sitting.questions.map((q) => q.id) } },
      select: { id: true, videoRef: true },
    }),
    practicePicks(tenantId, [...new Set(sitting.questions.map((q) => q.subtopicId))]),
  ]);
  const videoOf = new Map(videos.map((v) => [v.id, v.videoRef]));
  const topicOf = subtopicNameFor(sitting);
  const paperId = sitting.header.paperId;

  const drafts: HomeworkDraft[] = [];
  for (const student of sitting.roster) {
    const plan = buildStudentActionPlan(sitting, student.id);
    if (!plan) continue;
    const rows = sitting.questions.map((q) => ({
      questionId: q.id,
      subtopicId: q.subtopicId,
      bin: (sitting.sittings.get(student.id)?.results.get(q.id)?.bin ?? null) as BinColor | null,
      videoRef: videoOf.get(q.id) ?? null,
    }));

    const { items, heldBack } = capItems(assignedItems(rows, picks), bucketItems(rows));
    const flags = homeworkFlags(plan.binCounts);
    const message = draftMessage({
      firstName: student.name.split(' ')[0] ?? student.name,
      paperTitle: sitting.header.paperTitle,
      items,
      heldBack,
      flags,
      topicOf,
    });
    const estTotalSeconds = items.reduce((s, i) => s + i.estSeconds, 0);
    const draftedAt = new Date();

    const hw = await prisma.homework.upsert({
      where: { tenantId_paperId_studentId: { tenantId, paperId, studentId: student.id } },
      create: {
        tenantId,
        studentId: student.id,
        paperId,
        teacherId,
        board: sitting.header.board,
        grade: sitting.header.grade,
        items: items as unknown as object[],
        estTotalSeconds,
        timeCap: HOMEWORK_CAP_SECONDS,
        flags,
        message,
        heldBack,
        draftedAt,
        status: 'PREVIEW',
      },
      update: {
        teacherId,
        items: items as unknown as object[],
        estTotalSeconds,
        timeCap: HOMEWORK_CAP_SECONDS,
        flags,
        message,
        heldBack,
        draftedAt,
      },
      select: { id: true, sentAt: true },
    });

    drafts.push({
      homeworkId: hw.id,
      studentId: student.id,
      paperId,
      paperTitle: sitting.header.paperTitle,
      items: items.map((item) => ({ ...item, label: itemLabel(item, topicOf(item)) })),
      estTotalSeconds,
      heldBack,
      flags,
      message,
      draftedAt: draftedAt.toISOString(),
      sentAt: hw.sentAt?.toISOString() ?? null,
    });
  }
  return drafts;
}

export async function sendHomework(
  tenantId: string,
  homeworkId: string,
  body: { keep: number[]; message: string; draftedAt: string },
): Promise<{ sentAt: string } | null> {
  const draftedAt = new Date(body.draftedAt);
  const homework = await prisma.homework.findFirst({
    where: { id: homeworkId, tenantId, draftedAt },
    select: { items: true },
  });
  if (!homework) return null;
  const draft = homework.items as unknown as HomeworkItem[];
  const kept = [...new Set(body.keep)]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < draft.length)
    .sort((a, b) => a - b)
    .map((i) => draft[i]!);
  const sentAt = new Date();
  const { count } = await prisma.homework.updateMany({
    where: { id: homeworkId, tenantId, draftedAt },
    data: {
      sentItems: kept as unknown as object[],
      sentMessage: body.message.trim(),
      status: 'SENT',
      sentAt,
    },
  });
  return count ? { sentAt: sentAt.toISOString() } : null;
}

export async function listStudentHomework(
  tenantId: string,
  studentId: string,
): Promise<StudentHomework[]> {
  const rows = await prisma.homework.findMany({
    where: { tenantId, studentId, status: { in: ['SENT', 'COMPLETED'] }, sentAt: { not: null } },
    orderBy: { sentAt: 'desc' },
    take: 20,
    select: {
      id: true,
      paperId: true,
      sentItems: true,
      sentMessage: true,
      sentAt: true,
      teacher: { select: { name: true } },
    },
  });
  const items = rows.flatMap((r) => r.sentItems as unknown as HomeworkItem[]);
  const [papers, subtopics] = await Promise.all([
    prisma.paper.findMany({
      where: { id: { in: rows.map((r) => r.paperId) } },
      select: { id: true, title: true },
    }),
    prisma.subTopic.findMany({
      where: {
        id: { in: [...new Set(items.map((i) => i.subtopicId).filter((id): id is string => !!id))] },
      },
      select: { id: true, name: true },
    }),
  ]);
  const titleOf = new Map(papers.map((p) => [p.id, p.title]));
  const nameOf = new Map(subtopics.map((s) => [s.id, s.name]));

  return rows.map((r) => ({
    homeworkId: r.id,
    paperId: r.paperId,
    paperTitle: titleOf.get(r.paperId) ?? 'a paper',
    teacherName: r.teacher.name,
    message: r.sentMessage ?? '',
    items: (r.sentItems as unknown as HomeworkItem[]).map((item) =>
      forStudent(item, (item.subtopicId && nameOf.get(item.subtopicId)) || 'this topic'),
    ),
    sentAt: r.sentAt!.toISOString(),
  }));
}
