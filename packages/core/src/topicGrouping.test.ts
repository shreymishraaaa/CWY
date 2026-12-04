import { syllabusTopicLabel } from './topicGrouping';

describe('syllabusTopicLabel — board-correct terminology', () => {
  test('CBSE Grade 10 prefixes chapter numbers', () => {
    expect(syllabusTopicLabel('CBSE', 'TEN', 'Real Numbers')).toBe('Ch 1 · Real Numbers');
    expect(syllabusTopicLabel('CBSE', 'TEN', 'Trigonometry')).toBe('Ch 8 · Introduction to Trigonometry');
  });

  test('ICSE Grade 10 uses ICSE section naming', () => {
    expect(syllabusTopicLabel('ICSE', 'TEN', 'Trigonometry')).toBe('Trigonometrical Identities');
    expect(syllabusTopicLabel('ICSE', 'TEN', 'Statistics')).toBe('Measures of Central Tendency');
  });

  test('same raw topic maps differently per board', () => {
    const cbse = syllabusTopicLabel('CBSE', 'TEN', 'Quadratic Equations');
    const icse = syllabusTopicLabel('ICSE', 'TEN', 'Quadratic Equations');
    expect(cbse).not.toBe(icse);
  });

  test('unknown topic passes through unchanged', () => {
    expect(syllabusTopicLabel('CBSE', 'TEN', 'Mensuration')).toBe('Mensuration');
    expect(syllabusTopicLabel('ICSE', 'TWELVE', 'Probability')).toBe('Probability');
  });
});
