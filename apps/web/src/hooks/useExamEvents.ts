import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Attempt, QuestionGradedEvent } from '@cwy/config/contracts';
import { useExamStore } from '@/store/examStore';

const DEGRADE_AFTER = 3;

export interface ExamEventsState {
  connected: boolean;
  degraded: boolean;
}

export function useExamEvents(spId: string | null): ExamEventsState {
  const navigate = useNavigate();
  const [connected, setConnected] = useState(false);
  const [degraded, setDegraded] = useState(false);
  const failures = useRef(0);

  const recordResult = useExamStore((s) => s.recordResult);
  const recordAttempt = useExamStore((s) => s.recordAttempt);
  const setOpenLadderGrade = useExamStore((s) => s.setOpenLadderGrade);

  useEffect(() => {
    if (!spId) return;

    const source = new EventSource(`/api/v1/events/student-papers/${spId}`, {
      withCredentials: true,
    });

    source.onopen = () => {
      failures.current = 0;
      setConnected(true);
      setDegraded(false);
    };

    source.onerror = () => {
      setConnected(false);
      failures.current += 1;
      if (failures.current >= DEGRADE_AFTER) setDegraded(true);
    };

    source.addEventListener('question-graded', (event) => {
      const evt = JSON.parse((event as MessageEvent<string>).data) as QuestionGradedEvent;

      if (evt.finalBin === null) {
        setOpenLadderGrade({
          questionId: evt.questionId,
          attemptIndex: evt.attemptIndex,
          support: evt.support,
        });
        return;
      }

      if (evt.attempt) recordAttempt(evt.attempt);
      recordResult({
        studentPaperId: spId,
        questionId: evt.questionId,
        finalBin: evt.finalBin,
        earnedMarks: evt.earnedMarks,
        attemptsUsed: evt.attemptsUsed,
        overTime: evt.overTime,
        scaffoldActive: evt.scaffoldActive,
      });
    });

    source.addEventListener('report-ready', () => {
      navigate(`/reports/${spId}`);
    });

    source.addEventListener('answer-review', (event) => {
      const attempt = JSON.parse((event as MessageEvent<string>).data) as Attempt;
      recordAttempt(attempt);
    });

    return () => {
      source.close();
      setConnected(false);
    };
  }, [spId, navigate, recordResult, recordAttempt, setOpenLadderGrade]);

  return { connected, degraded };
}
