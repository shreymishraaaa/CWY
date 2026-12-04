import { roleLabel, workspaceLabel } from '@/lib/auth';
import { useClaims } from '@/hooks/useSession';
import { fontPx } from '@/lib/fontSize';

function toneFor(platformRole: string, role: string | null): { bg: string; fg: string } {
  if (platformRole !== 'USER') {
    return { bg: 'var(--brand-lime)', fg: 'var(--brand-forest)' };
  }
  if (role === 'SCHOOL_ADMIN') {
    return { bg: 'var(--bin-purple-bg)', fg: 'var(--bin-purple-deep)' };
  }
  if (role === 'TEACHER' || role === 'COUNSELLOR') {
    return { bg: 'var(--blue-bg)', fg: 'var(--blue-deep)' };
  }
  return { bg: 'var(--surface-sunken)', fg: 'var(--text-hint)' };
}

export function RoleBadge() {
  const claims = useClaims();
  if (!claims) return null;

  const role = roleLabel(claims);
  const workspace = workspaceLabel(claims);
  const tone = toneFor(claims.platformRole, claims.role);

  return (
    <div className="flex items-center gap-2">
      {claims.viaDevelopmentBypass && (
        <span
          title="This session was opened with the development bypass. You are acting as this user."
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 9px',
            borderRadius: 999,
            fontSize: fontPx(11),
            fontWeight: 800,
            letterSpacing: '0.02em',
            background: 'var(--danger)',
            color: '#fff',
          }}
        >
          Bypass session
        </span>
      )}
      <span
        title={workspace ? `${role} · ${workspace}` : role}
        style={{
          display: 'inline-flex',
          alignItems: 'baseline',
          gap: 6,
          padding: '3px 10px',
          borderRadius: 999,
          fontSize: fontPx(11.5),
          fontWeight: 700,
          background: tone.bg,
          color: tone.fg,
          whiteSpace: 'nowrap',
          maxWidth: 260,
          overflow: 'hidden',
        }}
      >
        {role}
        {workspace && (
          <span
            className="hidden md:inline"
            style={{ fontWeight: 500, opacity: 0.75, overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            · {workspace}
          </span>
        )}
      </span>
    </div>
  );
}
