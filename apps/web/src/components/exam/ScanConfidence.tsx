import { MIN_SCAN_CONFIDENCE } from '@cwy/config/contracts';

export function ScanConfidencePill({ confidence }: { confidence: number | null }) {
  if (confidence === null) {
    return (
      <span className="rounded-full bg-paper-sunk px-2.5 py-0.5 text-xs font-semibold text-ink">
        No confidence given
      </span>
    );
  }
  const percent = Math.round(confidence * 100);
  const readable = confidence >= MIN_SCAN_CONFIDENCE;
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        readable ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
      }`}
      title={
        readable
          ? undefined
          : 'An answer scan read this unsurely is sent to the teacher, who gives the marks.'
      }
    >
      {readable ? 'Readable' : 'Hard to read'} · {percent}% sure
    </span>
  );
}
