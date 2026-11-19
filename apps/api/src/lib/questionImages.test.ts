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
