export interface HelplineBundle {
  questionId: string;
  subtopicId: string;
  subtopicName: string;
  topicName: string;
  maxMarks: number;

  tips: string[];

  theoryRef: string;
  workedExamples: { step: string; explanation: string }[];
  scaffoldHref: string;

  reached?: number;

  correctAnswer: string;
  markingScheme: { step: string; marks: number; lostBy?: number }[];

  commonErrors: { description: string; frequency: number }[];

  videos: { title: string; url: string }[];
  practice: { title: string; kind: string; href: string; estMinutes: number }[];
}

export const HELPLINE_ORDER = ['TEAM', 'WATCH', 'PRACTICE', 'TUTOR'] as const;
export type HelplineKind = (typeof HELPLINE_ORDER)[number];

export const HELPLINE_LABEL: Record<HelplineKind, string> = {
  TEAM: 'TEAM',
  WATCH: 'Watch',
  PRACTICE: 'Practice',
  TUTOR: 'AI Tutor',
};

export const HELPLINE_BLURB: Record<HelplineKind, string> = {
  TEAM: 'Tips · Explanations · the Answer and its standard · common Mistakes',
  WATCH: 'Short videos on this sub-topic',
  PRACTICE: 'Worksheets, past questions and practice sets — assignable as homework',
  TUTOR: 'Ask the tutor about this question',
};
