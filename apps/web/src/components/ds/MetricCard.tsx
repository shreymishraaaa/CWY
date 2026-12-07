import type { HTMLAttributes, ReactNode } from 'react';

export type MetricTone = 'default' | 'danger' | 'warn' | 'good';

const TONE: Record<MetricTone, string> = {
  default: 'var(--text-strong)',
  danger: 'var(--danger-soft)',
  warn: 'var(--orange-text)',
  good: 'var(--green-text)',
};

export interface MetricCardProps extends HTMLAttributes<HTMLDivElement> {
  label?: ReactNode;
  value?: ReactNode;
  tone?: MetricTone;
}

export function MetricCard({ label, value, tone = 'default', style, ...rest }: MetricCardProps) {
  return (
    <div
      style={{
        background: 'var(--surface-card)',
        border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-md)',
        padding: '12px 14px',
        ...style,
      }}
      {...rest}
    >
      <div
        style={{
          fontFamily: 'var(--font-sans)',
          fontSize: 'var(--text-xs)',
          color: 'var(--text-muted)',
        }}
      >
        {label}
      </div>
      <div
        data-numeric=""
        style={{ fontSize: 'var(--text-h1)', fontWeight: 700, marginTop: '3px', color: TONE[tone] }}
      >
        {value}
      </div>
    </div>
  );
}
