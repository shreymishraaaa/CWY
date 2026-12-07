import { z } from 'zod';
import type { BinColor } from '../constants';
import type { Question } from './domain';

export const QUESTION_BANK_PRACTICE_MAX = 20;

export const questionBankPracticeBody = z.object({
  subtopicId: z.string().min(1),
  questionIds: z.array(z.string().min(1)).min(1).max(QUESTION_BANK_PRACTICE_MAX).optional(),
});
export type QuestionBankPracticeBody = z.infer<typeof questionBankPracticeBody>;

export interface QuestionBankPracticeResult {
  studentPaperId: string;
  questionCount: number;
}

export interface QuestionBankSubtopicNode {
  subtopicId: string;
  name: string;
  questionCount: number;
  fromTeachers: number;
}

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

export interface QuestionBankTreeDTO {
  subjects: QuestionBankSubjectNode[];
}

export type QuestionBankSource =
  | { kind: 'CWY' }
  | { kind: 'PAST_PAPER'; years: number[] }
  | { kind: 'TEACHER'; paperTitle: string };

export interface QuestionBankItemDTO {
  question: Question;
  source: QuestionBankSource;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD' | null;
  bin: BinColor | null;
  locked: string | null;
  resume: string | null;
}

export interface QuestionBankSubtopicDTO {
  subtopicId: string;
  name: string;
  topicName: string;
  unitName: string;
  subjectName: string;
  items: QuestionBankItemDTO[];
}
