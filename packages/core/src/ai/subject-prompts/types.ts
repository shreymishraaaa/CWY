/**
 * One subject's guidance for one class, read into the similar-questions
 * system prompt. A new file is listed in ./index.ts.
 */
export interface SubjectPrompt {
  /** The subject's slug, exactly as `Subject.slug` stores it: 'mathematics'. */
  subject: string;
  /** The class, as `gradeLabel()` prints the grade code: '10', '12'. */
  grade: string;
  /**
   * What a similar question in this subject at this class must get right —
   * what to vary, what to hold still, and how to check the answer. Bullet
   * lines, each starting "- ". Board-neutral: the base prompt names the board.
   */
  guidance: string;
}
