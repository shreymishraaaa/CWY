import type { SubjectPrompt } from '../types';

/** Science, Class 12 — physics, chemistry and biology at senior secondary level. Board-neutral: the base prompt names the board. */
export const scienceGrade12: SubjectPrompt = {
  subject: 'science',
  grade: '12',
  guidance: [
    "- Identify which science the source question belongs to and write in that science's conventions.",
    '- Keep the concept and the skill asked for; change the example, the values or the configuration.',
    '- Calculations use SI units, standard constants as the source gives them, and values that give a clean answer; solve each one twice.',
    '- Chemical equations are balanced and use correct formulae and IUPAC names.',
    '- Never test content beyond the Class 12 syllabus.',
    '- For multiple choice, build each wrong choice from a real misconception or calculation slip on this concept.',
  ].join('\n'),
};
