import {
  draftQuestionImages,
  paperFigureRefs,
  rowPictureKeys,
  similarQuestionImages,
  type PaperFigureRef,
  type QuestionImageItem,
} from '@cwy/config/contracts';
import { findFirstPartyTenant } from '@cwy/core';
import { prisma } from '@cwy/db';
import {
  enqueuePaperFigures,
  isQuestionImageKeyOf,
  questionImageUrl,
  recordJobQueued,
  withSignedImages,
} from '@cwy/utilities';

export async function pictureTenants(tenantId: string): Promise<string[]> {
  const firstParty = await findFirstPartyTenant();
  return firstParty && firstParty.id !== tenantId ? [tenantId, firstParty.id] : [tenantId];
}

export function isPictureKeyOf(key: string, tenants: readonly string[]): boolean {
  return tenants.some((tenantId) => isQuestionImageKeyOf(key, tenantId));
}

export function rowWithForeignPicture(
  rows: readonly {
    index: number;
    images?: QuestionImageItem[] | null;
    similar?: { images?: QuestionImageItem[] | null }[] | null;
  }[],
  tenants: readonly string[],
): number | null {
  for (const row of rows) {
    if (rowPictureKeys(row).some((key) => !isPictureKeyOf(key, tenants))) {
      return row.index;
    }
  }
  return null;
}

type StoredRow = { index?: unknown; images?: unknown; figures?: unknown; similar?: unknown };

export function withStoredPictures<
  T extends {
    index: number;
    images?: QuestionImageItem[];
    figures?: unknown;
    similar?: { question: string; images?: QuestionImageItem[] }[];
  },
>(rows: T[], stored: unknown): (T & { images: QuestionImageItem[]; figures: PaperFigureRef[] })[] {
  const before = new Map<number, StoredRow>();
  if (Array.isArray(stored)) {
    for (const row of stored as StoredRow[]) {
      if (typeof row?.index === 'number') before.set(row.index, row);
    }
  }
  return rows.map((row) => {
    const old = before.get(row.index);
    const images = draftQuestionImages(row.images === undefined ? old?.images : row.images);
    const figures = paperFigureRefs(row.figures === undefined ? old?.figures : row.figures);
    const oldSimilar = Array.isArray(old?.similar)
      ? (old.similar as { question?: unknown; images?: unknown }[])
      : [];
    const similar = row.similar?.map((s) => ({
      ...s,
      images: similarQuestionImages(
        s.images === undefined
          ? oldSimilar.find((o) => o?.question === s.question)?.images
          : s.images,
      ),
    }));
    return { ...row, images, figures, ...(similar ? { similar } : {}) };
  });
}

export async function pictureUrls(
  keys: readonly string[],
  tenants: readonly string[],
): Promise<Record<string, string>> {
  const allowed = [...new Set(keys)].filter((key) => isPictureKeyOf(key, tenants));
  const urls = await Promise.all(allowed.map((key) => questionImageUrl(key)));
  return Object.fromEntries(allowed.map((key, i) => [key, urls[i]!]));
}

export function withPictures<T extends Record<string, unknown>>(
  questions: readonly T[],
): Promise<(T & { images: Awaited<ReturnType<typeof withSignedImages>>['images'] })[]> {
  return Promise.all(questions.map((question) => withSignedImages(question)));
}

const FIGURE_SEARCH_STALE_MS = 10 * 60_000;

export async function startFigureSearch(args: {
  customPaperId: string;
  tenantId: string;
  userId: string;
}): Promise<string> {
  const prefix = `figures-${args.customPaperId}-`;
  const running = await prisma.job.findFirst({
    where: {
      id: { startsWith: prefix },
      tenantId: args.tenantId,
      studentId: args.userId,
      state: { in: ['waiting', 'active'] },
      createdAt: { gte: new Date(Date.now() - FIGURE_SEARCH_STALE_MS) },
    },
    select: { id: true },
  });
  if (running) return running.id;
  const jobId = `${prefix}${Date.now().toString(36)}`;
  await recordJobQueued({
    id: jobId,
    type: 'CUSTOM_PAPER_EXTRACT',
    tenantId: args.tenantId,
    studentId: args.userId,
  });
  await enqueuePaperFigures({ tenantId: args.tenantId, customPaperId: args.customPaperId }, jobId);
  return jobId;
}
