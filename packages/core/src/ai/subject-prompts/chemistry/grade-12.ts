import type { SubjectPrompt } from '../types';

/** Chemistry, Class 12. Board-neutral: the base prompt names the board. */
export const chemistryGrade12: SubjectPrompt = {
  subject: 'chemistry',
  grade: '12',
  guidance: [
    '- Keep the reaction type or the principle (an aldol, a Cannizzaro, a Nernst calculation, a rate law); change the compound, substituent or values.',
    '- Organic structures and products are correct for the new compound; name them by IUPAC rules.',
    '- Physical chemistry uses the constants and units the source uses (mol L⁻¹, S cm² mol⁻¹, R, F) and values that give a clean answer; solve each twice.',
    '- Coordination compounds keep the same kind of question (naming, isomerism, hybridisation) with another complex.',
    '- d- and f-block and biomolecule questions stay at textbook level for this class.',
    '- For multiple choice, build each wrong choice from a real misconception: an isomer, the wrong oxidation state, the wrong order of reactivity, a sign slip in E°.',
  ].join('\n'),
};
