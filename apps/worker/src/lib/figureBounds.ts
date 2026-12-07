export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface InkMask {
  width: number;
  height: number;
  ink: Uint8Array;
}

export const INK_LEVEL = 235;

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

interface Shape {
  rect: Rect;
  pixels: number;
  inside: number;
}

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

function union(rects: Rect[]): Rect {
  return rects.reduce((a, b) => ({
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  }));
}

function distance(a: Rect, b: Rect): number {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
  const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  return Math.max(dx, dy);
}

function isSmall(shape: Shape, label: number): boolean {
  return shape.rect.x1 - shape.rect.x0 <= label && shape.rect.y1 - shape.rect.y0 <= label;
}

function linesOf(
  small: Shape[],
  word: number,
): { lineOf: Map<Shape, number>; lines: { rect: Rect; pixels: number; inside: number }[] } {
  const parent = small.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  const byX = small
    .map((shape, i) => ({ shape, i }))
    .sort((a, b) => a.shape.rect.x0 - b.shape.rect.x0);
  for (let a = 0; a < byX.length; a++) {
    const A = byX[a]!.shape.rect;
    for (let b = a + 1; b < byX.length; b++) {
      const B = byX[b]!.shape.rect;
      if (B.x0 - A.x1 > word) break;
      const overlap = Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0);
      const shorter = Math.min(A.y1 - A.y0, B.y1 - B.y0);
      if (overlap > 0 && overlap * 5 >= shorter * 2) parent[find(byX[a]!.i)] = find(byX[b]!.i);
    }
  }
  const roots = new Map<number, number>();
  const lines: { rect: Rect; pixels: number; inside: number }[] = [];
  const lineOf = new Map<Shape, number>();
  small.forEach((shape, i) => {
    const root = find(i);
    let at = roots.get(root);
    if (at === undefined) {
      at = lines.push({ rect: { ...shape.rect }, pixels: 0, inside: 0 }) - 1;
      roots.set(root, at);
    }
    const line = lines[at]!;
    line.rect = union([line.rect, shape.rect]);
    line.pixels += shape.pixels;
    line.inside += shape.inside;
    lineOf.set(shape, at);
  });
  return { lineOf, lines };
}

export function figureBounds(
  mask: InkMask,
  box: Rect,
  options: { near: number; label: number; pad: number },
): Rect | null {
  const shapes = shapesOf(mask, box);
  const small = shapes.filter((shape) => isSmall(shape, options.label));
  const { lineOf, lines } = linesOf(small, options.near);

  const prose = (shape: Shape): boolean => {
    const at = lineOf.get(shape);
    if (at === undefined) return false;
    const line = lines[at]!;
    return line.rect.x1 - line.rect.x0 > options.label * 3 && line.inside * 2 < line.pixels;
  };

  const speck = (shape: Shape): boolean =>
    shape.rect.x1 - shape.rect.x0 <= options.near / 2 &&
    shape.rect.y1 - shape.rect.y0 <= options.near / 2;
  const candidates = shapes.filter((shape) => shape.inside * 2 >= shape.pixels && !prose(shape));
  const solid = candidates.filter((shape) => !speck(shape));
  const inFigure = solid.length ? solid : candidates;
  if (inFigure.length === 0) return null;
  const core = union(inFigure.map((shape) => shape.rect));

  const labels = small.filter(
    (shape) =>
      shape.inside * 2 < shape.pixels &&
      !prose(shape) &&
      !speck(shape) &&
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
