/** Confidence in reading the scan, independent of correctness or marking confidence. */
export const MIN_SCAN_CONFIDENCE = 0.5;

export function answerReviewMessage(reason: string): string {
  return reason === 'low_scan_confidence'
    ? 'We could not read your scan confidently. Your answer is flagged for your teacher and has not been graded. You can continue with the other questions.'
    : 'Your answer is flagged for your teacher and has not been graded. You can continue with the other questions.';
}

export interface AnswerReviewDTO {
  id: string;
  studentPaperId: string;
  questionId: string;
  studentName: string;
  paperTitle: string;
  questionNumber: number;
  questionText: string;
  submittedAnswer: string | null;
  hasScan: boolean;
  scanConfidence: number | null;
  reviewReason: string;
  attemptIndex: number;
  createdAt: string;
}
