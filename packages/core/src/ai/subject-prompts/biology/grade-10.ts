import type { SubjectPrompt } from '../types';

/** Biology, Class 10. Board-neutral: the base prompt names the board. */
export const biologyGrade10: SubjectPrompt = {
  subject: 'biology',
  grade: '10',
  guidance: [
    '- Keep the concept and the skill (name, explain, compare, give a reason); change the organism, organ, structure or process.',
    '- Topics at this level: the cell cycle, genetics, absorption, transpiration and photosynthesis, the human body systems, population and pollution.',
    '- Genetics crosses use different traits but the same logic, and the ratios are worked out correctly.',
    '- If the source asks to label a diagram, describe the structure in words instead.',
    '- Use the terminology of the textbook for this class; no facts from a later class.',
    '- For multiple choice, build each wrong choice from a real misconception: confusing two structures, two processes or two hormones.',
  ].join('\n'),
};
