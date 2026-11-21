import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getObjectBytes } = vi.hoisted(() => ({ getObjectBytes: vi.fn() }));
vi.mock('@cwy/utilities', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cwy/utilities')>()),
  getObjectBytes,
}));

import { allFigures, figureMediaFor, imageDimensions } from './questionFigures';

describe('imageDimensions', () => {
  it('reads a PNG’s size from its header', () => {
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
    png.writeUInt32BE(13, 8);
    png.write('IHDR', 12, 'latin1');
    png.writeUInt32BE(1408, 16);
    png.writeUInt32BE(768, 20);
    expect(imageDimensions(png)).toEqual({ width: 1408, height: 768 });
  });

  it('walks a JPEG’s segments to its frame', () => {
    const jpeg = Buffer.from([
      0xff,
      0xd8, // start of image
      0xff,
      0xe0,
      0x00,
      0x04,
      0x00,
      0x00, // an APP0 segment to skip
      0xff,
      0xc0,
      0x00,
      0x11,
      0x08,
      0x02,
      0x58,
      0x03,
      0x20,
      0x03,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
    ]);
    expect(imageDimensions(jpeg)).toEqual({ width: 800, height: 600 });
  });

  it('answers null for anything else', () => {
    expect(imageDimensions(Buffer.from('<svg/>'))).toBeNull();
    expect(imageDimensions(Buffer.alloc(0))).toBeNull();
    expect(imageDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00]))).toBeNull();
  });
});

describe('figureMediaFor', () => {
  const key = (name: string) => `local/tenants/t1/question-images/u1/${name}.png`;
  const own = { key: key('figure') };
  const choice = (option: number) => ({ key: key(`choice-${option}`), option });
  const bytes = (k: string) => Buffer.from(k);

  beforeEach(() => {
    getObjectBytes.mockReset();
    getObjectBytes.mockImplementation(async (k: string) => bytes(k));
  });

  it('keeps a row’s picture choices apart from its figure, in choice order', async () => {
    const media = await figureMediaFor({
      options: ['Figure (a)', 'Figure (b)'],
      images: [choice(1), own, choice(0)],
    });
    expect(media.figures).toEqual([{ data: bytes(own.key), mimeType: 'image/png' }]);
    expect(media.choicePictures?.map((c) => c.image.option)).toEqual([0, 1]);
    expect(media.choicePictures?.map((c) => c.media.data)).toEqual([
      bytes(choice(0).key),
      bytes(choice(1).key),
    ]);
    // A call that reads them alike gets the figure first, then the choices.
    expect(allFigures(media).figures?.map((m) => m.data)).toEqual([
      bytes(own.key),
      bytes(choice(0).key),
      bytes(choice(1).key),
    ]);
  });

  it('shows a set missing one choice’s picture as figures, as before', async () => {
    getObjectBytes.mockImplementation(async (k: string) => {
      if (k === choice(1).key) throw new Error('gone');
      return bytes(k);
    });
    const media = await figureMediaFor({
      options: ['Figure (a)', 'Figure (b)'],
      images: [choice(0), choice(1)],
    });
    expect(media.choicePictures).toBeUndefined();
    expect(media.figures?.map((m) => m.data)).toEqual([bytes(choice(0).key)]);
  });
});
