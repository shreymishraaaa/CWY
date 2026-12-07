import type { Request } from 'express';
import type { Prisma } from '@cwy/db';
import { answerReviewWhere } from '@cwy/core';
import { heldClassrooms, readableTargets, readsWholeTenant } from './teacherScope';

export async function answerReviewScope(req: Request): Promise<Prisma.StudentPaperWhereInput> {
  const tenantId = req.tenant!.id;
  if (readsWholeTenant(req)) return { tenantId };
  const [rooms, targets] = await Promise.all([heldClassrooms(req, {}), readableTargets(req, {})]);
  return answerReviewWhere(tenantId, rooms, targets);
}
