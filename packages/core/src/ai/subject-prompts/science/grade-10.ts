import type { SubjectPrompt } from '../types';

/** Science, Class 10 (physics, chemistry and biology together). Board-neutral: the base prompt names the board. */
export const scienceGrade10: SubjectPrompt = {
  subject: 'science',
  grade: '10',
  guidance: [
    '- Keep the concept and the skill (identify, explain, balance, calculate, compare); change the example — another metal, compound, organism, organ, lens or circuit.',
    '- Chemical equations are balanced, use correct formulae, and show states of matter when the source does.',
    '- Light: use the New Cartesian sign convention; choose focal lengths and distances that give a clean image position and magnification.',
    '- Electricity: choose resistances and voltages that give clean currents; keep series or parallel as in the source.',
    '- Biology stays at textbook level for this class: life processes, control and coordination, reproduction, heredity, environment.',
    '- Keep the question format: an assertion–reason or case-based question stays one.',
    '- Use SI units throughout.',
    '- For multiple choice, build each wrong choice from a real misconception: oxidation for reduction, a virtual image for a real one, series for parallel, artery for vein.',
  ].join('\n'),
};
