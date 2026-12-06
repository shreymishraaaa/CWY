import { logger } from '@cwy/config';
import { auth } from '../auth';

export async function setUserPassword(userId: string, newPassword: string): Promise<void> {
  const ctx = await auth.$context;
  const hash = await ctx.password.hash(newPassword);
  await ctx.internalAdapter.updatePassword(userId, hash);
  logger.info('Password set for user', { userId });
}
