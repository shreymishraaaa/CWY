/**
 * The student's question bank — Practice → Question bank.
 *
 * Every question a student may practise outside a paper, filed where it sits
 * in the curriculum (subject · unit · topic · sub-topic):
 *
 *  - CWY's own bank — sets the platform publishes as a bank, past board papers
 *    and authored questions — for every student on the cohort, within what
 *    their school offers;
 *  - the questions of the papers their teachers set for THEIR class. A paper
 *    and its questions are two features: the paper is sat as a paper, and its
 *    questions are practised here, one at a time or a sub-topic at once. Until
 *    the student has sat that paper its questions are listed but locked — an
 *    answer learnt here would be an answer to the paper.
 *
 * Practising runs a practice sitting on the exam ladder (three tries, help,
 * similar questions), so it counts to mastery — bins and task cards — the way
 * practice by topic does.
 */
import { z } from 'zod';
import type { BinColor } from '../constants';
import type { Question } from './domain';

/** Questions in one practice sitting started from the bank. */
export const QUESTION_BANK_PRACTICE_MAX = 20;

/**
 * `POST /question-bank/practice` — practise one sub-topic's bank: the listed
 * questions, or all of them that are open (up to the maximum).
 */
export const questionBankPracticeBody = z.object({
  subtopicId: z.string().min(1),
  questionIds: z.array(z.string().min(1)).min(1).max(QUESTION_BANK_PRACTICE_MAX).optional(),
});
export type QuestionBankPracticeBody = z.infer<typeof questionBankPracticeBody>;

export interface QuestionBankPracticeResult {
  /** The sitting to open at `/exam/:id`. */
  studentPaperId: string;
  questionCount: number;
}

export interface QuestionBankSubtopicNode {
  subtopicId: string;
  name: string;
  questionCount: number;
  /** Of those, from papers the student's teachers set. */
  fromTeachers: number;
}

/** A Chapter in the schema, shown as "Topic". */
export interface QuestionBankTopicNode {
  topicId: string;
  name: string;
  questionCount: number;
  subtopics: QuestionBankSubtopicNode[];
}

export interface QuestionBankUnitNode {
  unitId: string;
  name: string;
  topics: QuestionBankTopicNode[];
}

export interface QuestionBankSubjectNode {
  subjectId: string;
  name: string;
  questionCount: number;
  units: QuestionBankUnitNode[];
}

/** `GET /question-bank/tree` — only branches that hold a question. */
export interface QuestionBankTreeDTO {
  subjects: QuestionBankSubjectNode[];
}

/** Where a bank question came from, as the student is told. */
export type QuestionBankSource =
  | { kind: 'CWY' }
  | { kind: 'PAST_PAPER'; years: number[] }
  | { kind: 'TEACHER'; paperTitle: string };

export interface QuestionBankItemDTO {
  /** As an exam serves it: no answer key, no help, pictures signed. */
  question: Question;
  source: QuestionBankSource;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD' | null;
  /** The student's bin for it — their task card — or null when never tried. */
  bin: BinColor | null;
  /** Why it cannot be practised now, or null when it can. */
  locked: string | null;
  /**
   * An unfinished practice sitting from the bank that holds it — started and
   * left. Its answer is withheld while that sitting is open, so the way on is
   * to carry on there, not to start again.
   */
  resume: string | null;
}

/** `GET /question-bank/subtopics/:id` */
export interface QuestionBankSubtopicDTO {
  subtopicId: string;
  name: string;
  topicName: string;
  unitName: string;
  subjectName: string;
  items: QuestionBankItemDTO[];
}
