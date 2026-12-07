import { PASSWORD_MIN_LENGTH } from '@cwy/config/contracts';
import { authClient } from '@/lib/authClient';
import { clearAccount } from '@/lib/auth';
import { FALLBACK_ERROR_TEXT, httpErrorText } from '@/lib/httpErrors';
import { LOGIN_PATH, currentSurface, tenantPath } from '@/lib/tenant';
import { resetIdentityQueries } from '@/hooks/useSession';

export interface Credentials {
  email: string;
  password: string;
}

export const MIN_PASSWORD_LENGTH = PASSWORD_MIN_LENGTH;

function emailVerificationCallbackURL(): string {
  return `${window.location.origin}/email-verification?status=success`;
}

function assertOk<T>(result: { data: T; error: { message?: string; status?: number } | null }): T {
  if (result.error) {
    const { status, message } = result.error;
    throw new Error(status ? httpErrorText(status, message) : (message ?? FALLBACK_ERROR_TEXT));
  }
  return result.data;
}

export async function signUp({
  email,
  password,
  name,
}: Credentials & { name?: string }): Promise<void> {
  assertOk(
    await authClient.signUp.email({
      email,
      password,
      name: name?.trim() || email.split('@')[0],
      callbackURL: emailVerificationCallbackURL(),
    }),
  );
  resetIdentityQueries();
}

export async function signIn({ email, password }: Credentials): Promise<void> {
  assertOk(await authClient.signIn.email({ email, password }));
  resetIdentityQueries();
}

export async function signOut(): Promise<void> {
  await authClient.signOut().catch(() => undefined);
  clearAccount();
  resetIdentityQueries();
  window.location.assign(tenantPath(LOGIN_PATH[currentSurface()]));
}

export async function resendVerification(email: string): Promise<void> {
  assertOk(
    await authClient.sendVerificationEmail({
      email,
      callbackURL: emailVerificationCallbackURL(),
    }),
  );
}

export async function requestPasswordReset(email: string): Promise<void> {
  assertOk(
    await authClient.requestPasswordReset({
      email,
      redirectTo: `${window.location.origin}/reset-password`,
    }),
  );
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  assertOk(await authClient.resetPassword({ token, newPassword }));
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  assertOk(
    await authClient.changePassword({
      currentPassword,
      newPassword,
      revokeOtherSessions: true,
    }),
  );
}
