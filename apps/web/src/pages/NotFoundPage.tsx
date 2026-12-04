import { Link } from 'react-router-dom';
import { AuthHeading, AuthLayout } from '@/components/auth/AuthLayout';
import { landingPathFor } from '@/lib/auth';
import { useClaims } from '@/hooks/useSession';
import { fontPx } from '@/lib/fontSize';

export function NotFoundPage() {
  const claims = useClaims();
  const home = landingPathFor(claims);

  return (
    <AuthLayout>
      <div className="flex flex-col gap-5">
        <AuthHeading title="Error 404: Page not found">
          This address doesn’t exist{claims ? ' on your account' : ''}. Check the link, or head back
          to where you were.
        </AuthHeading>
        <Link
          to={home}
          className="font-semibold text-forest underline-offset-2 hover:underline"
          style={{ fontSize: fontPx(14) }}
        >
          Go to {home}
        </Link>
      </div>
    </AuthLayout>
  );
}

export default NotFoundPage;
