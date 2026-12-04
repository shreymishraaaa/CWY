import { useEffect, useRef } from 'react';
import { apiPost } from '@/lib/api';

function emit(spId: string, type: string, questionId?: string): void {
  void apiPost(`/student-papers/${spId}/integrity`, { type, questionId }).catch(() => undefined);
}

export function useExamIntegrity(spId: string | null, activeQuestionId: string | null): void {
  const startedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!spId || !activeQuestionId) return;
    if (startedRef.current.has(activeQuestionId)) return;
    startedRef.current.add(activeQuestionId);
    // eslint-disable-next-line no-restricted-syntax
    void apiPost(`/student-papers/${spId}/questions/${activeQuestionId}/start`).catch(
      () => undefined,
    );
  }, [spId, activeQuestionId]);

  useEffect(() => {
    if (!spId) return;
    const onVisibility = (): void =>
      emit(
        spId,
        document.hidden ? 'visibility_hidden' : 'visibility_visible',
        activeQuestionId ?? undefined,
      );
    const onBlur = (): void => emit(spId, 'blur', activeQuestionId ?? undefined);
    const onFocus = (): void => emit(spId, 'focus', activeQuestionId ?? undefined);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, [spId, activeQuestionId]);
}
