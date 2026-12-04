import { isEnabledQuestionType } from '@cwy/config/contracts';
import type { BankQuestionDTO, CustomPaperItem, PaperQuestionType } from '@/types';

export type { PaperQuestionType };

export const QUESTION_TYPE_LABEL: Record<PaperQuestionType, string> = {
  MCQ: 'Multiple choice',
  SHORT_DESC: 'Short answer',
  MEDIUM_DESC: 'Medium answer',
  LONG_DESC: 'Long answer',
};

export const QUESTION_TYPES: Array<{ value: PaperQuestionType; label: string }> = (
  Object.keys(QUESTION_TYPE_LABEL) as PaperQuestionType[]
)
  .filter((value) => isEnabledQuestionType(value))
  .map((value) => ({ value, label: QUESTION_TYPE_LABEL[value] }));

function inferredType(item: CustomPaperItem): PaperQuestionType {
  if (item.type) return item.type;
  const options = Array.isArray(item.options)
    ? item.options.filter((option) => option.trim().length > 0)
    : [];
  if (
    options.length >= 2 &&
    item.correctOptionIdx !== null &&
    item.correctOptionIdx !== undefined &&
    item.correctOptionIdx >= 0 &&
    item.correctOptionIdx < options.length
  ) {
    return 'MCQ';
  }
  const marks = item.marks ?? 1;
  if (marks <= 2) return 'SHORT_DESC';
  if (marks <= 4) return 'MEDIUM_DESC';
  return 'LONG_DESC';
}

export function normalizeItem(item: CustomPaperItem, index: number): CustomPaperItem {
  return {
    ...item,
    index,
    type: inferredType(item),
    question: item.question ?? '',
    answer: item.answer ?? '',
    marks: item.marks ?? 1,
    lightHint: item.lightHint || item.strongHint || '',
    strongHint: '',
    concept: item.concept ?? '',
    options: item.options ?? null,
    correctOptionIdx: item.correctOptionIdx ?? null,
    explanation: item.explanation ?? '',
    markingScheme: item.markingScheme ?? [],
    mistakes: item.mistakes ?? [],
    allocatedSeconds: item.allocatedSeconds ?? null,
    wordLimit: item.wordLimit ?? null,
    videoRef: item.videoRef ?? null,
    videos: item.videos ?? [],
    images: item.images ?? [],
    figures: item.figures ?? [],
    subtopicId: item.subtopicId ?? null,
    bankId: item.bankId ?? null,
    aiDrafted: item.aiDrafted ?? [],
  };
}

export const fromServer = (items: CustomPaperItem[]): CustomPaperItem[] =>
  items.map((item, position) => normalizeItem(item, position + 1));

export function defaultItem(index: number): CustomPaperItem {
  const type = QUESTION_TYPES[0]!.value;
  return normalizeItem(
    {
      index,
      type,
      question: '',
      answer: '',
      marks: 1,
      options: type === 'MCQ' ? ['', '', '', ''] : null,
    },
    index,
  );
}

function trimChoices(
  type: PaperQuestionType,
  raw: string[] | null | undefined,
  correct: number | null | undefined,
): { options: string[] | null; correctOptionIdx: number | null } {
  const original = Array.isArray(raw) ? raw : [];
  const selected =
    type === 'MCQ' && correct !== null && correct !== undefined
      ? original[correct]?.trim()
      : undefined;
  const options = type === 'MCQ' ? original.map((option) => option.trim()).filter(Boolean) : [];
  const index = selected ? options.indexOf(selected) : -1;
  return {
    options: type === 'MCQ' && options.length > 0 ? options : null,
    correctOptionIdx: index === -1 ? null : index,
  };
}

export function serializeItems(items: CustomPaperItem[]): CustomPaperItem[] {
  return items.map((item, position) => {
    const type = item.type ?? 'SHORT_DESC';
    const { options, correctOptionIdx } = trimChoices(type, item.options, item.correctOptionIdx);

    return {
      ...item,
      index: position + 1,
      type,
      question: item.question.trim(),
      answer: item.answer.trim(),
      marks: item.marks ?? null,
      lightHint: item.lightHint?.trim() ?? '',
      strongHint: '',
      concept: item.concept?.trim() ?? '',
      options,
      correctOptionIdx,
      explanation: item.explanation?.trim() ?? '',
      markingScheme: (item.markingScheme ?? [])
        .map((s) => ({ step: s.step.trim(), marks: Number(s.marks) || 0 }))
        .filter((s) => s.step),
      mistakes: (item.mistakes ?? []).map((m) => m.trim()).filter(Boolean),
      videoRef: item.videoRef?.trim() || null,
      similar: (item.similar ?? []).map((similar) => ({
        ...similar,
        ...trimChoices(type, similar.options, similar.correctOptionIdx),
        question: similar.question.trim(),
        answer: (similar.answer ?? '').trim(),
        lightHint: similar.lightHint?.trim() ?? '',
        explanation: similar.explanation?.trim() ?? '',
      })),
    };
  });
}

export function bankToItem(b: BankQuestionDTO, index: number): CustomPaperItem {
  return normalizeItem(
    {
      index,
      type: b.type,
      question: b.text,
      answer:
        b.type === 'MCQ' && b.options && b.correctOptionIdx !== null
          ? (b.options[b.correctOptionIdx] ?? b.correctAnswer)
          : b.correctAnswer,
      marks: b.maxMarks,
      lightHint: b.tipsText,
      strongHint: b.strongHintText,
      concept: b.subtopicName,
      subtopicId: b.subtopicId,
      options: b.options,
      correctOptionIdx: b.correctOptionIdx,
      explanation: b.explanation,
      markingScheme: b.markingScheme,
      mistakes: b.mistakes,
      allocatedSeconds: null,
      wordLimit: b.wordLimit,
      videoRef: b.videoRef,
      videos: b.videos ?? [],
      images: b.images ?? [],
      bankId: b.id,
      aiDrafted: [],
    },
    index,
  );
}

export { apiErrorMessage as messageFor } from '@/lib/api';
