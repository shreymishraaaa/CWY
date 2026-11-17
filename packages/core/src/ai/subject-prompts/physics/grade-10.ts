import type { SubjectPrompt } from '../types';

/** Physics, Class 10. Board-neutral: the base prompt names the board. */
export const physicsGrade10: SubjectPrompt = {
  subject: 'physics',
  grade: '10',
  guidance: [
    '- Keep the law or principle and the number of steps; change the values, the object or the arrangement.',
    '- Topics at this level: force and moments, work, power and energy, machines, refraction and lenses, the spectrum, sound, current electricity, household circuits, electromagnetism, calorimetry, radioactivity.',
    '- Use SI units, and the value of g the source uses (9.8 or 10 m s⁻²).',
    '- Choose values that give a clean answer; for lenses use the sign convention the source uses.',
    '- Machines keep the same kind (lever class, pulley system) with new efforts, loads or distances.',
    '- Solve the new question twice, checking units at the end.',
    '- For multiple choice, build each wrong choice from a real slip: a unit error, a factor of 2, a wrong sign, the wrong formula.',
  ].join('\n'),
};
