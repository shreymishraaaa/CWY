import { useId, type CSSProperties, type ReactNode } from 'react';
import type { InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

export type ControlSize = 'sm' | 'md';

function controlStyle(size: ControlSize, invalid: boolean): CSSProperties {
  return {
    width: '100%',
    height: size === 'sm' ? 'var(--control-h-sm)' : 'var(--control-h-md)',
    padding: `0 ${size === 'sm' ? 'var(--control-px-sm)' : 'var(--control-px-md)'}`,
    fontFamily: 'var(--font-sans)',
    fontSize: size === 'sm' ? 'var(--control-text-sm)' : 'var(--control-text-md)',
    color: 'var(--text-body)',
    background: 'var(--surface-card)',
    border: `1px solid ${invalid ? 'var(--danger)' : 'var(--border-default)'}`,
    borderRadius: 'var(--control-radius)',
    outline: 'none',
    transition: 'border-color var(--dur-fast) var(--ease-standard)',
  };
}

const CONTROL_ATTR = { 'data-control': '' } as const;

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  controlSize?: ControlSize;
  invalid?: boolean;
}

export function Input({ controlSize = 'md', invalid = false, style, ...rest }: InputProps) {
  return (
    <input
      {...CONTROL_ATTR}
      style={{ ...controlStyle(controlSize, invalid), ...style }}
      {...rest}
    />
  );
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  controlSize?: ControlSize;
  invalid?: boolean;
}

export function Select({
  controlSize = 'md',
  invalid = false,
  style,
  children,
  ...rest
}: SelectProps) {
  return (
    <select
      {...CONTROL_ATTR}
      style={{
        ...controlStyle(controlSize, invalid),
        paddingRight: 'calc(var(--control-px-md) + 0.75rem)',
        ...style,
      }}
      {...rest}
    >
      {children}
    </select>
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export function Textarea({ invalid = false, rows = 4, style, ...rest }: TextareaProps) {
  const base = controlStyle('md', invalid);
  return (
    <textarea
      {...CONTROL_ATTR}
      rows={rows}
      style={{
        ...base,
        height: 'auto',
        minHeight: 'var(--control-h-md)',
        padding: `0.5rem var(--control-px-md)`,
        lineHeight: 1.5,
        resize: 'vertical',
        ...style,
      }}
      {...rest}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  required = false,
  className = '',
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  className?: string;
  children: (props: { id: string; invalid: boolean }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
        {required && (
          <span aria-hidden className="ml-0.5 text-danger">
            *
          </span>
        )}
      </label>
      {children({ id, invalid: Boolean(error) })}
      {error ? (
        <p className="text-xs text-danger">{error}</p>
      ) : hint ? (
        <p className="text-xs text-ink-soft">{hint}</p>
      ) : null}
    </div>
  );
}
