import type { SubjectPrompt } from '../types';

/** Chemistry, Class 10. Board-neutral: the base prompt names the board. */
export const chemistryGrade10: SubjectPrompt = {
  subject: 'chemistry',
  grade: '10',
  guidance: [
    '- Keep the concept and the skill; change the element, compound or reaction: another salt in a test, another metal in the series, another hydrocarbon in a homologous series.',
    '- Topics at this level: periodic properties, bonding, acids, bases and salts, analytical chemistry, the mole concept and stoichiometry, electrolysis, metallurgy, the study of named compounds, organic chemistry.',
    '- Equations are balanced, with correct formulae and conditions (catalyst, temperature) when the source gives them.',
    '- Mole and gas-volume calculations use the atomic masses the source gives, or standard ones, and come out clean; solve each twice.',
    '- Use IUPAC names alongside common names as the source does.',
    '- For multiple choice, build each wrong choice from a real misconception: the wrong product, a wrong valency, an unbalanced equation, the anode for the cathode.',
  ].join('\n'),
};
