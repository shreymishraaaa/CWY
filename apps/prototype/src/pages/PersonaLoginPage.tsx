/**
 * Shadows `LoginPage`.
 *
 * There are no credentials in the prototype, so the sign-in screen is a menu of
 * people instead of a form. It keeps `LoginPage`'s props because `AuthGate`
 * renders it in place at `/admin`, and it keeps the auth chrome so the screen
 * still looks like the product's front door.
 *
 * The two groups are the distinction that matters in this product: the root
 * domain is CWY's own B2C workspace, and `/school/:slug` is a school. Picking a
 * school persona is a full navigation into that URL space, which is exactly what
 * switching workspace does in the real app.
 */
import { useNavigate } from 'react-router-dom';
import { AuthHeading, AuthLayout } from '@/components/auth/AuthLayout';
import { surfaceForRole, surfaceHome } from '@/lib/auth';
import { PERSONAS, SCHOOL_NAME, adoptPersona, type Persona } from '~/mock/personas';

export interface LoginPageProps {
  /** Kept for parity with the real page; the menu is the same on every entrance. */
  box?: 'STUDENT' | 'STAFF' | 'ADMIN';
}

function landingFor(persona: Persona): string {
  const { platformRole, membership } = persona.account;
  return surfaceHome(surfaceForRole(platformRole, membership?.role));
}

function PersonaButton({ persona }: { persona: Persona }) {
  return (
    <button
      type="button"
      onClick={() => adoptPersona(persona, landingFor(persona))}
      className="group flex w-full items-center justify-between gap-4 rounded-xl border border-line bg-paper-raised px-4 py-3 text-left transition hover:border-forest"
    >
      <span>
        <span className="block text-sm font-semibold text-ink">{persona.label}</span>
        <span className="block text-xs text-ink-soft">{persona.blurb}</span>
      </span>
      <span className="shrink-0 text-xs font-medium text-ink-faint group-hover:text-forest">
        {persona.account.name}
      </span>
    </button>
  );
}

/**
 * Forget everything made in this browser — papers set, uploads, sittings,
 * homework, picks — so a rehearsed demo starts again from the seed. Every
 * mock store keeps its state under a `cwy_prototype_` key.
 */
function resetDemo(): void {
  if (!window.confirm('Clear every paper, upload and attempt made in this browser?')) return;
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('cwy_prototype_')) localStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: there is nothing stored to clear.
  }
  window.location.reload();
}

export function LoginPage(_props: LoginPageProps) {
  const navigate = useNavigate();
  const firstParty = PERSONAS.filter((p) => p.tenantSlug === null);
  const school = PERSONAS.filter((p) => p.tenantSlug !== null);

  return (
    <AuthLayout>
      <AuthHeading title="Sign in">
        This is a clickable prototype — no passwords, no database. Choose who you want to be.
      </AuthHeading>

      <section className="mt-6">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          CWY · the platform’s own workspace
        </h2>
        <div className="mt-3 flex flex-col gap-2">
          {firstParty.map((p) => (
            <PersonaButton key={p.id} persona={p} />
          ))}
        </div>
      </section>

      <hr className="my-7 border-line" />

      <section>
        <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          A school · {SCHOOL_NAME}
        </h2>
        <p className="mt-1 text-xs text-ink-soft">
          Signs you in under <code>/school/dps-rkp</code>, the way a school’s own URL works.
        </p>
        <div className="mt-3 flex flex-col gap-2">
          {school.map((p) => (
            <PersonaButton key={p.id} persona={p} />
          ))}
        </div>
      </section>

      <p className="mt-8 text-xs text-ink-faint">
        Prefer the marketing page?{' '}
        <button type="button" className="underline" onClick={() => navigate('/')}>
          Back to the landing page
        </button>
        {' · '}
        <button type="button" className="underline" onClick={resetDemo}>
          Reset demo data
        </button>
      </p>
    </AuthLayout>
  );
}

export default LoginPage;
