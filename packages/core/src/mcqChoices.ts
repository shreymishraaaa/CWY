const LETTERS = 'abcdef';
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi'];

const MAX_CHOICES = 6;

const LOOSE_SEARCH_CHARS = 4_000;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function labelPattern(k: number): string {
  const letter = LETTERS[k]!;
  const names = [letter, letter.toUpperCase(), ROMAN[k]!, ROMAN[k]!.toUpperCase(), String(k + 1)];
  const name = `(?:${names.join('|')})`;
  return `(?:\\(\\s*${name}\\s*\\)|\\[\\s*${name}\\s*\\]|${name}\\s*\\)|${name}[.:](?=\\s))`;
}

function looseText(option: string): string {
  return option
    .trim()
    .split(/\s+/)
    .map((word) => escapeRegExp(word).replace(/[-–—−]/g, '[-–—−]'))
    .join('\\s*');
}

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

const BEFORE_CHOICES = '(?:^|(?<=[\\s:?.;,]))';
const BETWEEN_CHOICES = '[\\s,;]*';
const AFTER_CHOICES = '[\\s.;]*$';

export function questionWithoutChoices(question: string, options: readonly string[]): string {
  const choices = options.map((option) => option.trim());
  if (choices.length < 2 || choices.length > MAX_CHOICES || choices.some((c) => !c)) {
    return question;
  }

  const exact = new RegExp(
    BEFORE_CHOICES +
      choices.map((c, k) => `${labelPattern(k)}\\s*${looseText(c)}`).join(BETWEEN_CHOICES) +
      AFTER_CHOICES,
    'u',
  ).exec(question);
  let start = exact?.index ?? -1;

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

export function choicesApart<T extends { question: string; options?: string[] | null }>(row: T): T {
  if (!Array.isArray(row.options) || typeof row.question !== 'string') return row;
  const question = questionWithoutChoices(row.question, row.options);
  return question === row.question ? row : { ...row, question };
}
