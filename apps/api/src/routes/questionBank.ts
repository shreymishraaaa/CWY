import { Router, type Request } from 'express';
import { prisma } from '@cwy/db';
import {
  QUESTION_BANK_PRACTICE_MAX,
  questionBankPracticeBody,
  type QuestionBankItemDTO,
  type QuestionBankPracticeResult,
  type QuestionBankSource,
  type QuestionBankSubtopicDTO,
} from '@cwy/config/contracts';
import type { BinColor } from '@cwy/config';
import {
  QUESTION_BANK_PAPER_PREFIX,
  bankListOrder,
  bankPracticePaperId,
  bankSourceOf,
  buildBankTree,
  stripQuestionForExam,
} from '@cwy/core';
import { requireAuth, requireTenantContext, requireVerified } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';
import { questionsWithAnswerWithheld, studentScope } from '../lib/access';
import { withPictures } from '../lib/questionImages';
import { startPracticeSitting } from '../lib/practiceSitting';
import { classPaperOf, loadStudentBank, type StudentBank } from '../lib/questionBank';

/**
 * The student's question bank — Practice → Question bank.
 *
 * Browse what the student may practise by subject · unit · topic · sub-topic
 * (`lib/questionBank.ts` says what that is), and practise a question or a
 * sub-topic as a practice sitting on the exam ladder — which counts to
 * mastery, bins and task cards, as practice by topic does.
 *
 * A question whose answer must not reach this student yet — on a teacher's
 * paper they have not submitted, or in a sitting they have open — is listed
 * but locked, by the one rule every other surface uses
 * (`questionsWithAnswerWithheld`). Practising it would grade it on the spot
 * and reveal its answer at the third try.
 */
export const questionBankRouter: Router = Router();
questionBankRouter.use(requireAuth, requireTenantContext);

const NO_SCOPE = 'Finish onboarding to set your board and grade first.';

function bankFor(req: Request) {
  const s = studentScope(req);
  if (!s || !req.membership) return null;
  return loadStudentBank({
    tenant: req.tenant!,
    studentId: req.user!.id,
    membershipId: req.membership.id,
    board: s.board,
    grade: s.grade,
  });
}

/** One sub-topic's questions, in listing order, with where each came from. */
function nodeQuestions(bank: StudentBank, nodeId: string) {
  return bank.placements
    .filter((p) => p.nodeId === nodeId)
    .map((p) => {
      const q = bank.questions.get(p.questionId)!;
      const paper = p.fromTeacher ? classPaperOf(bank, q.id) : undefined;
      const source: QuestionBankSource = bankSourceOf(q, paper?.title);
      return { id: q.id, source, frequencyCount: q.frequencyCount, paper };
    })
    .sort(bankListOrder);
}

/** Why a withheld question cannot be practised yet, in the student's words. */
function lockReason(paper: { title: string; sat: boolean } | undefined): string {
  return paper && !paper.sat
    ? `Opens once you have submitted “${paper.title}”.`
    : 'It is in a test you have open. Finish that first.';
}

/** GET /api/v1/question-bank/tree */
questionBankRouter.get(
  '/tree',
  rateLimit({ windowMs: 60_000, max: 60, label: 'question-bank-tree', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const bank = await bankFor(req);
    if (!bank) return fail(res, 400, NO_SCOPE);
    ok(res, buildBankTree(bank.nodes, bank.placements));
  }),
);

/** GET /api/v1/question-bank/subtopics/:id — one sub-topic's questions. */
questionBankRouter.get(
  '/subtopics/:id',
  rateLimit({ windowMs: 60_000, max: 60, label: 'question-bank-list', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const bank = await bankFor(req);
    if (!bank) return fail(res, 400, NO_SCOPE);
    const node = bank.nodes.get(param(req, 'id'));
    if (!node) return fail(res, 404, 'Sub-topic not found in your question bank.');

    const listed = nodeQuestions(bank, node.id);
    const ids = listed.map((q) => q.id);
    const [rows, withheld, cards, unfinished] = await Promise.all([
      prisma.question.findMany({ where: { id: { in: ids } } }),
      questionsWithAnswerWithheld(req.tenant!.id, req.user!.id, ids),
      prisma.taskCard.findMany({
        where: { tenantId: req.tenant!.id, studentId: req.user!.id, questionId: { in: ids } },
        select: { questionId: true, currentBin: true },
      }),
      // Bank practice started and left: it holds its questions' answers back
      // until it is finished, so the list offers to carry on there.
      prisma.studentPaper.findMany({
        where: {
          tenantId: req.tenant!.id,
          studentId: req.user!.id,
          status: 'in_progress',
          paper: { id: { startsWith: QUESTION_BANK_PAPER_PREFIX }, questionIds: { hasSome: ids } },
        },
        orderBy: { startedAt: 'desc' },
        select: { id: true, paper: { select: { questionIds: true } } },
      }),
    ]);
    const rowOf = new Map(rows.map((r) => [r.id, r]));
    const binOf = new Map(cards.map((c) => [c.questionId, c.currentBin as BinColor]));
    const resumeOf = new Map<string, string>();
    for (const sitting of unfinished) {
      for (const id of sitting.paper.questionIds)
        if (!resumeOf.has(id)) resumeOf.set(id, sitting.id);
    }
    // The answer key and the help never ship here: the same projection as an exam.
    const served = await withPictures(
      listed.map((q) =>
        stripQuestionForExam(rowOf.get(q.id)! as unknown as Record<string, unknown>),
      ),
    );

    const items = listed.map((q, i): QuestionBankItemDTO => ({
      question: served[i] as unknown as QuestionBankItemDTO['question'],
      source: q.source,
      difficulty: rowOf.get(q.id)!.difficulty,
      bin: binOf.get(q.id) ?? null,
      locked: !withheld.has(q.id)
        ? null
        : resumeOf.has(q.id)
          ? 'You started practising this. Carry on where you left off.'
          : lockReason(q.paper),
      resume: withheld.has(q.id) ? (resumeOf.get(q.id) ?? null) : null,
    }));
    const body: QuestionBankSubtopicDTO = {
      subtopicId: node.id,
      name: node.name,
      topicName: node.topic.name,
      unitName: node.topic.unit.name,
      subjectName: node.topic.unit.subject.name,
      items,
    };
    ok(res, body);
  }),
);

/**
 * POST /api/v1/question-bank/practice — practise from one sub-topic: the
 * questions named, or every open one (up to the maximum). Answers a sitting to
 * open at `/exam/:id`.
 */
questionBankRouter.post(
  '/practice',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'question-bank-practice', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = questionBankPracticeBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose a sub-topic, or questions from it.');
    const s = studentScope(req);
    const bank = await bankFor(req);
    if (!s || !bank) return fail(res, 400, NO_SCOPE);
    const node = bank.nodes.get(parsed.data.subtopicId);
    if (!node) return fail(res, 404, 'Sub-topic not found in your question bank.');

    const listed = nodeQuestions(bank, node.id);
    const asked = parsed.data.questionIds;
    // A named question must be one this student's bank lists HERE — an id is a
    // candidate, never authority.
    if (asked && asked.some((id) => !listed.some((q) => q.id === id))) {
      return fail(res, 404, 'Question not found in your question bank.');
    }
    const candidates = asked ? listed.filter((q) => asked.includes(q.id)) : listed;
    const withheld = await questionsWithAnswerWithheld(
      req.tenant!.id,
      req.user!.id,
      candidates.map((q) => q.id),
    );
    const blocked = candidates.find((q) => withheld.has(q.id));
    if (asked && blocked) return fail(res, 409, lockReason(blocked.paper));
    const open = candidates.filter((q) => !withheld.has(q.id)).slice(0, QUESTION_BANK_PRACTICE_MAX);
    if (open.length === 0) {
      return fail(
        res,
        409,
        blocked ? lockReason(blocked.paper) : 'There is nothing to practise here yet.',
      );
    }

    const rows = await prisma.question.findMany({
      where: { id: { in: open.map((q) => q.id) } },
      select: { id: true, maxMarks: true, allocatedSeconds: true },
    });
    const rowOf = new Map(rows.map((r) => [r.id, r]));
    const questions = open.map((q) => rowOf.get(q.id)!);

    const { session } = await startPracticeSitting({
      tenantId: req.tenant!.id,
      studentId: req.user!.id,
      paperId: bankPracticePaperId(
        req.tenant!.id,
        questions.map((q) => q.id),
      ),
      title: `Question bank · ${node.name}`,
      subjectId: node.topic.unit.subject.id,
      board: s.board,
      grade: s.grade,
      questions,
      // It may carry the school's own questions, so it is the school's.
      ownedByTenant: true,
      createdBy: req.user!.id,
    });
    const body: QuestionBankPracticeResult = {
      studentPaperId: session.id,
      questionCount: questions.length,
    };
    ok(res, body, 201);
  }),
);
