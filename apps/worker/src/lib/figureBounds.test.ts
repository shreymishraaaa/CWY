import { describe, expect, it } from 'vitest';
import { figureBounds, inkMask, type InkMask } from './figureBounds';

/** A blank page of `width` × `height` with ink painted in rectangles. */
function page(
  width: number,
  height: number,
  ...inked: [number, number, number, number][]
): InkMask {
  const ink = new Uint8Array(width * height);
  for (const [x0, y0, x1, y1] of inked) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) ink[y * width + x] = 1;
  }
  return { width, height, ink };
}

/** A square outline: one shape, as a drawn figure is. */
function outline(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): [number, number, number, number][] {
  return [
    [x0, y0, x1, y0 + 2],
    [x0, y1 - 2, x1, y1],
    [x0, y0, x0 + 2, y1],
    [x1 - 2, y0, x1, y1],
  ];
}

const opts = { near: 8, label: 20, pad: 0 };

describe('where a figure is cut', () => {
  it('trims the reader’s box to the figure, with a little white round it', () => {
    const mask = page(200, 200, ...outline(60, 60, 120, 110));
    expect(figureBounds(mask, { x0: 40, y0: 40, x1: 150, y1: 150 }, { ...opts, pad: 4 })).toEqual({
      x0: 56,
      y0: 56,
      x1: 124,
      y1: 114,
    });
  });

  // As a live upload drew it: option (A)'s box cut the square's right side off.
  it('keeps the whole of a shape the box clipped', () => {
    const mask = page(200, 200, ...outline(60, 60, 120, 110));
    expect(figureBounds(mask, { x0: 55, y0: 55, x1: 100, y1: 115 }, opts)).toEqual({
      x0: 60,
      y0: 60,
      x1: 120,
      y1: 110,
    });
  });

  // As a live upload drew it: an option's box reached up into the question's
  // line, and the cut then crept along it word by word.
  it('leaves out text the box only grazes, and never creeps along a line of it', () => {
    const words: [number, number, number, number][] = [];
    for (let x = 5; x < 195; x += 14) words.push([x, 20, x + 10, 32]); // a line of text
    const mask = page(200, 200, ...words, ...outline(70, 50, 130, 110));
    // The box reaches 3 px into the text's bottom.
    expect(figureBounds(mask, { x0: 65, y0: 29, x1: 135, y1: 115 }, opts)).toEqual({
      x0: 70,
      y0: 50,
      x1: 130,
      y1: 110,
    });
  });

  it('takes in a label beside the figure, but not a label beside that label', () => {
    const mask = page(
      200,
      200,
      ...outline(60, 60, 120, 110),
      [124, 100, 132, 112], // "C", 4 px off the corner
      [136, 100, 144, 112], // the next letter, 4 px off "C" but 16 px off the figure
    );
    expect(figureBounds(mask, { x0: 58, y0: 58, x1: 122, y1: 112 }, opts)).toEqual({
      x0: 60,
      y0: 60,
      x1: 132,
      y1: 112,
    });
  });

  // As the reference Class 2 paper came back: option (A)'s box reached up into
  // "1. Which of the following machine…" far enough that every letter it
  // covered was mostly inside it. The line runs on well past the box.
  it('leaves out a line of question text even where the box covers its letters', () => {
    const line: [number, number, number, number][] = [];
    for (let x = 5; x < 395; x += 14) line.push([x, 20, x + 10, 34]); // 16 px above the frame
    const mask = page(400, 200, ...line, ...outline(60, 50, 160, 150));
    expect(figureBounds(mask, { x0: 55, y0: 22, x1: 165, y1: 155 }, { ...opts, near: 16 })).toEqual(
      {
        x0: 60,
        y0: 50,
        x1: 160,
        y1: 150,
      },
    );
  });

  it('is not pulled up over a line of text by the dot of an "i" in it', () => {
    const line: [number, number, number, number][] = [];
    for (let x = 5; x < 395; x += 14) line.push([x, 20, x + 10, 34]);
    // The dot sits above the letters and touches none of them.
    const mask = page(400, 200, ...line, [120, 14, 123, 17], ...outline(60, 50, 160, 150));
    // The box takes in the whole height of the line this time.
    expect(figureBounds(mask, { x0: 55, y0: 10, x1: 165, y1: 155 }, { ...opts, near: 16 })).toEqual(
      {
        x0: 60,
        y0: 50,
        x1: 160,
        y1: 150,
      },
    );
  });

  it('keeps a measurement written under the figure inside the box, a line away from it', () => {
    // "12 cm": three glyphs, 20 px below the base — further than `near`.
    const mask = page(
      200,
      200,
      ...outline(40, 30, 160, 110),
      [80, 130, 88, 142],
      [90, 130, 98, 142],
      [106, 133, 114, 142],
    );
    expect(figureBounds(mask, { x0: 35, y0: 25, x1: 165, y1: 150 }, opts)?.y1).toBe(142);
  });

  it('does not take in something large as a label', () => {
    const mask = page(200, 200, ...outline(60, 60, 120, 110), [124, 60, 190, 110]);
    expect(figureBounds(mask, { x0: 58, y0: 58, x1: 122, y1: 112 }, opts)?.x1).toBe(120);
  });

  it('finds nothing in a box with no ink of its own', () => {
    expect(figureBounds(page(100, 100), { x0: 10, y0: 10, x1: 90, y1: 90 }, opts)).toBeNull();
    // Ink nearby, none of it mostly inside.
    expect(
      figureBounds(page(100, 100, [5, 5, 40, 40]), { x0: 35, y0: 35, x1: 60, y1: 60 }, opts),
    ).toBeNull();
  });

  it('keeps the cut on the page', () => {
    const mask = page(100, 100, ...outline(0, 0, 30, 30));
    expect(figureBounds(mask, { x0: 0, y0: 0, x1: 40, y1: 40 }, { ...opts, pad: 8 })).toEqual({
      x0: 0,
      y0: 0,
      x1: 38,
      y1: 38,
    });
  });
});

describe('ink', () => {
  it('is any dark, opaque pixel — light shading included, white and transparent not', () => {
    // white, black, light grey shading, transparent black
    const rgba = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 220, 220, 220, 255, 0, 0, 0, 0]);
    expect([...inkMask(rgba, 4, 1).ink]).toEqual([0, 1, 1, 0]);
  });
});
