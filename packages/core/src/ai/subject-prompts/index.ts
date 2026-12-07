import { gradeLabel, type Grade } from '@cwy/config';
import type { SubjectPrompt } from './types';
import { GENERIC_GUIDANCE } from './generic';
import { aiGrade10 } from './ai/grade-10';
import { aiGrade12 } from './ai/grade-12';
import { biologyGrade10 } from './biology/grade-10';
import { biologyGrade12 } from './biology/grade-12';
import { chemistryGrade10 } from './chemistry/grade-10';
import { chemistryGrade12 } from './chemistry/grade-12';
import { computerScienceGrade10 } from './computer-science/grade-10';
import { computerScienceGrade12 } from './computer-science/grade-12';
import { mathematicsGrade10 } from './mathematics/grade-10';
import { mathematicsGrade12 } from './mathematics/grade-12';
import { physicsGrade10 } from './physics/grade-10';
import { physicsGrade12 } from './physics/grade-12';
import { scienceGrade10 } from './science/grade-10';
import { scienceGrade12 } from './science/grade-12';

export type { SubjectPrompt } from './types';
export { GENERIC_GUIDANCE } from './generic';

export const SUBJECT_PROMPTS: readonly SubjectPrompt[] = [
  mathematicsGrade10,
  mathematicsGrade12,
  scienceGrade10,
  scienceGrade12,
  physicsGrade10,
  physicsGrade12,
  chemistryGrade10,
  chemistryGrade12,
  biologyGrade10,
  biologyGrade12,
  computerScienceGrade10,
  computerScienceGrade12,
  aiGrade10,
  aiGrade12,
];

const byKey = new Map(SUBJECT_PROMPTS.map((p) => [`${p.subject}/${p.grade}`, p]));

export function subjectGuidanceFor(subjectSlug: string | null | undefined, grade: Grade): string {
  const prompt = subjectSlug ? byKey.get(`${subjectSlug}/${gradeLabel(grade)}`) : undefined;
  return prompt?.guidance ?? GENERIC_GUIDANCE;
}
