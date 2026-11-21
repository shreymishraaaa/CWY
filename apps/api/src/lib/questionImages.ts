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

/**
 * Question pictures, as the API checks, stores and signs them.
 *
 * A picture is an object key the API chose (`questionImageKey`) under one
 * workspace's `question-images` prefix. Two workspaces' pictures can appear in
 * a row: its own, and CWY's — a question picked from CWY's shared bank brings
 * its figure, which lives with the first-party workspace that published it.
 * Nothing else is accepted, so a key from another school is never signed here.
 */

/** The workspaces whose pictures a row in `tenantId` may carry: its own, then CWY's. */
export async function pictureTenants(tenantId: string): Promise<string[]> {
  const firstParty = await findFirstPartyTenant();
  return firstParty && firstParty.id !== tenantId ? [tenantId, firstParty.id] : [tenantId];
}

/** True when `key` is a picture one of these workspaces holds. */
export function isPictureKeyOf(key: string, tenants: readonly string[]): boolean {
  return tenants.some((tenantId) => isQuestionImageKeyOf(key, tenantId));
}

/**
 * The rows' pictures, each checked — its own and its similar questions': the
 * 1-based index of the first row naming a key none of `tenants` holds, or
 * null when every key is theirs.
 */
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

/**
 * Rows as a draft keeps them. A row sent without `images` (or `figures`) — from
 * a tab opened before pictures existed — keeps what the stored row of that
 * index had: the whole list is written on every save, and a missing field must
 * not read as "remove them all". A row that sends them is stored as sent,
 * through the draft rule, so no URL is ever kept.
 *
 * Its similar questions the same way: one sent without `images` keeps the
 * pictures of the stored similar question with the same text — its figure and
 * its choices' — by text, not place, because removing the first moves the
 * second into its place.
 */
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

/** Signed URLs for the keys an editor shows, keyed by key. Only these workspaces' keys. */
export async function pictureUrls(
  keys: readonly string[],
  tenants: readonly string[],
): Promise<Record<string, string>> {
  const allowed = [...new Set(keys)].filter((key) => isPictureKeyOf(key, tenants));
  const urls = await Promise.all(allowed.map((key) => questionImageUrl(key)));
  return Object.fromEntries(allowed.map((key, i) => [key, urls[i]!]));
}

/**
 * Questions as a student's browser receives them: each one's pictures signed.
 * Every route that serves a question to a student maps its stripped questions
 * through here — a stored key shows nothing, and a question whose figure is
 * missing cannot be answered.
 */
export function withPictures<T extends Record<string, unknown>>(
  questions: readonly T[],
): Promise<(T & { images: Awaited<ReturnType<typeof withSignedImages>>['images'] })[]> {
  return Promise.all(questions.map((question) => withSignedImages(question)));
}

/** A search that has not started in this long is taken as lost, and a new one queued. */
const FIGURE_SEARCH_STALE_MS = 10 * 60_000;

/**
 * Start finding and cutting a paper's figures (`processPaperFigures` in the
 * worker), or hand back the search already under way for it — a double click,
 * or a second tab, waits on the same job. The id is the Job row the editor
 * polls through `GET /jobs/:id`, owned by the person who asked.
 */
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
