import type { SubjectPrompt } from '../types';

export const computerScienceGrade10: SubjectPrompt = {
  subject: 'computer-science',
  grade: '10',
  guidance: [
    '- Use the same programming language as the source question; never switch languages.',
    '- Keep the construct being tested (a loop, an array, a string method, a class and object, a switch); change the values, the variable names or the task.',
    '- An output question gets a new short snippet: trace it line by line and give its exact output, including spaces and line breaks.',
    '- Avoid behaviour the source does not test: integer division, overflow, precedence surprises.',
    '- Theory questions keep the same concept (encapsulation, a data type, a library method) with a new example.',
    '- For multiple choice, build each wrong choice from a real slip: an off-by-one loop bound, the wrong method result, a precedence error.',
  ].join('\n'),
};
