import type { SubjectPrompt } from '../types';

/** Biology, Class 12. Board-neutral: the base prompt names the board. */
export const biologyGrade12: SubjectPrompt = {
  subject: 'biology',
  grade: '12',
  guidance: [
    '- Keep the concept and the skill; change the organism, the technique or the example.',
    '- Topics at this level: reproduction, inheritance and its molecular basis, evolution, human health and disease, biotechnology, ecology.',
    '- Genetics problems use new traits or genotypes with the same cross logic, and every ratio and probability is worked out correctly.',
    '- Biotechnology keeps the same tool (restriction enzyme, vector, PCR step) in a new context.',
    '- Describe structures in words when the source relies on a diagram.',
    '- For multiple choice, build each wrong choice from a real misconception: a swapped enzyme, the wrong stage, the wrong ratio.',
  ].join('\n'),
};
