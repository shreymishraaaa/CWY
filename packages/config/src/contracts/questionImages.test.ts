import { describe, expect, it } from 'vitest';
import {
  MAX_QUESTION_IMAGES,
  draftQuestionImages,
  paperFigureRefs,
  questionImageKeys,
  storedQuestionImages,
  teacherPaperItemBody,
} from './api';

const key = (n: number) => `local/tenants/t1/question-images/u1/${n}.png`;

describe('a row’s pictures, as a draft keeps them', () => {
  it('keeps what parses, in order, once each, and never a URL', () => {
    expect(
      draftQuestionImages([
        { key: key(1), url: 'https://signed', width: 400, height: 300 },
        { key: key(1), width: 10, height: 10 },
        { nope: true },
        { key: key(2), alt: '  Triangle ABC  ' },
      ]),
    ).toEqual([
      { key: key(1), width: 400, height: 300, alt: null },
      { key: key(2), width: null, height: null, alt: 'Triangle ABC' },
    ]);
  });

  it('holds four of the question’s own and one per option', () => {
    const own = Array.from({ length: 6 }, (_, i) => ({ key: key(i) }));
    const options = [
      { key: key(10), option: 0 },
      { key: key(11), option: 0 },
      { key: key(12), option: 3 },
    ];
    const kept = draftQuestionImages([...own, ...options]);
    expect(kept.filter((image) => image.option == null)).toHaveLength(MAX_QUESTION_IMAGES);
    expect(kept.filter((image) => image.option != null).map((image) => image.key)).toEqual([
      key(10),
      key(12),
    ]);
  });

  it('keeps what a picture was cut from in a draft, and drops it when published', () => {
    const cut = {
      key: key(2),
      source: { key: key(1), box: [100, 50, 600, 900], rotate: 90 },
    };
    expect(draftQuestionImages([cut])[0]?.source).toEqual({
      key: key(1),
      box: [100, 50, 600, 900],
      rotate: 90,
    });
    expect(storedQuestionImages([cut])[0]).not.toHaveProperty('source');
    expect(questionImageKeys(draftQuestionImages([cut]))).toEqual([key(2), key(1)]);
  });

  it('drops a source whose box has no area', () => {
    expect(
      draftQuestionImages([{ key: key(2), source: { key: key(1), box: [500, 0, 505, 1000] } }])[0],
    ).not.toHaveProperty('source');
  });
});

describe('figure boxes the paper reader returns', () => {
  it('keeps real boxes with their page and option', () => {
    expect(
      paperFigureRefs([
        { page: 2, box: [120, 80, 480, 620] },
        { page: 2, box: [500, 80, 700, 300], option: 1 },
        { page: 3, box: [600, 100, 400, 900] }, // corners out of order
        { page: 0, box: [0, 0, 500, 500] }, // no page 0
        { page: 1, box: [0, 0, 5, 1000] }, // a line, not a figure
        { page: 1, box: [0, 0, 1200, 500] }, // off the page
      ]),
    ).toEqual([
      { page: 2, box: [120, 80, 480, 620] },
      { page: 2, box: [500, 80, 700, 300], option: 1 },
    ]);
  });

  it('reads anything that is not a list as no figures', () => {
    expect(paperFigureRefs(null)).toEqual([]);
    expect(paperFigureRefs('page 2')).toEqual([]);
  });
});

describe('a paper row with pictures', () => {
  const row = { index: 1, question: 'Find the area of the shaded region.', answer: '42 cm²' };

  it('accepts the question’s pictures and the options’', () => {
    const parsed = teacherPaperItemBody.safeParse({
      ...row,
      images: [{ key: key(1) }, { key: key(2), option: 0 }],
    });
    expect(parsed.success).toBe(true);
  });

  it('leaves `images` out when a row did not send it, so a save keeps what is stored', () => {
    const parsed = teacherPaperItemBody.parse(row);
    expect(parsed.images).toBeUndefined();
  });

  it('refuses a picture for a seventh option', () => {
    expect(
      teacherPaperItemBody.safeParse({ ...row, images: [{ key: key(1), option: 6 }] }).success,
    ).toBe(false);
  });
});
