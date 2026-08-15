import { useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';

/**
 * CWY Button — the brand action control (ported from the CWY Design System).
 * Variants: primary (forest), confirm (mint — "Move to Green"/Send),
 * secondary (paper outline), ghost (quiet). Sizes: sm, md.
 */
export type ButtonVariant = 'primary' | 'confirm' | 'secondary' | 'ghost' | 'accent';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
}

const VARIANT: Record<ButtonVariant, CSSProperties> = {
  primary: { background: 'var(--action-bg)', color: 'var(--action-text)', border: '1px solid transparent' },
  confirm: { background: 'var(--confirm-bg)', color: 'var(--confirm-text)', border: '1px solid var(--confirm-border)' },
  secondary: { background: 'var(--surface-card)', color: 'var(--text-body)', border: '1px solid var(--border-strong)' },
  ghost: { background: 'transparent', color: 'var(--text-body)', border: '1px solid transparent' },
  // Lime pill CTA for dark (forest) surfaces — the "Start watering" / "Open
  // scaffold" style buttons from the CWY Design System mockup.
  accent: { background: 'var(--brand-lime)', color: 'var(--brand-forest-900)', border: '1px solid transparent' },
};

const HOVER_BG: Record<ButtonVariant, string> = {
  primary: 'var(--action-bg-hover)',
  confirm: 'var(--confirm-bg)',
  secondary: 'var(--surface-sunk)',
  ghost: 'var(--surface-sunk)',
  accent: '#AFCB86',
};

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  disabled = false,
  iconLeft = null,
  iconRight = null,
  type = 'button',
  style,
  ...rest
}: ButtonProps) {
  const [hover, setHover] = useState(false);
  const [press, setPress] = useState(false);
  const s = size === 'sm'
    ? { padding: '6px 11px', fontSize: '12px', gap: '6px' }
    : { padding: '8px 15px', fontSize: '13px', gap: '7px' };
  const v = VARIANT[variant];

  return (
    <button
      type={type}
      disabled={disabled}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => { setHover(false); setPress(false); }}
      onMouseDown={() => setPress(true)}
      onMouseUp={() => setPress(false)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: s.gap,
        fontFamily: 'var(--font-sans)',
        fontWeight: 600,
        fontSize: s.fontSize,
        lineHeight: 1,
        padding: s.padding,
        borderRadius: 'var(--radius-sm)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        transition: 'background var(--dur-fast) var(--ease-standard), transform var(--dur-fast) var(--ease-standard)',
        transform: !disabled && press ? 'translateY(1px)' : 'none',
        ...v,
        ...(!disabled && hover ? { background: HOVER_BG[variant] } : null),
        ...style,
      }}
      {...rest}
    >
      {iconLeft}
      {children}
      {iconRight}
    </button>
  );
}
