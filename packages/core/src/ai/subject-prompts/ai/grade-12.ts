import type { SubjectPrompt } from '../types';

/** Artificial Intelligence, Class 12. Board-neutral: the base prompt names the board. */
export const aiGrade12: SubjectPrompt = {
  subject: 'ai',
  grade: '12',
  guidance: [
    '- Keep the concept being tested; change the scenario, the data or the model example.',
    '- Topics at this level: the model lifecycle, capstone project stages, data storytelling, evaluation metrics, neural network basics, ethics.',
    '- Metric calculations use clean counts and are worked out exactly.',
    "- Use the textbook's definitions; no product or vendor names.",
    '- For multiple choice, build each wrong choice from a real misconception about the concept.',
  ].join('\n'),
};
