import { useState } from 'react';
import { Button } from '@/components/ds';
import { fontPx } from '@/lib/fontSize';

export interface SecretRevealProps {
  title: string;
  identifier?: string | null;
  secret: string;
  note?: string;
  onDismiss: () => void;
}

export function SecretReveal({ title, identifier, secret, note, onDismiss }: SecretRevealProps) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const text = identifier ? `${identifier}\n${secret}` : secret;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  return (
    <div
      style={{
        border: '1px solid var(--bin-green-border)',
        background: 'var(--bin-green-bg)',
        borderRadius: 'var(--radius-lg)',
        padding: '16px 18px',
      }}
    >
      <h3
        style={{
          margin: 0,
          fontSize: 'var(--text-h3)',
          fontWeight: 600,
          color: 'var(--bin-green-deep)',
        }}
      >
        {title}
      </h3>

      <p className="mt-1 text-sm" style={{ color: 'var(--bin-green-deep)' }}>
        {note ??
          'Write this down or print it now. It is shown once and cannot be recovered — you would have to issue a new one.'}
      </p>

      <div className="mt-3 flex flex-col gap-1.5">
        {identifier && (
          <div className="flex items-baseline gap-2">
            <span className="text-xs font-semibold" style={{ color: 'var(--bin-green-deep)' }}>
              Sign in with
            </span>
            <code
              data-numeric=""
              style={{ fontSize: fontPx(15), fontWeight: 700, color: 'var(--text-body)' }}
            >
              {identifier}
            </code>
          </div>
        )}
        <div className="flex items-baseline gap-2">
          <span className="text-xs font-semibold" style={{ color: 'var(--bin-green-deep)' }}>
            Password
          </span>
          <code
            data-numeric=""
            style={{ fontSize: fontPx(19), fontWeight: 800, letterSpacing: '0.04em' }}
          >
            {secret}
          </code>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button variant="secondary" onClick={() => window.print()}>
          Print
        </Button>
        <Button onClick={onDismiss}>I have saved it</Button>
      </div>
    </div>
  );
}
