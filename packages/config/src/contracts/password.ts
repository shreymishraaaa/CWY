import { PASSWORD_MIN_LENGTH } from '../constants';

const SPECIAL_CHARACTER = /[^\p{L}\p{N}\s]/u;

export interface PasswordRule {
  id: 'length' | 'special';
  label: string;
  problem: string;
  test: (password: string) => boolean;
}

const length = (password: string): number => [...password].length;

export const PASSWORD_RULES: readonly PasswordRule[] = [
  {
    id: 'length',
    label: `At least ${PASSWORD_MIN_LENGTH} characters`,
    problem: `Use at least ${PASSWORD_MIN_LENGTH} characters.`,
    test: (password) => length(password) >= PASSWORD_MIN_LENGTH,
  },
  {
    id: 'special',
    label: 'A special character, such as ! @ # $ or %',
    problem: 'Include a special character, such as ! @ # $ or %.',
    test: (password) => SPECIAL_CHARACTER.test(password),
  },
];

export function passwordProblem(password: string): string | null {
  return PASSWORD_RULES.find((rule) => !rule.test(password))?.problem ?? null;
}

export type PasswordStrengthLevel = 0 | 1 | 2 | 3 | 4;

export const PASSWORD_STRENGTH_LABELS: Record<PasswordStrengthLevel, string> = {
  0: 'Too weak',
  1: 'Weak',
  2: 'Fair',
  3: 'Good',
  4: 'Strong',
};

export interface PasswordStrength {
  level: PasswordStrengthLevel;
  label: string;
  meetsRules: boolean;
  bits: number;
}

const COMMON_WORDS = [
  'password',
  'passw0rd',
  'qwerty',
  'asdf',
  'welcome',
  'letmein',
  'admin',
  'school',
  'student',
  'teacher',
  'india',
  'cricket',
  'iloveyou',
  'abc123',
  '123456',
  'cwy',
];

function sequenceRuns(password: string): number {
  const codes = [...password.toLowerCase()].map((char) => char.codePointAt(0)!);
  let runs = 0;
  let step = 0;
  let span = 1;
  for (let i = 1; i < codes.length; i += 1) {
    const diff = codes[i]! - codes[i - 1]!;
    if ((diff === 1 || diff === -1) && diff === step) span += 1;
    else {
      if (span >= 3) runs += 1;
      span = diff === 1 || diff === -1 ? 2 : 1;
    }
    step = diff;
  }
  return span >= 3 ? runs + 1 : runs;
}

export function passwordStrength(
  password: string,
  avoid: readonly string[] = [],
): PasswordStrength {
  const meetsRules = passwordProblem(password) === null;
  if (!password) return { level: 0, label: PASSWORD_STRENGTH_LABELS[0], meetsRules, bits: 0 };

  const chars = [...password];
  let alphabet = 0;
  if (/\p{Ll}/u.test(password)) alphabet += 26;
  if (/\p{Lu}/u.test(password)) alphabet += 26;
  if (/\p{N}/u.test(password)) alphabet += 10;
  if (SPECIAL_CHARACTER.test(password)) alphabet += 33;
  if (/\s/.test(password)) alphabet += 1;
  if (/[^\x20-\x7E]/.test(password)) alphabet += 50;
  let bits = chars.length * Math.log2(Math.max(alphabet, 2));

  const lower = password.toLowerCase();
  const repeats = lower.match(/(.)\1{2,}/gu)?.length ?? 0;
  bits -= repeats * 10;
  bits -= sequenceRuns(password) * 8;
  if (COMMON_WORDS.some((word) => lower.includes(word))) bits -= 20;
  const personal = avoid
    .map((value) => value.trim().toLowerCase())
    .filter((value) => [...value].length >= 3);
  if (personal.some((value) => lower.includes(value))) bits -= 25;

  let level: PasswordStrengthLevel =
    bits < 30 ? 0 : bits < 45 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  if (!meetsRules && level > 1) level = 1;
  return {
    level,
    label: PASSWORD_STRENGTH_LABELS[level],
    meetsRules,
    bits: Math.max(0, Math.round(bits)),
  };
}
