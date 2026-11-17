import type { SubjectPrompt } from '../types';

/** Mathematics, Class 12. Board-neutral: the base prompt names the board. */
export const mathematicsGrade12: SubjectPrompt = {
  subject: 'mathematics',
  grade: '12',
  guidance: [
    '- Keep the technique the source requires: the same substitution, integration by parts, partial fractions, the same order and type of differential equation, the same matrix method.',
    '- Choose functions whose derivatives and integrals come out clean; respect domains and principal values (inverse trigonometric functions, logarithms of positive arguments).',
    '- Matrices and determinants keep the same order; make the matrix invertible whenever the method needs an inverse.',
    '- Linear programming keeps the same number of constraints and a bounded feasible region with integer corner points.',
    '- Vectors and 3D geometry keep the same configuration (two lines, a line and a plane); pick direction ratios that give a clean angle or distance.',
    '- Probability (conditional, Bayes, distributions) uses probabilities that sum to 1 and a final answer in lowest terms.',
    '- Write expressions the way the source does: plain text such as x², √2 and 3/4 when the source is plain text, and $…$ LaTeX only when the source itself uses it — never $ signs around a number.',
    '- Check the answer independently: differentiate your integral, substitute your solution into the equation, multiply the matrix by its inverse.',
    '- For multiple choice, build each wrong choice from a real slip: a dropped constant or sign, the wrong limit, a transposed matrix, a missing chain-rule factor.',
  ].join('\n'),
};
