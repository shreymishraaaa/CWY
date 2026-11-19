/**
 * A multiple-choice question's text, without its choices printed after it.
 *
 * The paper reader is asked for the choices in `options` and the question in
 * `question`, and it often writes the choices into both: "…is:\n(A) 13 (B) 26
 * (C) 39 (D) 65" as the question, and ["13", "26", "39", "65"] as the options.
 * The editor then shows the choices twice, and so does every student's paper,
 * since publishing copies the question as it stands.
 *
 * So the choices printed at the END of a question are taken off it — but only
 * when they are the question's own options, labelled in order. That condition
 * is what keeps this safe: "I: 3x – 3y = 18 / II: …" in a question whose
 * options are "I only", "II only" is part of the question and stays, and so
 * does "Assertion (A): …", because what follows "(A)" there is not the first
 * option. The options themselves are never changed: "(i) only" is a choice,
 * not a label.
 *
 * Applied where a row is born (`normalizePaperItem`) and where a draft is read
 * for the editor and for publish (`editorItems` in the API), so a draft saved
 * before this rule is cleaned the same way.
 */

const LETTERS = 'abcdef';
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi'];

/** The most choices an option list can have; `normalizePaperItem` accepts 2–6. */
const MAX_CHOICES = 6;

/** Beyond this, a question is not searched loosely (the exact pass still runs). */
const LOOSE_SEARCH_CHARS = 4_000;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The label of choice `k` (0-based) in any of the ways a paper prints it. */
function labelPattern(k: number): string {
  const letter = LETTERS[k]!;
  const names = [letter, letter.toUpperCase(), ROMAN[k]!, ROMAN[k]!.toUpperCase(), String(k + 1)];
  const name = `(?:${names.join('|')})`;
  // (A)  [A]  A)  and "A." or "A:" before a space — a bare "A" is a word, and
  // "1.5" is a number, not choice 1.
  return `(?:\\(\\s*${name}\\s*\\)|\\[\\s*${name}\\s*\\]|${name}\\s*\\)|${name}[.:](?=\\s))`;
}

/**
 * A choice's text as it may be printed in the question: the same words, with
 * any spacing (or none: "60°,15°" against "60°, 15°") and any kind of dash.
 */
function looseText(option: string): string {
  return option
    .trim()
    .split(/\s+/)
    .map((word) => escapeRegExp(word).replace(/[-–—−]/g, '[-–—−]'))
    .join('\\s*');
}

/** Letters and digits only, case-folded: "q / p" and "q/p" are one choice. */
function comparable(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function sameChoice(printed: string, option: string): boolean {
  const a = comparable(printed);
  return a.length > 0 ? a === comparable(option) : printed.trim() === option.trim();
}

// Where a run of choices may begin: the start, or after a space or the
// punctuation that ends a question stem.
const BEFORE_CHOICES = '(?:^|(?<=[\\s:?.;,]))';
const BETWEEN_CHOICES = '[\\s,;]*';
const AFTER_CHOICES = '[\\s.;]*$';

/**
 * The question without its choices printed after it, or the question as it
 * was when they are not there (or when nothing but them would be left).
 */
export function questionWithoutChoices(question: string, options: readonly string[]): string {
  const choices = options.map((option) => option.trim());
  if (choices.length < 2 || choices.length > MAX_CHOICES || choices.some((c) => !c)) {
    return question;
  }

  // First the exact run: each label followed by its own option's words.
  const exact = new RegExp(
    BEFORE_CHOICES +
      choices.map((c, k) => `${labelPattern(k)}\\s*${looseText(c)}`).join(BETWEEN_CHOICES) +
      AFTER_CHOICES,
    'u',
  ).exec(question);
  let start = exact?.index ?? -1;

  // Then the same run printed a little differently — "q / p" for "q/p", a
  // different minus sign — each label's text compared by letters and digits.
  if (start < 0 && question.length <= LOOSE_SEARCH_CHARS) {
    const loose = new RegExp(
      BEFORE_CHOICES +
        choices.map((_, k) => `${labelPattern(k)}([\\s\\S]+?)`).join(BETWEEN_CHOICES) +
        AFTER_CHOICES,
      'gu',
    );
    for (let match = loose.exec(question); match; match = loose.exec(question)) {
      const printed = match;
      if (choices.every((c, k) => sameChoice(printed[k + 1] ?? '', c))) {
        start = printed.index;
        break;
      }
      loose.lastIndex = printed.index + 1;
    }
  }

  if (start < 0) return question;
  const stem = question.slice(0, start).trimEnd();
  return stem ? stem : question;
}

/**
 * A row with its question cleared of its own choices. A row without at least
 * two options is not multiple-choice and is returned as it was; so is one
 * whose question does not end with them.
 */
export function choicesApart<T extends { question: string; options?: string[] | null }>(row: T): T {
  if (!Array.isArray(row.options) || typeof row.question !== 'string') return row;
  const question = questionWithoutChoices(row.question, row.options);
  return question === row.question ? row : { ...row, question };
}
