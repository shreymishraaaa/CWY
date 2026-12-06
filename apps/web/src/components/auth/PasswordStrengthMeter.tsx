import { PASSWORD_RULES, passwordStrength } from '@cwy/config/contracts';
import { fontPx } from '@/lib/fontSize';

const SEGMENTS = [1, 2, 3, 4] as const;

function colourFor(level: number): string {
  if (level <= 1) return 'var(--danger)';
  if (level === 2) return 'var(--orange-deep)';
  return 'var(--progress-good)';
}

export function PasswordStrengthMeter({
  password,
  avoid = [],
}: {
  password: string;
  avoid?: readonly string[];
}) {
  const strength = passwordStrength(password, avoid);
  const typed = password.length > 0;
  const filled = typed ? Math.max(strength.level, 1) : 0;
  const colour = colourFor(strength.level);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div
        role="meter"
        aria-label="Password strength"
        aria-valuemin={0}
        aria-valuemax={4}
        aria-valuenow={strength.level}
        aria-valuetext={typed ? strength.label : 'Nothing typed yet'}
        style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}
      >
        {SEGMENTS.map((segment) => (
          <span
            key={segment}
            style={{
              height: 6,
              borderRadius: 999,
              background: segment <= filled ? colour : 'var(--track)',
              transition: 'background-color 150ms var(--ease-standard, ease)',
            }}
          />
        ))}
      </div>

      <div
        aria-live="polite"
        style={{ display: 'flex', justifyContent: 'space-between', fontSize: fontPx(13) }}
      >
        <span style={{ color: 'var(--text-muted)' }}>Password strength</span>
        <span style={{ color: typed ? colour : 'var(--text-hint)', fontWeight: 600 }}>
          {typed ? strength.label : '—'}
        </span>
      </div>

      <ul
        style={{
          listStyle: 'none',
          margin: 0,
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          fontSize: fontPx(13),
        }}
      >
        {PASSWORD_RULES.map((rule) => {
          const met = rule.test(password);
          return (
            <li
              key={rule.id}
              style={{
                color: met ? 'var(--green-text)' : 'var(--text-muted)',
                display: 'flex',
                gap: 6,
              }}
            >
              <span aria-hidden="true">{met ? '✓' : '○'}</span>
              <span>
                {rule.label}
                <span className="sr-only">{met ? ' — done' : ' — not yet'}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
