import type { SubjectPrompt } from '../types';

/** Computer Science, Class 12. Board-neutral: the base prompt names the board. */
export const computerScienceGrade12: SubjectPrompt = {
  subject: 'computer-science',
  grade: '12',
  guidance: [
    '- Use the same programming language as the source question; never switch languages.',
    '- Keep the construct or concept (recursion, file handling, a stack or queue, exceptions, a SQL clause, a networking term); change the values, names or task.',
    '- An output question gets a new snippet: trace it fully and give its exact output.',
    '- SQL questions state their small table in the question and keep the same clause (GROUP BY, JOIN, ORDER BY) being tested; work out the exact result set.',
    '- Boolean algebra and number systems use new values and are checked twice.',
    '- For multiple choice, build each wrong choice from a real slip: an off-by-one, the wrong clause, a mis-traced recursion.',
  ].join('\n'),
};
