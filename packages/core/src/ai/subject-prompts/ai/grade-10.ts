import type { SubjectPrompt } from '../types';

/** Artificial Intelligence, Class 10. Board-neutral: the base prompt names the board. */
export const aiGrade10: SubjectPrompt = {
  subject: 'ai',
  grade: '10',
  guidance: [
    '- Keep the concept and the stage of the AI project cycle being tested; change the real-world scenario (another school, hospital, farm or city problem).',
    '- Topics at this level: the AI project cycle, data, computer vision and natural language processing domains, evaluation, AI ethics.',
    '- Evaluation questions use a confusion matrix with clean counts; compute accuracy, precision, recall or F1 exactly.',
    "- Use the textbook's definitions; no product or vendor names.",
    '- For multiple choice, build each wrong choice from a real misconception: confusing two stages of the project cycle, precision for recall, one domain for another.',
  ].join('\n'),
};
