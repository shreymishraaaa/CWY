import type { SubjectPrompt } from '../types';

/** Physics, Class 12. Board-neutral: the base prompt names the board. */
export const physicsGrade12: SubjectPrompt = {
  subject: 'physics',
  grade: '12',
  guidance: [
    "- Keep the law and the method (Gauss's law, Kirchhoff's rules, Lenz's law, the lens maker's formula, the photoelectric equation); change the values or the configuration.",
    '- State directions and sign conventions explicitly whenever the answer depends on them.',
    '- Use standard constants as the source gives them (e, h, c, ε₀, μ₀) and SI units; give the answer to sensible significant figures.',
    '- AC and EMI questions keep the same circuit elements; choose values that give a clean reactance, impedance or phase.',
    '- Semiconductor and modern physics questions stay at textbook level for this class.',
    '- Solve the new question twice, checking units and orders of magnitude.',
    '- For multiple choice, build each wrong choice from a real slip: a missing square, a reciprocal, the wrong sign convention, rms for peak.',
  ].join('\n'),
};
