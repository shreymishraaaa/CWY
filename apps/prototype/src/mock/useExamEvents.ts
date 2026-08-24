/**
 * Shadows the SSE hook. There is no stream to open in the prototype: the mock
 * attempt endpoint grades synchronously, so every result the real hook would
 * push has already arrived by the time the panel renders it.
 */
export interface ExamEventsState {
  connected: boolean;
  degraded: boolean;
}

export function useExamEvents(_spId: string | null): ExamEventsState {
  return { connected: true, degraded: false };
}
