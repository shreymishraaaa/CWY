import { describe, expect, it } from 'vitest';
import { plainMath, toSourceNotation, usesLatex } from './plainMath';

describe('toSourceNotation — a plain-text source', () => {
  it('takes the $ signs off numbers in a question and its options', () => {
    // The draft that prompted this: a plain-text paper, numbers in $ signs.
    expect(toSourceNotation('Knockout tournament with $40$ teams. Byes:', false)).toBe(
      'Knockout tournament with 40 teams. Byes:',
    );
    expect(
      ['$8$', '$24$', '$−3$', '$2.5$', '$12%$'].map((o) => toSourceNotation(o, false)),
    ).toEqual(['8', '24', '−3', '2.5', '12%']);
    expect(toSourceNotation('$-3$ and $-5$', false)).toBe('-3 and -5');
  });

  it('writes school maths as plain text', () => {
    expect(toSourceNotation('The roots of $x^2 - 7x + 12 = 0$ are:', false)).toBe(
      'The roots of x² - 7x + 12 = 0 are:',
    );
    expect(toSourceNotation('$\\frac{3}{4}$ of $\\sqrt{2}$', false)).toBe('3/4 of √2');
    expect(toSourceNotation('$2 \\times 3 \\div 6$', false)).toBe('2 × 3 ÷ 6');
    expect(toSourceNotation('$\\sin 30^\\circ$', false)).toBe('sin 30°');
    expect(toSourceNotation('$\\pi r^2$', false)).toBe('π r²');
    expect(toSourceNotation('$10^{12}$ and $a_1$', false)).toBe('10¹² and a₁');
    expect(toSourceNotation('$\\frac{a+b}{2}$', false)).toBe('(a+b)/2');
  });

  it('keeps LaTeX the exam can render where plain text cannot say it', () => {
    expect(toSourceNotation('$\\int_0^1 x\\,dx$', false)).toBe('$\\int_0^1 x\\,dx$');
    expect(toSourceNotation('$e^{x}$', false)).toBe('$e^{x}$');
  });

  it('leaves text without maths alone', () => {
    expect(toSourceNotation('Name the gas given off.', false)).toBe('Name the gas given off.');
  });
});

describe('toSourceNotation — a source that uses LaTeX', () => {
  it('keeps its maths, but never a number wrapped on its own', () => {
    expect(toSourceNotation('Solve $x^2 - 9 = 0$.', true)).toBe('Solve $x^2 - 9 = 0$.');
    expect(toSourceNotation('$8$', true)).toBe('8');
  });
});

describe('plainMath and usesLatex', () => {
  it('returns null for what plain text cannot say', () => {
    expect(plainMath('\\begin{bmatrix}1\\end{bmatrix}')).toBeNull();
  });

  it('spots $…$ maths, and not a lone dollar sign', () => {
    expect(usesLatex('roots of $x^2$')).toBe(true);
    expect(usesLatex('roots of x² − 5x + 6 = 0')).toBe(false);
    expect(usesLatex('costs $5')).toBe(false);
  });
});
