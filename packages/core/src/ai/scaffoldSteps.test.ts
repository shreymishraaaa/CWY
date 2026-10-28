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
