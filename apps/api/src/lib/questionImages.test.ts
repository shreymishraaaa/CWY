import { describe, expect, it, vi } from 'vitest';

// The prefix rule is the real one; the store and the tenant lookup are not needed.
vi.mock('@cwy/core', () => ({ findFirstPartyTenant: vi.fn() }));
vi.mock('@cwy/utilities', () => ({
  isQuestionImageKeyOf: (key: string, tenantId: string) =>
    key.startsWith(`test/tenants/${tenantId}/question-images/`),
  questionImageUrl: vi.fn(),
  withSignedImages: vi.fn(),
}));

const { rowWithForeignPicture, withStoredPictures } = await import('./questionImages');

const own = (n: number) => `test/tenants/school/question-images/u1/${n}.png`;
const cwy = (n: number) => `test/tenants/cwy/question-images/op/${n}.png`;
const other = (n: number) => `test/tenants/elsewhere/question-images/u9/${n}.png`;

describe('a saved row’s pictures', () => {
  it('accepts the workspace’s own pictures and CWY’s shared ones', () => {
    expect(
      rowWithForeignPicture(
        [
          { index: 1, images: [{ key: own(1) }] },
          { index: 2, images: [{ key: cwy(1), source: { key: cwy(0), box: [0, 0, 1000, 1000] } }] },
        ],
        ['school', 'cwy'],
      ),
    ).toBeNull();
  });

  it('names the row whose picture — or what it was cut from — is another school’s', () => {
    expect(
      rowWithForeignPicture(
        [
          { index: 1, images: [{ key: own(1) }] },
          { index: 2, images: [{ key: own(2), source: { key: other(1), box: [0, 0, 500, 500] } }] },
        ],
        ['school', 'cwy'],
      ),
    ).toBe(2);
    expect(rowWithForeignPicture([{ index: 3, images: [{ key: '../x.png' }] }], ['school'])).toBe(
      3,
    );
  });

  it('keeps the stored pictures of a row sent without them', () => {
    const stored = [
      { index: 1, images: [{ key: own(1) }], figures: [{ page: 2, box: [100, 100, 400, 600] }] },
      { index: 2, images: [{ key: own(2) }] },
    ];
    const [first, second] = withStoredPictures(
      [
        { index: 1, question: 'Q1' },
        { index: 2, question: 'Q2', images: [] },
      ],
      stored,
    );
    expect(first!.images).toEqual([{ key: own(1), width: null, height: null, alt: null }]);
    expect(first!.figures).toEqual([{ page: 2, box: [100, 100, 400, 600] }]);
    // Sent, and empty: the teacher removed it.
    expect(second!.images).toEqual([]);
  });

  it('never stores a URL an editor was shown', () => {
    const [row] = withStoredPictures(
      [{ index: 1, images: [{ key: own(1), url: 'https://signed.example/x' }] }],
      [],
    );
    expect(row!.images![0]).not.toHaveProperty('url');
  });
});

describe('a similar question’s picture', () => {
  it('is checked like the row’s own', () => {
    expect(
      rowWithForeignPicture(
        [{ index: 4, images: [], similar: [{ images: [{ key: own(7) }] }, { images: [] }] }],
        ['school'],
      ),
    ).toBeNull();
    expect(
      rowWithForeignPicture(
        [{ index: 4, images: [], similar: [{ images: [] }, { images: [{ key: other(7) }] }] }],
        ['school', 'cwy'],
      ),
    ).toBe(4);
  });

  it('is kept, by its text, when sent without one — and removed when sent empty', () => {
    const stored = [
      {
        index: 1,
        similar: [
          { question: 'Identify the asana.', images: [{ key: own(8) }] },
          { question: 'Which part rests on the mat?' },
        ],
      },
    ];
    // The first was removed in a tab from before pictures; the second moved up.
    const [kept] = withStoredPictures(
      [
        {
          index: 1,
          similar: [{ question: 'Identify the asana.' }, { question: 'Name it.', images: [] }],
        },
      ],
      stored,
    );
    expect(kept!.similar![0]!.images).toEqual([
      { key: own(8), width: null, height: null, alt: null },
    ]);
    expect(kept!.similar![1]!.images).toEqual([]);
  });

  it('keeps its choices’ pictures, one per choice, and never what one was cut from', () => {
    const box: [number, number, number, number] = [0, 0, 500, 500];
    const cut = { key: own(1), option: 0, source: { key: own(9), box } };
    const [row] = withStoredPictures(
      [
        {
          index: 1,
          similar: [
            {
              question: 'Which of these is Vajrasana?',
              images: [cut, { key: own(2), option: 1 }, { key: own(3), option: 1 }],
            },
          ],
        },
      ],
      [],
    );
    expect(row!.similar![0]!.images).toEqual([
      { key: own(1), width: null, height: null, alt: null, option: 0 },
      { key: own(2), width: null, height: null, alt: null, option: 1 },
    ]);
  });
});
