import type { BandLevel, BinColor } from '@/types';

export const BIN_FILL: Record<BinColor, string> = {
  GREEN: 'var(--bin-green)',
  PURPLE: 'var(--bin-purple)',
  BLUE: 'var(--bin-blue)',
  ORANGE: 'var(--bin-orange)',
  PINK: 'var(--bin-pink)',
};

export const BIN_LABEL: Record<BinColor, string> = {
  GREEN: 'Green',
  PURPLE: 'Purple',
  BLUE: 'Blue',
  ORANGE: 'Orange',
  PINK: 'Pink',
};

export const BIN_BLURB: Record<BinColor, string> = {
  GREEN: 'Mastered — quick and correct!',
  PURPLE: 'Correct! A little more speed next time.',
  BLUE: 'Got it on the second try.',
  ORANGE: 'Solved with full support — progress!',
  PINK: "We'll get there. Your scaffold path is ready.",
};

export const BIN_ORDER: BinColor[] = ['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK'];

export const BIN_NOTE: Record<BinColor, string> = {
  GREEN: 'first attempt',
  PURPLE: 'mastered, slower',
  BLUE: 'second attempt',
  ORANGE: 'third attempt',
  PINK: 'not solved yet',
};

export const BIN_VAR_KEY: Record<BinColor, string> = {
  GREEN: 'green',
  PURPLE: 'purple',
  BLUE: 'blue',
  ORANGE: 'orange',
  PINK: 'pink',
};

export function binRamp(bin: BinColor): {
  bg: string;
  fill: string;
  border: string;
  text: string;
  deep: string;
} {
  const key = BIN_VAR_KEY[bin];
  return {
    bg: `var(--${key}-bg)`,
    fill: `var(--${key}-fill)`,
    border: `var(--${key}-border)`,
    text: `var(--${key}-text)`,
    deep: `var(--${key}-deep)`,
  };
}

export const BAND_LABEL: Record<BandLevel, string> = {
  GREEN: 'Green',
  BLUE: 'Blue',
  ORANGE_PINK: 'Orange-Pink',
};

export const BAND_LEVEL: Record<BandLevel, number> = {
  GREEN: 3,
  BLUE: 2,
  ORANGE_PINK: 1,
};

export const BAND_FILL: Record<BandLevel, string> = {
  GREEN: 'var(--bin-green)',
  BLUE: 'var(--bin-blue)',
  ORANGE_PINK: 'var(--bin-orange)',
};

export const BAND_BLURB: Record<BandLevel, string> = {
  GREEN: 'mastered!',
  BLUE: 'getting closer!',
  ORANGE_PINK: 'keep practising',
};
