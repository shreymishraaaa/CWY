/**
 * A similar question with a picture of its own, through drafting with the
 * model calls mocked out: what is asserted is the orchestration — the picture
 * is drawn from the brief and the row's figure, stored, checked looking at
 * that picture, and the draft dropped whenever any of that fails.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuestionImageItem } from '@cwy/config/contracts';

const { generateJson, generateImage } = vi.hoisted(() => ({
  generateJson: vi.fn(),
  generateImage: vi.fn(),
}));

vi.mock('./providers/openrouter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./providers/openrouter')>()),
  generateJson,
  generateImage,
  isOpenRouterConfigured: () => true,
}));

import { draftSimilarQuestions, type SimilarSource } from './similarQuestions';
import type { AiMedia } from './providers/openrouter';

const png = (marker: number): AiMedia => ({
  data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, marker]),
  mimeType: 'image/png',
});
const figure = png(1);
const drawn = png(2);

const source: SimilarSource = {
  index: 1,
  type: 'MCQ',
  question: 'Identify the Asana.',
  options: ['Shavasana', 'Padmasana', 'Halasana', 'Sukhasana'],
  answer: 'Shavasana',
  marks: 1,
  figures: [figure],
};

const newAsana = {
  question: 'Identify the asana.',
  options: ['Tadasana', 'Vrikshasana', 'Bhujangasana', 'Dhanurasana'],
  correctOptionIdx: 1,
  answer: 'Vrikshasana',
  lightHint: 'Look at how the legs are placed.',
  explanation: 'Vrikshasana is the tree pose\n1. Look — one foot rests on the other thigh',
  markingScheme: [],
  mistakes: ['Confusing it with Tadasana'],
  pictureBrief:
    'A person balancing on the left leg, right foot pressed on the inner left thigh, palms joined overhead.',
};
const sameFigure = {
  question: 'In the asana shown in the picture, which part of the body rests on the ground?',
  options: ['Only the feet', 'Only the hands', 'The whole back', 'The knees'],
  correctOptionIdx: 2,
  answer: 'The whole back',
  lightHint: 'Look at what touches the mat.',
  explanation: 'Shavasana is lying flat\n1. Look — the back is on the mat',
  markingScheme: [],
  mistakes: ['Guessing the feet'],
  pictureBrief: null,
};

/** The drafting call answers `similar`; each check answers what `verdict` says for its picture. */
function model(verdict: { drawn: number; shared: number }) {
  generateJson.mockImplementation(async (args: { surface: string; images?: AiMedia[] }) => {
    if (args.surface === 'similar_questions') {
      return { items: [{ ref: 'Q1', similar: [newAsana, sameFigure] }] };
    }
    const sawDrawn = args.images?.[0] === drawn;
    return {
      answers: [{ ref: 'C1', correctOptionIdx: sawDrawn ? verdict.drawn : verdict.shared }],
    };
  });
}

const stored: QuestionImageItem = {
  key: 'local/tenants/t1/question-images/u1/new.png',
  width: 1408,
  height: 768,
  alt: null,
};
const draft = (storePicture?: (picture: AiMedia) => Promise<QuestionImageItem>) =>
  draftSimilarQuestions({
    board: 'CBSE',
    grade: 'TWELVE',
    subjectSlug: 'physical-education',
    subjectName: 'Physical Education',
    sources: [source],
    deadline: Date.now() + 60_000,
    storePicture,
  });

beforeEach(() => {
  generateJson.mockReset();
  generateImage.mockReset();
});

describe('a similar question with a picture of its own', () => {
  it('is drawn from its brief in the style of the row’s figure, stored, and checked against it', async () => {
    model({ drawn: 1, shared: 2 });
    generateImage.mockResolvedValue(drawn);
    const store = vi.fn(async () => stored);

    const out = await draft(store);

    const [first, second] = out.get(1)!;
    expect(first).toMatchObject({ question: 'Identify the asana.', images: [stored] });
    expect(first).not.toHaveProperty('pictureBrief');
    // The other asks about the row's own figure, as before.
    expect(second?.images).toBeUndefined();
    expect(store).toHaveBeenCalledWith(drawn);

    const [drawArgs] = generateImage.mock.calls[0]!;
    expect(drawArgs.images).toEqual([figure]);
    expect(drawArgs.user).toContain('<picture_brief>');
    expect(drawArgs.user).toContain('right foot pressed on the inner left thigh');
    // Two checks: the drawn one looking at its own picture, the other at the row's.
    const checks = generateJson.mock.calls.filter(([a]) => a.surface === 'similar_check');
    expect(checks.map(([a]) => a.images?.[0])).toEqual(expect.arrayContaining([drawn, figure]));
    expect(checks).toHaveLength(2);
  });

  it('is dropped when its picture cannot be drawn', async () => {
    model({ drawn: 1, shared: 2 });
    generateImage.mockRejectedValue(new Error('upstream'));
    const out = await draft(async () => stored);
    expect(out.get(1)?.map((s) => s.question)).toEqual([sameFigure.question]);
  });

  it('is dropped when the check, looking at the drawn picture, disagrees with its key', async () => {
    model({ drawn: 0, shared: 2 });
    generateImage.mockResolvedValue(drawn);
    const out = await draft(async () => stored);
    expect(out.get(1)?.map((s) => s.question)).toEqual([sameFigure.question]);
  });

  it('is dropped, and nothing drawn, when there is nowhere to keep a picture', async () => {
    model({ drawn: 1, shared: 2 });
    const out = await draft(undefined);
    expect(generateImage).not.toHaveBeenCalled();
    expect(out.get(1)?.map((s) => s.question)).toEqual([sameFigure.question]);
  });

  it('is dropped when its picture cannot be stored', async () => {
    model({ drawn: 1, shared: 2 });
    generateImage.mockResolvedValue(drawn);
    const out = await draft(async () => {
      throw new Error('S3 down');
    });
    expect(out.get(1)?.map((s) => s.question)).toEqual([sameFigure.question]);
  });

  it('stores nothing for a draft the check drops', async () => {
    model({ drawn: 0, shared: 2 });
    generateImage.mockResolvedValue(drawn);
    const store = vi.fn(async () => stored);
    await draft(store);
    expect(generateImage).toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
  });

  it('refuses a picture a question may not carry', async () => {
    model({ drawn: 1, shared: 2 });
    generateImage.mockResolvedValue({ data: Buffer.from('<svg/>'), mimeType: 'image/svg+xml' });
    const store = vi.fn(async () => stored);
    const out = await draft(store);
    expect(store).not.toHaveBeenCalled();
    expect(out.get(1)?.map((s) => s.question)).toEqual([sameFigure.question]);
  });
});

describe('a similar question whose choices are pictures', () => {
  const labels = ['Figure (a)', 'Figure (b)', 'Figure (c)', 'Figure (d)'];
  const rowChoices = [11, 12, 13, 14].map(png);
  const choiceSource: SimilarSource = {
    index: 2,
    type: 'MCQ',
    question: 'Which of these is Shavasana?',
    options: labels,
    answer: 'Figure (a)',
    marks: 1,
    choicePictures: rowChoices.map((media, option) => ({
      image: { key: `local/tenants/t1/question-images/u1/row-${option}.png`, option },
      media,
    })),
  };
  const briefs = ['Bhujangasana.', 'Halasana.', 'Vrikshasana.', 'Tadasana.'];
  // One drawn picture per brief, so what was drawn for which choice can be told apart.
  const drawnFor = (brief: string) => png(20 + briefs.indexOf(brief));
  const newSet = {
    ...sameFigure,
    question: 'Which of these is Halasana?',
    options: ['Bhujangasana', 'Halasana', 'Vrikshasana', 'Tadasana'],
    correctOptionIdx: 1,
    answer: 'Figure (b)',
    choiceBriefs: briefs,
  };
  const sameSet = {
    ...sameFigure,
    question: 'Which of these is Vajrasana?',
    options: labels,
    correctOptionIdx: 2,
    answer: 'Figure (c)',
    choiceBriefs: null,
  };

  function choiceModel(verdict: { drawn: number; shared: number }) {
    generateJson.mockImplementation(async (args: { surface: string; images?: AiMedia[] }) => {
      if (args.surface === 'similar_questions') {
        return { items: [{ ref: 'Q1', similar: [newSet, sameSet] }] };
      }
      const sawRow = args.images?.[0] === rowChoices[0];
      return {
        answers: [{ ref: 'C1', correctOptionIdx: sawRow ? verdict.shared : verdict.drawn }],
      };
    });
    generateImage.mockImplementation(async (args: { user: string }) =>
      drawnFor(briefs.find((brief) => args.user.includes(brief))!),
    );
  }
  let stores = 0;
  const store = vi.fn(async (_picture: AiMedia): Promise<QuestionImageItem> => ({
    key: `local/tenants/t1/question-images/u1/drawn-${++stores}.png`,
    width: null,
    height: null,
    alt: null,
  }));
  const draftChoices = () =>
    draftSimilarQuestions({
      board: 'CBSE',
      grade: 'TWELVE',
      subjectSlug: 'physical-education',
      subjectName: 'Physical Education',
      sources: [choiceSource],
      deadline: Date.now() + 60_000,
      storePicture: store,
    });

  beforeEach(() => {
    stores = 0;
    store.mockClear();
  });

  it('is drafted looking at the row’s choices, each named by its place', async () => {
    choiceModel({ drawn: 1, shared: 2 });
    await draftChoices();
    const [drafting] = generateJson.mock.calls.find(([a]) => a.surface === 'similar_questions')!;
    expect(drafting.images).toEqual(rowChoices);
    expect(drafting.user).toContain('choice (1) is attached image 1');
  });

  it('draws one picture per choice in the style of the row’s, checks it looking at them, then keeps them', async () => {
    choiceModel({ drawn: 1, shared: 2 });

    const out = await draftChoices();

    const [drawnSet, reused] = out.get(2)!;
    expect(drawnSet).toMatchObject({ question: newSet.question, options: labels });
    expect(drawnSet).not.toHaveProperty('choiceBriefs');
    expect(drawnSet?.images?.map((image) => image.option)).toEqual([0, 1, 2, 3]);
    expect(store.mock.calls.map(([media]) => media)).toEqual(briefs.map(drawnFor));
    // The other asks about the row's own pictures, under its own labels.
    expect(reused?.images?.map((image) => image.key)).toEqual(
      choiceSource.choicePictures!.map(({ image }) => image.key),
    );

    for (const [drawArgs] of generateImage.mock.calls) {
      expect(drawArgs.images).toEqual(rowChoices.slice(0, 2));
    }
    const checks = generateJson.mock.calls.filter(([a]) => a.surface === 'similar_check');
    expect(checks).toHaveLength(2);
    const drawnCheck = checks.find(([a]) => a.images?.[0] !== rowChoices[0])![0];
    expect(drawnCheck.images).toEqual(briefs.map(drawnFor));
    expect(drawnCheck.user).toContain('choice (3) is attached image 4');
  });

  it('is dropped, and nothing of it stored, when one of its choices cannot be drawn', async () => {
    choiceModel({ drawn: 1, shared: 2 });
    generateImage.mockImplementation(async (args: { user: string }) => {
      if (args.user.includes('Vrikshasana.')) throw new Error('upstream');
      return drawnFor(briefs.find((brief) => args.user.includes(brief))!);
    });
    const out = await draftChoices();
    expect(out.get(2)?.map((s) => s.question)).toEqual([sameSet.question]);
    expect(store).not.toHaveBeenCalled();
  });

  it('is dropped, and nothing stored, when the check looking at its pictures disagrees', async () => {
    choiceModel({ drawn: 3, shared: 2 });
    const out = await draftChoices();
    expect(out.get(2)?.map((s) => s.question)).toEqual([sameSet.question]);
    expect(store).not.toHaveBeenCalled();
  });
});
