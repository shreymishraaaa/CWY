import type { Job } from 'bullmq';
import { prisma } from '@cwy/db';
import { logger, type ScaffoldSteps } from '@cwy/config';
import type { ScaffoldPicturesJobData } from '@cwy/config/contracts';
import { findFirstPartyTenant, questionPictureStore } from '@cwy/core';
import { drawScaffoldPictures, scaffoldPicturesPending } from '@cwy/core/ai';
import { readScaffoldSteps, writeScaffoldSteps } from '@cwy/utilities';

/**
 * Draw the pictures of one question's scaffold — the Pink rung of a question
 * with a picture. The steps are already cached (the exam route wrote them);
 * this draws what they ask for and writes them back with each picture's key,
 * which the route signs for every student who reaches the rung after.
 *
 * Idempotent: a picture already stored is never drawn again, so a re-delivered
 * job pays only for what is still missing. The payload's workspace must own
 * the question — the pictures are kept as that workspace's question pictures.
 */

/** Every picture of one scaffold: at most two visuals, a pair drawn one after the other. */
const SCAFFOLD_PICTURES_BUDGET_MS = 150_000;
/** The name the pictures are kept under inside the question's workspace. */
const SCAFFOLD_PICTURE_OWNER = 'scaffold';

export async function processScaffoldPictures(
  job: Job<ScaffoldPicturesJobData>,
): Promise<{ drawn: number; failed: number }> {
  const { tenantId, questionId } = job.data;
  const question = await prisma.question.findUnique({
    where: { id: questionId },
    select: {
      board: true,
      grade: true,
      ownerTenantId: true,
      subtopic: { select: { topic: { select: { subject: { select: { name: true } } } } } },
    },
  });
  if (!question) throw new Error(`Question ${questionId} not found for scaffold pictures`);

  // Checked before any paid call: a payload is data that sat in Redis.
  const owner = question.ownerTenantId ?? (await findFirstPartyTenant())?.id ?? null;
  if (!owner || owner !== tenantId) {
    throw new Error('Tenant mismatch between scaffold-pictures job and its question');
  }

  const steps = await readScaffoldSteps<ScaffoldSteps>(questionId);
  if (!steps || !scaffoldPicturesPending(steps)) return { drawn: 0, failed: 0 };

  const drawn = await drawScaffoldPictures({
    board: question.board,
    grade: question.grade,
    subject: question.subtopic.topic.subject.name,
    steps,
    store: questionPictureStore({ tenantId: owner, userId: SCAFFOLD_PICTURE_OWNER }),
    deadline: Date.now() + SCAFFOLD_PICTURES_BUDGET_MS,
  });
  await writeScaffoldSteps(questionId, drawn);

  const pictures = drawn.steps.flatMap((step) => step.visual?.pictures ?? []);
  const result = {
    drawn: pictures.filter((picture) => picture.key).length,
    failed: pictures.filter((picture) => picture.failed).length,
  };
  logger.info('scaffold-pictures: drawn', { questionId, ...result });
  return result;
}
