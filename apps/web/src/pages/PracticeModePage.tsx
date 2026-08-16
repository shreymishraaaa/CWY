// (2) Practice Mode page: Topic Picker → Pre-session briefing → question flow.
// Practice results never affect Exam Mode bins (separate PracticeResult table).
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { boardGradeLabel, decodeClaims } from '@/lib/auth';
import type {
  PracticeAttemptResult,
  PracticeSessionResponse,
  PracticeTopic,
  SubjectDTO,
} from '@/types';
import { TopicPicker } from '@/components/practice/TopicPicker';
import { PreSessionBriefing } from '@/components/practice/PreSessionBriefing';
import { PracticeAnswerCard } from '@/components/practice/PracticeAnswerCard';
import { StudentPage, StudentPageHeader } from '@/components/ds';

type Stage = 'pick' | 'brief' | 'session';

export function PracticeModePage() {
  const navigate = useNavigate();
  const claims = decodeClaims();
  const [stage, setStage] = useState<Stage>('pick');
  const [topic, setTopic] = useState<PracticeTopic | null>(null);
  const [session, setSession] = useState<PracticeSessionResponse | null>(null);
  const [qIndex, setQIndex] = useState(0);

  // Shares the React Query cache with Home/Dashboard's identical query.
  const subjectsQuery = useQuery({
    queryKey: ['subjects', claims?.board, claims?.grade],
    enabled: Boolean(claims?.board && claims?.grade),
    queryFn: () => apiGet<SubjectDTO[]>(`/subjects?board=${claims!.board}&grade=${claims!.grade}`),
  });
  const subjectName = (id: string | undefined) =>
    subjectsQuery.data?.find((s) => s.id === id)?.name;

  const startSession = useMutation({
    mutationFn: (topicId: string) =>
      apiPost<PracticeSessionResponse>('/practice/sessions', { topicId }),
    onSuccess: (data) => {
      setSession(data);
      setQIndex(0);
      setStage('session');
    },
  });

  const question = session?.questions[qIndex];

  function returnToTopics() {
    setStage('pick');
    setTopic(null);
    setSession(null);
    setQIndex(0);
  }

  function returnToBrief() {
    setStage('brief');
    setSession(null);
    setQIndex(0);
  }

  async function submitAnswer(selectedIdx: number): Promise<PracticeAttemptResult> {
    if (!session || !question) throw new Error('No active question');
    return apiPost<PracticeAttemptResult>(`/practice/sessions/${session.session.id}/attempts`, {
      questionId: question.id,
      answer: String(selectedIdx),
      answerMethod: 'OPTION',
      secondsTaken: 0,
    });
  }

  return (
    <StudentPage>
      <StudentPageHeader
        breadcrumbs={
          stage !== 'pick' && topic
            ? [
                { label: 'Practice by topic', onClick: returnToTopics },
                { label: topic.name, onClick: stage === 'session' ? returnToBrief : undefined },
                ...(stage === 'session'
                  ? [{ label: question ? `Question ${qIndex + 1}` : 'Complete' }]
                  : []),
              ]
            : undefined
        }
        title={
          stage === 'brief' && topic
            ? `Ready to practise ${topic.name}?`
            : stage === 'session' && session
              ? question
                ? `Question ${qIndex + 1} of ${session.questions.length}`
                : 'Practice complete'
              : 'Practice by topic'
        }
        subtitle={boardGradeLabel(claims)}
      />

      <div className="w-full">
        {stage === 'pick' && (
          <TopicPicker
            onPick={(t) => {
              setTopic(t);
              setStage('brief');
            }}
          />
        )}

        {stage === 'brief' && topic && (
          <div className="flex flex-col gap-3">
            <PreSessionBriefing onStart={() => startSession.mutate(topic.topicId)} />
            <button
              onClick={() => navigate(`/learn/basics?fromTopicId=${topic.topicId}`)}
              className="text-center text-sm font-medium"
              style={{ color: 'var(--ink-2)' }}
            >
              Not sure of the basics? → Strengthen earlier chapters first
            </button>
          </div>
        )}

        {stage === 'session' && session && question && (
          <div>
            <PracticeAnswerCard
              key={question.id}
              question={question}
              subjectLabel={subjectName(session.topic.subjectId)}
              topicLabel={session.topic.name}
              onSubmit={submitAnswer}
              onNext={
                qIndex < session.questions.length - 1 ? () => setQIndex((i) => i + 1) : undefined
              }
              onAnother={() => setQIndex((i) => (i + 1) % session.questions.length)}
              onScaffold={() => navigate(`/learn/basics/${question.subtopicId}`)}
              nextLabel={qIndex < session.questions.length - 1 ? 'Next question' : 'Done'}
            />
          </div>
        )}

        {stage === 'session' && session && !question && (
          <div
            className="rounded-2xl p-6 text-center"
            style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}
          >
            <p className="font-bold" style={{ color: 'var(--text-body)' }}>
              Practice complete 🎉
            </p>
            <button
              onClick={returnToTopics}
              className="mt-3 rounded-xl px-5 py-2.5 font-bold text-white"
              style={{ background: 'var(--action-bg)' }}
            >
              Practise another topic
            </button>
          </div>
        )}
      </div>
    </StudentPage>
  );
}
