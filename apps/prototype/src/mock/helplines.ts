/**
 * The four helplines the client named, as one shape.
 *
 * TEAM is their acronym and their reading order — **T**ips, **E**xplanations,
 * the **A**nswer with the standard it is marked against, common **M**istakes —
 * followed by Watch, Practice and the AI tutor. None of this is new content:
 * every field below already existed on the question bank, and the gap the call
 * turned up was that the sheet spent six columns showing COUNTS of it and no
 * way to open any of it.
 *
 * This bundle is **teacher-only**. `answer` and `markingScheme` are the answer
 * key; the product strips both from anything a student can fetch
 * (`stripQuestionForExam`), and the one reason it is safe here is that the
 * class report is read after the paper is closed.
 */
export interface HelplineBundle {
  questionId: string;
  subtopicId: string;
  subtopicName: string;
  topicName: string;
  maxMarks: number;

  /** T — the light hint, then the strong one, in ladder order. */
  tips: string[];

  /** E — theory plus the worked examples, and the way back to the basics. */
  theoryRef: string;
  workedExamples: { step: string; explanation: string }[];
  /** ★ The client's addition: Orange and Pink get scaffolding, not just theory. */
  scaffoldHref: string;

  /**
   * Children in this class who reached the question. Absent when the bundle is
   * read outside a class, and then no count below means "in this class".
   */
  reached?: number;

  /** A — the answer, and where its marks are — and where this class lost them. */
  correctAnswer: string;
  markingScheme: { step: string; marks: number; lostBy?: number }[];

  /** M — what the class actually got wrong, most common first. */
  commonErrors: { description: string; frequency: number }[];

  videos: { title: string; url: string }[];
  practice: { title: string; kind: string; href: string; estMinutes: number }[];
}

/** The four panels, in the order the client reads them. */
export const HELPLINE_ORDER = ['TEAM', 'WATCH', 'PRACTICE', 'TUTOR'] as const;
export type HelplineKind = (typeof HELPLINE_ORDER)[number];

export const HELPLINE_LABEL: Record<HelplineKind, string> = {
  TEAM: 'TEAM',
  WATCH: 'Watch',
  PRACTICE: 'Practice',
  TUTOR: 'AI Tutor',
};

/** What each one is, for the column header's tooltip and the panel's subtitle. */
export const HELPLINE_BLURB: Record<HelplineKind, string> = {
  TEAM: 'Tips · Explanations · the Answer and its standard · common Mistakes',
  WATCH: 'Short videos on this sub-topic',
  PRACTICE: 'Worksheets, past questions and practice sets — assignable as homework',
  TUTOR: 'Ask the tutor about this question',
};
