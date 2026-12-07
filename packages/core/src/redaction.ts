export const ASSIST_FIELDS = [
  'tipsText',
  'strongHintText',
  'theoryRef',
  'videoRef',
  'videos',
  'workedExamples',
  'markingScheme',
  'commonErrors',
  'scaffoldSetRef',
] as const;

export function stripQuestionAnswerFields<
  T extends { correctOptionIdx?: unknown; correctAnswer?: unknown },
>(question: T): Omit<T, 'correctOptionIdx' | 'correctAnswer'> & { text: unknown } {
  const { correctOptionIdx: _idx, correctAnswer: _answer, ...safe } = question;
  return {
    ...safe,
    text: (question as { prompt?: unknown }).prompt,
  } as Omit<T, 'correctOptionIdx' | 'correctAnswer'> & { text: unknown };
}

export function stripQuestionForExam<T extends Record<string, unknown>>(question: T): Partial<T> {
  const safe = stripQuestionAnswerFields(
    question as T & { correctOptionIdx?: unknown; correctAnswer?: unknown },
  ) as Record<string, unknown>;
  for (const field of ASSIST_FIELDS) delete safe[field];
  return safe as Partial<T>;
}
