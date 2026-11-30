import type { Request } from 'express';
import type { Prisma } from '@cwy/db';
import { answerReviewWhere } from '@cwy/core';
import { heldClassrooms, readableTargets, readsWholeTenant } from './teacherScope';

/**
 * The sittings whose written answers the caller may mark: the paper ×
 * classroom report scope, including each room's actual roster. One definition
 * for the review queue, a teacher's re-mark and the report's "may mark" flag —
 * and, through `answerReviewWhere`, the worker's review reminder email.
 */
export async function answerReviewScope(req: Request): Promise<Prisma.StudentPaperWhereInput> {
  const tenantId = req.tenant!.id;
  if (readsWholeTenant(req)) return { tenantId };
  const [rooms, targets] = await Promise.all([heldClassrooms(req, {}), readableTargets(req, {})]);
  return answerReviewWhere(tenantId, rooms, targets);
}
