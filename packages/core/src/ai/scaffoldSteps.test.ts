/**
 * The Pink scaffold must never hand the student an option: the paper is still
 * open, and the card the question became is reattempted later. The
 * deterministic check behind that, without a model.
 */
import { describe, expect, it } from 'vitest';
import { stepsWithoutOptionQuotes } from './scaffoldSteps';

const OPTIONS = ['12', 'x = 2', 'It holds only for positive integers'];

const step = (title: string, detail: string) => ({ title, detail });

describe('scaffold steps with the options taken out', () => {
  it('keeps steps that build up to the question without answering it', () => {
    const scaffold = {
      title: 'Find the HCF by Euclid’s lemma',
      steps: [
        step('Recall the lemma', 'Any integer a can be written as bq + r, with 0 ≤ r < b.'),
        step('Divide the larger number', 'Divide the larger number by the smaller one.'),
        step('Repeat with the remainder', 'Keep dividing until the remainder is 0.'),
      ],
    };
    expect(stepsWithoutOptionQuotes(scaffold, OPTIONS)).toEqual(scaffold);
  });

  it('drops only the sentence that quotes an option', () => {
    const scaffold = stepsWithoutOptionQuotes(
      {
        title: 'Find the HCF',
        steps: [
          step('Divide', 'Divide the larger by the smaller.'),
          step('Repeat', 'Repeat with the remainder. So the HCF is 12.'),
        ],
      },
      OPTIONS,
    );
    expect(scaffold?.steps).toEqual([
      step('Divide', 'Divide the larger by the smaller.'),
      step('Repeat', 'Repeat with the remainder.'),
    ]);
  });

  it('drops a step whose title quotes an option, or whose detail is all quotes', () => {
    const scaffold = stepsWithoutOptionQuotes(
      {
        title: 'Find the HCF',
        steps: [
          step('Divide', 'Divide the larger by the smaller.'),
          step('Conclude that x = 2', 'Substitute back.'),
          step('Check', 'The HCF is 12.'),
          step('Repeat', 'Repeat with the remainder.'),
        ],
      },
      OPTIONS,
    );
    expect(scaffold?.steps.map((s) => s.title)).toEqual(['Divide', 'Repeat']);
  });

  it('discards the whole scaffold when its title quotes an option', () => {
    expect(
      stepsWithoutOptionQuotes(
        {
          title: 'Why it holds only for positive integers',
          steps: [step('One', 'A rule.'), step('Two', 'Another rule.')],
        },
        OPTIONS,
      ),
    ).toBeNull();
  });

  it('discards a scaffold left with fewer than two steps', () => {
    expect(
      stepsWithoutOptionQuotes(
        {
          title: 'Find the HCF',
          steps: [step('Divide', 'Divide the larger by the smaller.'), step('Check', 'It is 12.')],
        },
        OPTIONS,
      ),
    ).toBeNull();
  });

  it('keeps at most five steps', () => {
    const scaffold = stepsWithoutOptionQuotes(
      {
        title: 'Find the HCF',
        steps: ['a', 'b', 'c', 'd', 'e', 'f'].map((t) => step(t, `Step ${t}.`)),
      },
      OPTIONS,
    );
    expect(scaffold?.steps.map((s) => s.title)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('the visuals of a question with a picture', () => {
  const POSES = ['Kyphosis', 'Flat foot', 'Knock knees'];
  const withVisual = (visual: unknown) => ({
    title: 'Match the asana to what it corrects',
    steps: [
      { ...step('Look at the pose', 'See which way the back bends.'), visual },
      step('Find the body region', 'Decide which part of the spine it stretches.'),
    ],
  });
  const kept = (visual: unknown) =>
    stepsWithoutOptionQuotes(withVisual(visual) as never, POSES)?.steps[0]?.visual;

  it('keeps the question’s own picture, with no pictures of its own', () => {
    expect(kept({ kind: 'question', pictures: [{ brief: 'x', caption: 'y' }] })).toEqual({
      kind: 'question',
      pictures: [],
    });
  });

  it('keeps a pair to compare, briefs and captions on one line each', () => {
    const pair = {
      kind: 'compare',
      pictures: [
        { brief: 'A girl standing upright,\n side view', caption: 'Back held straight' },
        { brief: 'The same girl, shoulders hunched forward', caption: 'Shoulders rounded' },
      ],
    };
    expect(kept(pair)).toEqual({
      kind: 'compare',
      pictures: [
        { brief: 'A girl standing upright, side view', caption: 'Back held straight' },
        { brief: 'The same girl, shoulders hunched forward', caption: 'Shoulders rounded' },
      ],
    });
  });

  it('drops a visual without the pictures its kind needs', () => {
    expect(
      kept({ kind: 'compare', pictures: [{ brief: 'one', caption: 'only' }] }),
    ).toBeUndefined();
    expect(
      kept({ kind: 'picture', pictures: [{ brief: '', caption: 'no brief' }] }),
    ).toBeUndefined();
    expect(kept({ kind: 'none', pictures: [] })).toBeUndefined();
    expect(kept({ kind: 'video', pictures: [] })).toBeUndefined();
  });

  it('drops a visual that would draw or name a choice, keeping the step', () => {
    const scaffold = stepsWithoutOptionQuotes(
      withVisual({
        kind: 'picture',
        pictures: [{ brief: 'A spine with kyphosis', caption: 'Rounded upper back' }],
      }) as never,
      POSES,
    );
    expect(scaffold?.steps[0]).toEqual(step('Look at the pose', 'See which way the back bends.'));
  });

  it('draws for at most two steps', () => {
    const picture = { kind: 'picture', pictures: [{ brief: 'A tree', caption: 'A tree' }] };
    const scaffold = stepsWithoutOptionQuotes(
      {
        title: 'Three pictures asked for',
        steps: [1, 2, 3].map((n) => ({ ...step(`Step ${n}`, 'Look.'), visual: picture })),
      } as never,
      POSES,
    );
    expect(scaffold?.steps.filter((s) => 'visual' in s)).toHaveLength(2);
  });
});
