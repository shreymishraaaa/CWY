import { useState } from 'react';
import { pickMotivation, stageFor } from '@/content/motivation';

interface Props {
  attemptIndex: number;
  topicName?: string | null;
  questionId: string;
}

export function MotivationBanner({ attemptIndex, topicName, questionId }: Props) {
  const stage = stageFor(attemptIndex);
  return (
    <MotivationCard
      key={`${questionId}:${stage}`}
      attemptIndex={attemptIndex}
      topicName={topicName}
    />
  );
}

function MotivationCard({ attemptIndex, topicName }: Omit<Props, 'questionId'>) {
  const [msg] = useState(() => pickMotivation({ attemptIndex, topicName }));

  const second = stageFor(attemptIndex) === 'second';
  const palette = second
    ? {
        bg: 'var(--green-bg, #E8F5E9)',
        border: 'var(--green-fill, #A5D6A7)',
        text: 'var(--green-text, #2E7D32)',
      }
    : {
        bg: 'var(--blue-bg, #E3F2FD)',
        border: 'var(--blue-fill, #90CAF9)',
        text: 'var(--blue-text, #1565C0)',
      };

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-4 rounded-xl border p-3 cwy-fade-in"
      style={{ background: palette.bg, borderColor: palette.border }}
    >
      <p className="text-sm font-bold" style={{ color: palette.text }}>
        {second ? '💪 ' : '🌱 '}
        {msg.headline}
      </p>
      <p className="mt-0.5 text-sm" style={{ color: palette.text, opacity: 0.92 }}>
        {msg.body}
      </p>
      <style>{`@keyframes cwyFadeIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}.cwy-fade-in{animation:cwyFadeIn 220ms ease both}@media (prefers-reduced-motion: reduce){.cwy-fade-in{animation:none}}`}</style>
    </div>
  );
}
