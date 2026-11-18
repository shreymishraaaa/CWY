/**
 * Answer-key and learning-support redaction.
 *
 * This is a security boundary, not a formatting helper. Every route that serves
 * a `Question` to a client must project it through one of these functions.
 *
 * CONTRACT — worth stating precisely, because getting it wrong leaks an exam:
 *
 * - `correctOptionIdx` and `correctAnswer` are the answer key and are ALWAYS
 *   stripped. `correctOptionIdx` is the MCQ key specifically.
 * - `options` is display text and ships by design. Authors must therefore keep it
 *   a plain list of option strings and never embed which one is correct — no
 *   `isCorrect` flags or answer metadata inside the array. Every seeded and
 *   authored question follows this, and any future authoring tool must enforce it.
 * - Exam delivery strips every learning-support field as well, so hints and
 *   re-teach content never ship up front. They are revealed only as the attempt
 *   ladder unlocks them — see `supportAfterWrongAttempt` in `binAssignment.ts` and
 *   `revealSupportContent` in `support.ts`.
 * - The web client's `Question` contract reads `text`; the database column is
 *   `prompt`. `text` is mirrored here so questions actually render client-side.
 */

/** Learning-support fields revealed progressively by the attempt ladder. */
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

/**
 * Strip answer-key fields from a Question before it leaves the server.
 *
 * The client must NEVER see `correctOptionIdx` or `correctAnswer`
 * pre-submission.
 */
export function stripQuestionAnswerFields<
  T extends { correctOptionIdx?: unknown; correctAnswer?: unknown },
>(question: T): Omit<T, 'correctOptionIdx' | 'correctAnswer'> & { text: unknown } {
  const { correctOptionIdx: _idx, correctAnswer: _answer, ...safe } = question;
  return {
    ...safe,
    text: (question as { prompt?: unknown }).prompt,
  } as Omit<T, 'correctOptionIdx' | 'correctAnswer'> & { text: unknown };
}

/**
 * Strip a Question for EXAM delivery.
 *
 * Removes the answer key AND every learning-support field. Non-exam consumers
 * (practice, scaffold, dashboard) use their own projections and are unaffected.
 */
export function stripQuestionForExam<T extends Record<string, unknown>>(question: T): Partial<T> {
  const safe = stripQuestionAnswerFields(
    question as T & { correctOptionIdx?: unknown; correctAnswer?: unknown },
  ) as Record<string, unknown>;
  for (const field of ASSIST_FIELDS) delete safe[field];
  return safe as Partial<T>;
}
