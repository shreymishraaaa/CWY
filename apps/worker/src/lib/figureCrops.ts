/**
 * Cut a paper's figures out of the uploaded PDF.
 *
 * The paper reader says where each figure is printed — a page and a box, and
 * which option a picture is (`PaperFigureRef`). This renders each page that
 * has one, cuts every figure out (`figureBounds` decides the edges), and
 * stores the cut as the question's picture, so the draft reaches the editor
 * with its figures already in place.
 *
 * Each cut records what it was cut from: the page, stored once as a JPEG, and
 * the frame on it. The editor's crop tool then opens on the whole page with
 * the frame drawn, and the teacher can move it wider as well as tighter. The
 * page itself never reaches a student — publishing keeps only the cut.
 *
 * Nothing here fails a paper. A page that will not render, a box with nothing
 * in it, an upload that does not land: that figure stays in `figures`, and the
 * editor tells the teacher which page to take it from — what happened before
 * figures were cut at all.
 *
 * The renderer (pdfjs-dist, drawing on @napi-rs/canvas) is loaded on the first
 * paper that needs it, never at import: a worker that never sees a figure
 * never loads it (AGENTS.md rule 9).
 */

import path from 'node:path';
import { createRequire } from 'node:module';
import { logger } from '@cwy/config';
import {
  MAX_QUESTION_IMAGES,
  type PaperFigureRef,
  type QuestionImageItem,
} from '@cwy/config/contracts';
import { putObject, questionImageKey } from '@cwy/utilities';
import { figureBounds, inkMask, type Rect } from './figureBounds';

/** A page is drawn this wide: about 190 dpi on A4, sharp for a diagram's labels. */
const PAGE_WIDTH_PX = 1600;
/**
 * How far above and below the reader's box the page is read, as a share of its
 * height: room for the rest of a shape the box clipped, and a label beside it.
 */
const MAX_GROW = 0.08;
/** How close a label sits to its figure, as a share of the page's width. */
const NEAR = 0.01;
/** The largest a label is, either way, as a share of the page's width. */
const LABEL = 0.03;
/** White kept around a cut, in pixels. */
const PAD_PX = 8;
/** A cut smaller than this either way is a speck, not a figure. */
const MIN_CUT_PX = 16;
/** The page each cut is taken from, kept for re-cropping: JPEG at this quality. */
const PAGE_JPEG_QUALITY = 82;

type Pdfjs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
type CanvasModule = typeof import('@napi-rs/canvas');
type Canvas = import('@napi-rs/canvas').Canvas;

interface Renderer {
  pdfjs: Pdfjs;
  canvas: CanvasModule;
  /** Where pdf.js reads its standard fonts and image decoders: a path ending in "/". */
  assets: string;
}

let renderer: Promise<Renderer> | null = null;

/**
 * The renderer, loaded once; null (logged) when it cannot be. A failure is not
 * remembered: a worker that started before its packages were installed must
 * not stay blind to figures until it restarts.
 */
async function loadRenderer(): Promise<Renderer | null> {
  renderer ??= (async () => {
    const require = createRequire(import.meta.url);
    const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
    const [pdfjs, canvas] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('@napi-rs/canvas'),
    ]);
    // pdf.js wants URL-shaped paths: forward slashes and a trailing one.
    return { pdfjs, canvas, assets: `${root.split(path.sep).join('/')}/` };
  })();
  try {
    return await renderer;
  } catch (err) {
    renderer = null;
    logger.error(
      'figure crops: the PDF renderer could not be loaded — figures stay to be added by hand',
      { err: err instanceof Error ? err.message : String(err) },
    );
    return null;
  }
}

/** Who the cuts belong to: the workspace and the person who uploaded the paper. */
export interface FigureOwner {
  tenantId: string;
  userId: string;
}

type CropRow = { index: number; figures?: PaperFigureRef[]; images?: QuestionImageItem[] };

/** One figure's cut, before it is uploaded. */
interface Cut {
  row: number;
  figure: PaperFigureRef;
  png: Buffer;
  width: number;
  height: number;
  /** The frame on the page, [ymin, xmin, ymax, xmax] in thousandths of it. */
  box: [number, number, number, number];
}

const thousandths = (v: number, of: number) => Math.round((v / of) * 1000);

/**
 * The rows with their figures cut out: each cut appended to `images` (the
 * question's own, or an option's), and only what could not be cut left in
 * `figures`. Rows without figures come back as they were.
 */
export async function withFigureCrops<T extends CropRow>(
  rows: T[],
  pdf: Buffer,
  owner: FigureOwner,
  deadline: number,
): Promise<T[]> {
  const wanted = rows.filter((row) => row.figures?.length);
  if (wanted.length === 0) return rows;
  const tools = await loadRenderer();
  if (!tools) return rows;

  const started = Date.now();
  // A copy: pdf.js takes ownership of what it is given, and the caller still
  // needs the paper's bytes for the similar questions.
  const task = tools.pdfjs.getDocument({
    data: new Uint8Array(pdf),
    standardFontDataUrl: `${tools.assets}standard_fonts/`,
    wasmUrl: `${tools.assets}wasm/`,
    verbosity: 0,
  });
  const cuts: Cut[] = [];
  // Each page a cut came from: its key, and its upload, started as soon as it is cut.
  const pageStores = new Map<number, { key: string; upload: Promise<void> }>();
  try {
    const doc = await task.promise;
    const pages = [...new Set(wanted.flatMap((row) => row.figures!.map((f) => f.page)))]
      .filter((page) => page >= 1 && page <= doc.numPages)
      .sort((a, b) => a - b);

    for (const pageNumber of pages) {
      // A paper with a figure on every page still finishes; the rest are
      // left for the teacher, which is no worse than before.
      if (Date.now() > deadline) break;
      try {
        const page = await doc.getPage(pageNumber);
        const viewport = page.getViewport({
          scale: PAGE_WIDTH_PX / page.getViewport({ scale: 1 }).width,
        });
        const W = Math.ceil(viewport.width);
        const H = Math.ceil(viewport.height);
        const canvas = tools.canvas.createCanvas(W, H);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);
        // pdf.js is typed for the DOM's canvas; @napi-rs/canvas is its Node stand-in.
        await page.render({ canvas, canvasContext: ctx, viewport } as unknown as Parameters<
          typeof page.render
        >[0]).promise;
        page.cleanup();

        let cutHere = 0;
        for (const row of wanted) {
          for (const figure of row.figures!) {
            if (figure.page !== pageNumber) continue;
            const cut = await cutFigure(tools, canvas, W, H, figure);
            if (!cut) continue;
            cuts.push({ row: row.index, figure, ...cut });
            cutHere++;
          }
        }
        if (cutHere > 0) {
          const key = questionImageKey({ ...owner, contentType: 'image/jpeg' });
          const upload = canvas
            .encode('jpeg', PAGE_JPEG_QUALITY)
            .then((jpeg) => putObject(key, jpeg, 'image/jpeg'));
          // Settled below; never an unhandled rejection meanwhile.
          upload.catch(() => undefined);
          pageStores.set(pageNumber, { key, upload });
        }
      } catch (err) {
        logger.warn('figure crops: a page could not be rendered', {
          page: pageNumber,
          err: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } catch (err) {
    logger.warn('figure crops: the paper could not be opened for its figures', {
      err: err instanceof Error ? err.message : String(err),
    });
    return rows;
  } finally {
    void task.destroy();
  }

  // Upload every cut, and the pages they came from. A cut whose page did not
  // land keeps no source; a cut that did not land stays a figure to add.
  const pagesLanded = new Set<number>();
  await Promise.all(
    [...pageStores].map(([page, { upload }]) =>
      upload.then(
        () => void pagesLanded.add(page),
        (err) =>
          logger.warn('figure crops: a page image could not be stored', {
            page,
            err: err instanceof Error ? err.message : String(err),
          }),
      ),
    ),
  );
  const stored = await Promise.all(
    cuts.map(async (cut) => {
      const key = questionImageKey({ ...owner, contentType: 'image/png' });
      try {
        await putObject(key, cut.png, 'image/png');
        return { cut, key };
      } catch (err) {
        logger.warn('figure crops: a figure could not be stored', {
          err: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    }),
  );

  const byRow = new Map<number, { cut: Cut; key: string }[]>();
  for (const entry of stored) {
    if (!entry) continue;
    byRow.set(entry.cut.row, [...(byRow.get(entry.cut.row) ?? []), entry]);
  }
  logger.info('figure crops: figures cut from the paper', {
    figures: wanted.reduce((n, row) => n + row.figures!.length, 0),
    cut: stored.filter(Boolean).length,
    pages: pageStores.size,
    ms: Date.now() - started,
  });

  return rows.map((row) => {
    const done = byRow.get(row.index);
    if (!done?.length) return row;
    const images = [...(row.images ?? [])];
    const left: PaperFigureRef[] = [];
    for (const figure of row.figures ?? []) {
      const entry = done.find((d) => d.cut.figure === figure);
      const option = figure.option ?? null;
      const room =
        option === null
          ? images.filter((image) => image.option == null).length < MAX_QUESTION_IMAGES
          : !images.some((image) => image.option === option);
      if (!entry || !room) {
        left.push(figure);
        continue;
      }
      const pageKey = pageStores.get(figure.page)?.key;
      images.push({
        key: entry.key,
        width: entry.cut.width,
        height: entry.cut.height,
        alt: null,
        ...(option === null ? {} : { option }),
        ...(pageKey && pagesLanded.has(figure.page)
          ? { source: { key: pageKey, box: entry.cut.box, rotate: 0 as const } }
          : {}),
      });
    }
    return { ...row, images, figures: left };
  });
}

/** One figure's cut from a rendered page, or null when its box holds no figure. */
async function cutFigure(
  tools: Renderer,
  page: Canvas,
  W: number,
  H: number,
  figure: PaperFigureRef,
): Promise<Omit<Cut, 'row' | 'figure'> | null> {
  const [ymin, xmin, ymax, xmax] = figure.box;
  // The page's whole width, and a band above and below the box: room for the
  // rest of a shape the box clipped, and every line of text the box reached
  // into at its full length — a fragment of a line can look like a label.
  const region: Rect = {
    x0: 0,
    y0: Math.max(0, Math.floor((ymin / 1000 - MAX_GROW) * H)),
    x1: W,
    y1: Math.min(H, Math.ceil((ymax / 1000 + MAX_GROW) * H)),
  };
  const rw = region.x1 - region.x0;
  const rh = region.y1 - region.y0;
  if (rw < MIN_CUT_PX || rh < MIN_CUT_PX) return null;
  const pixels = page.getContext('2d').getImageData(region.x0, region.y0, rw, rh);
  const bounds = figureBounds(
    inkMask(pixels.data, rw, rh),
    {
      x0: (xmin / 1000) * W - region.x0,
      y0: (ymin / 1000) * H - region.y0,
      x1: (xmax / 1000) * W - region.x0,
      y1: (ymax / 1000) * H - region.y0,
    },
    { near: Math.round(NEAR * W), label: Math.round(LABEL * W), pad: PAD_PX },
  );
  if (!bounds) return null;
  const width = bounds.x1 - bounds.x0;
  const height = bounds.y1 - bounds.y0;
  if (width < MIN_CUT_PX || height < MIN_CUT_PX) return null;

  const out = tools.canvas.createCanvas(width, height);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(
    page,
    region.x0 + bounds.x0,
    region.y0 + bounds.y0,
    width,
    height,
    0,
    0,
    width,
    height,
  );
  const x0 = region.x0 + bounds.x0;
  const y0 = region.y0 + bounds.y0;
  return {
    png: await out.encode('png'),
    width,
    height,
    box: [
      thousandths(y0, H),
      thousandths(x0, W),
      thousandths(y0 + height, H),
      thousandths(x0 + width, W),
    ],
  };
}
