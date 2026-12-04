const SUPERSCRIPT: Readonly<Record<string, string>> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '−': '⁻',
  n: 'ⁿ',
};
const SUBSCRIPT: Readonly<Record<string, string>> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
};

const SYMBOLS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\\(sin|cos|tan|cot|sec|cosec|csc|log|ln)\b/g, '$1'],
  [/\\times\b/g, '×'],
  [/\\div\b/g, '÷'],
  [/\\cdot\b/g, '·'],
  [/\\pm\b/g, '±'],
  [/\\mp\b/g, '∓'],
  [/\\(?:leq|le)\b/g, '≤'],
  [/\\(?:geq|ge)\b/g, '≥'],
  [/\\(?:neq|ne)\b/g, '≠'],
  [/\\approx\b/g, '≈'],
  [/\\infty\b/g, '∞'],
  [/\\pi\b/g, 'π'],
  [/\\theta\b/g, 'θ'],
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\gamma\b/g, 'γ'],
  [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'],
  [/\\Delta\b/g, 'Δ'],
  [/\\angle\b/g, '∠'],
  [/\\triangle\b/g, '△'],
  [/\\(?:rightarrow|to)\b/g, '→'],
  [/\\degree\b/g, '°'],
  [/\\%/g, '%'],
  [/\\(?:left|right)\b/g, ''],
  [/\\[,;:! ]/g, ' '],
];

const wrap = (part: string): string => (/^[\w.²³√π]+$/.test(part) ? part : `(${part})`);

export function plainMath(tex: string): string | null {
  let s = tex;
  s = s.replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^{}]*)\}/g, '$1');
  s = s.replace(/\^\{?\\circ\}?/g, '°');
  for (let guard = 0; guard < 8; guard += 1) {
    const before = s;
    s = s.replace(
      /\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g,
      (_, a: string, b: string) => `${wrap(a)}/${wrap(b)}`,
    );
    s = s.replace(/\\sqrt\{([^{}]*)\}/g, (_, a: string) => `√${wrap(a)}`);
    if (s === before) break;
  }
  for (const [pattern, glyph] of SYMBOLS) s = s.replace(pattern, glyph);
  const toScript = (chars: string, table: Readonly<Record<string, string>>): string | null => {
    const out = [...chars].map((c) => table[c]);
    return out.every(Boolean) ? out.join('') : null;
  };
  let unscriptable = false;
  s = s.replace(/\^\{([^{}]+)\}|\^(\S)/g, (whole, a?: string, b?: string) => {
    const done = toScript(a ?? b ?? '', SUPERSCRIPT);
    if (done === null) unscriptable = true;
    return done ?? whole;
  });
  s = s.replace(/_\{([^{}]+)\}|_(\S)/g, (whole, a?: string, b?: string) => {
    const done = toScript(a ?? b ?? '', SUBSCRIPT);
    if (done === null) unscriptable = true;
    return done ?? whole;
  });
  if (unscriptable) return null;
  s = s.replace(/[{}]/g, '');
  if (/[\\^_]/.test(s)) return null;
  return s.replace(/\s+/g, ' ').trim();
}

const BARE_NUMBER = /^\s*[-−+]?\d+(?:[.,]\d+)?\s*%?\s*$/;

export const usesLatex = (text: string): boolean => /\$[^$]+\$/.test(text);

export function toSourceNotation(text: string, sourceUsesLatex: boolean): string {
  return text.replace(/\$([^$]+)\$/g, (whole, inner: string) => {
    if (BARE_NUMBER.test(inner)) return inner.trim();
    if (sourceUsesLatex) return whole;
    return plainMath(inner) ?? whole;
  });
}
