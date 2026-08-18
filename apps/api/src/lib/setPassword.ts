/**
 * Setting a password from server-side code, with no admin session in hand.
 *
 * Better Auth's `auth.api.setUserPassword` is an ADMIN-PLUGIN ENDPOINT: it
 * authorizes the caller from their session, so calling it with empty headers
 * fails `UNAUTHORIZED`. Every server-side path that has to set a password —
 * issuing a temporary credential, reconciling the bootstrap admin at startup,
 * converting a school-managed account — has no session to present, and none of
 * them should need one: the authorization has already happened in the route,
 * against the app's own capability rules.
 *
 * So they go through Better Auth's server context instead. `ctx.password.hash`
 * is Better Auth's own hasher with its own configured parameters, and
 * `internalAdapter.updatePassword` is its own account write. This is NOT
 * hand-rolling a hash — the rule in AGENTS.md — it is the supported server-side
 * primitive underneath the endpoint, without the endpoint's session check.
 *
 * ONE helper, because the alternative is three call sites each deciding how to
 * hash, which is exactly how two of them end up disagreeing.
 */

import { logger } from '@cwy/config';
import { auth } from '../auth';

/**
 * Set `userId`'s password.
 *
 * The CALLER is responsible for authorization. Nothing here checks who is
 * asking — see `mayTenantResetCredential()` and the capability guards on the
 * routes that call this.
 */
export async function setUserPassword(userId: string, newPassword: string): Promise<void> {
  const ctx = await auth.$context;
  const hash = await ctx.password.hash(newPassword);
  await ctx.internalAdapter.updatePassword(userId, hash);
  // The password itself never reaches a log line, here or anywhere.
  logger.info('Password set for user', { userId });
}
