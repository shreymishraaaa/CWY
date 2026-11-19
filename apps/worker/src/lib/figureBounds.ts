/**
 * Where to cut a figure out of a rendered page.
 *
 * The paper reader's box is close but not exact. On test papers it clipped a
 * triangle's vertex labels, cut a square's right edge off, and reached up into
 * the question's own line. So the cut is not the box: it is built from the
 * SHAPES on the page — each connected run of ink, a whole outline, one label,
 * one glyph of text:
 *
 *   1. A shape at least half inside the box is part of the figure — the whole
 *      of it, so a clipped square comes back square.
 *   2. A shape the box only grazes (a line of question text it reached into)
 *      is left out.
 *   3. A small shape right next to the figure — a vertex label, a tick value —
 *      is taken in, once: never a neighbour's neighbour, so a cut cannot creep
 *      along a line of text, word by word.
 *
 * Then a little white goes round it. Pure, over a mask of inked pixels, so it
 * can be tested without a renderer.
 */

export interface Rect {
  x0: number;
  y0: number;
  /** Exclusive. */
  x1: number;
  /** Exclusive. */
  y1: number;
}

/** A region of a page as a mask: 1 where the pixel is ink. */
export interface InkMask {
  width: number;
  height: number;
  ink: Uint8Array;
}

/** A pixel at or darker than this (0–255, the darkest channel) is ink. */
export const INK_LEVEL = 235;

/** The mask of an RGBA image: ink where any channel is dark and the pixel is opaque. */
export function inkMask(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): InkMask {
  const ink = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < ink.length; p++, i += 4) {
    const darkest = Math.min(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
    ink[p] = rgba[i + 3]! > 32 && darkest <= INK_LEVEL ? 1 : 0;
  }
  return { width, height, ink };
}

/** One connected run of ink. */
interface Shape {
  rect: Rect;
  pixels: number;
  inside: number;
}

/** Every shape in the mask (8-connected), with how much of each lies inside `box`. */
function shapesOf(mask: InkMask, box: Rect): Shape[] {
  const { width, height, ink } = mask;
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const shapes: Shape[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    const shape: Shape = { rect: { x0: width, y0: height, x1: 0, y1: 0 }, pixels: 0, inside: 0 };
    while (top > 0) {
      const p = stack[--top]!;
      const x = p % width;
      const y = (p - x) / width;
      shape.pixels++;
      if (x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1) shape.inside++;
      if (x < shape.rect.x0) shape.rect.x0 = x;
      if (y < shape.rect.y0) shape.rect.y0 = y;
      if (x + 1 > shape.rect.x1) shape.rect.x1 = x + 1;
      if (y + 1 > shape.rect.y1) shape.rect.y1 = y + 1;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const q = ny * width + nx;
          if (ink[q] && !seen[q]) {
            seen[q] = 1;
            stack[top++] = q;
          }
        }
      }
    }
    shapes.push(shape);
  }
  return shapes;
}

/** The smallest rectangle round all of these. */
function union(rects: Rect[]): Rect {
  return rects.reduce((a, b) => ({
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  }));
}

/** The white between two rectangles (0 when they touch or overlap). */
function distance(a: Rect, b: Rect): number {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
  const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  return Math.max(dx, dy);
}

/**
 * The figure's rectangle in the mask, or null when no shape is in `box`.
 *
 * @param box    The reader's box, in the mask's pixels.
 * @param near   How close a small shape must be to the figure to be its label.
 * @param label  The largest a label may be, either way, in pixels.
 * @param pad    White kept around the figure, inside the mask.
 */
export function figureBounds(
  mask: InkMask,
  box: Rect,
  options: { near: number; label: number; pad: number },
): Rect | null {
  const shapes = shapesOf(mask, box);
  const inFigure = shapes.filter((shape) => shape.inside * 2 >= shape.pixels);
  if (inFigure.length === 0) return null;
  const core = union(inFigure.map((shape) => shape.rect));

  // Labels next to the figure, measured from the figure alone — never from a
  // label just added, which is what keeps a cut off a line of text.
  const labels = shapes.filter(
    (shape) =>
      shape.inside * 2 < shape.pixels &&
      shape.rect.x1 - shape.rect.x0 <= options.label &&
      shape.rect.y1 - shape.rect.y0 <= options.label &&
      distance(shape.rect, core) <= options.near,
  );
  const figure = labels.length ? union([core, ...labels.map((shape) => shape.rect)]) : core;

  return {
    x0: Math.max(0, figure.x0 - options.pad),
    y0: Math.max(0, figure.y0 - options.pad),
    x1: Math.min(mask.width, figure.x1 + options.pad),
    y1: Math.min(mask.height, figure.y1 + options.pad),
  };
}
