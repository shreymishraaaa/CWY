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
  TUTOR: 'Ask the tutor about this sub-topic',
};
