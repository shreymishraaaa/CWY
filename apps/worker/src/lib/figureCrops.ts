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

const PAGE_WIDTH_PX = 1600;
const MAX_GROW = 0.08;
const NEAR = 0.01;
const LABEL = 0.03;
const PAD_PX = 8;
const MIN_CUT_PX = 16;
const PAGE_JPEG_QUALITY = 82;

type Pdfjs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
type CanvasModule = typeof import('@napi-rs/canvas');
type Canvas = import('@napi-rs/canvas').Canvas;

interface Renderer {
  pdfjs: Pdfjs;
  canvas: CanvasModule;
  assets: string;
}

let renderer: Promise<Renderer> | null = null;

async function loadRenderer(): Promise<Renderer | null> {
  renderer ??= (async () => {
    const require = createRequire(import.meta.url);
    const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
    const [pdfjs, canvas] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('@napi-rs/canvas'),
    ]);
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

export interface FigureOwner {
  tenantId: string;
  userId: string;
}

type CropRow = { index: number; figures?: PaperFigureRef[]; images?: QuestionImageItem[] };

interface Cut {
  row: number;
  figure: PaperFigureRef;
  png: Buffer;
  width: number;
  height: number;
  box: [number, number, number, number];
}

const thousandths = (v: number, of: number) => Math.round((v / of) * 1000);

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
  const task = tools.pdfjs.getDocument({
    data: new Uint8Array(pdf),
    standardFontDataUrl: `${tools.assets}standard_fonts/`,
    wasmUrl: `${tools.assets}wasm/`,
    verbosity: 0,
  });
  const cuts: Cut[] = [];
  const pageStores = new Map<number, { key: string; upload: Promise<void> }>();
  try {
    const doc = await task.promise;
    const pages = [...new Set(wanted.flatMap((row) => row.figures!.map((f) => f.page)))]
      .filter((page) => page >= 1 && page <= doc.numPages)
      .sort((a, b) => a - b);

    for (const pageNumber of pages) {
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

async function cutFigure(
  tools: Renderer,
  page: Canvas,
  W: number,
  H: number,
  figure: PaperFigureRef,
): Promise<Omit<Cut, 'row' | 'figure'> | null> {
  const [ymin, xmin, ymax, xmax] = figure.box;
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
