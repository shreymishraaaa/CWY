import type { SubjectPrompt } from '../types';

/** Mathematics, Class 10. Board-neutral: the base prompt names the board. */
export const mathematicsGrade10: SubjectPrompt = {
  subject: 'mathematics',
  grade: '10',
  guidance: [
    '- Keep the method and the number of steps; change the numbers, the context, or which quantity is asked for (find the side instead of the angle, the term instead of the sum).',
    '- Stay inside the same formula family: a discriminant question stays a discriminant question, an AP nth-term question stays one, a similar-triangles ratio stays a ratio.',
    '- Choose values that come out clean at this level: integers or simple fractions, standard angles (0°, 30°, 45°, 60°, 90°), perfect squares under a root unless the source has a surd.',
    '- Keep π as the source uses it (22/7 or 3.14), and keep units (cm, m², ₹) consistent through the question.',
    '- Write expressions the way the source does: plain text such as x², √2 and 3/4 when the source is plain text, and $…$ LaTeX only when the source itself uses it — never $ signs around a number.',
    '- If the source points at a figure, write the new question complete in words: state every length, angle and point it needs.',
    '- Word problems use Indian contexts and realistic quantities: rupees, kilometres, a class of students.',
    '- Probability answers are fractions in lowest terms over the same kind of sample space (dice, cards, coins) as the source.',
    '- Solve the new question fully, then check it a second way (substitute back, check the sign) before writing the answer.',
    '- For multiple choice, build each wrong choice from a real slip on this method: a sign error, the wrong formula, forgetting to square or halve, n instead of n − 1 in an AP.',
  ].join('\n'),
};
