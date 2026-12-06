export interface ExamEventsState {
  connected: boolean;
  degraded: boolean;
}

export function useExamEvents(_spId: string | null): ExamEventsState {
  return { connected: true, degraded: false };
}
