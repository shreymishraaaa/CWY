import {
  composeNextSteps,
  ptmPdfFilename,
  renderPtmHtml,
  type PTMReportDTO,
} from './ptmReport';

const baseDto: PTMReportDTO = {
  id: 'r1',
  studentId: 'stu_priya',
  studentName: 'Priya',
  teacherId: 't1',
  board: 'ICSE',
  grade: 'TEN',
  termStart: '2026-04-10T00:00:00.000Z',
  termEnd: '2026-06-30T00:00:00.000Z',
  effortData: { totalHours: 12.5, avgSessionMin: 22, daysPerWeek: 3.2 },
  progressData: [
    { topicId: 'tp1', topicName: 'Quadratics', startBand: 'ORANGE_PINK', endBand: 'BLUE', papersCount: 3 },
    { topicId: 'tp2', topicName: 'Trigonometry', startBand: 'GREEN', endBand: 'GREEN', papersCount: 4 },
  ],
  strengthTopics: [{ topicId: 'tp2', name: 'Trigonometry' }],
  growthTopics: [{ topicId: 'tp1', name: 'Quadratics' }],
  nextSteps: [],
};

describe('composeNextSteps', () => {
  test('produces positive, actionable steps from growth + strengths', () => {
    const steps = composeNextSteps(baseDto.progressData.filter((p) => p.topicId === 'tp1'), baseDto.strengthTopics);
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.length).toBeLessThanOrEqual(3);
    expect(steps[0]).toContain('Quadratics');
  });

  test('falls back to a generic habit step when nothing to highlight', () => {
    const steps = composeNextSteps([], []);
    expect(steps).toHaveLength(1);
    expect(steps[0].toLowerCase()).toContain('review');
  });
});

describe('ptmPdfFilename — encodes name, grade, board', () => {
  test('matches the required pattern', () => {
    expect(ptmPdfFilename(baseDto)).toBe('PTM_Priya_Grade10_ICSE_Term1.pdf');
  });

  test('Grade 12 CBSE in second term', () => {
    expect(
      ptmPdfFilename({ ...baseDto, grade: 'TWELVE', board: 'CBSE', termStart: '2026-11-01T00:00:00.000Z' }),
    ).toBe('PTM_Priya_Grade12_CBSE_Term2.pdf');
  });

  test('strips spaces/punctuation from the name', () => {
    expect(ptmPdfFilename({ ...baseDto, studentName: "Aarav O'Brien" })).toContain('PTM_AaravOBrien_');
  });
});

describe('renderPtmHtml — growth-focused, no marks', () => {
  const html = renderPtmHtml({ ...baseDto, nextSteps: ['5 min daily review of Quadratics, 3× per week'] });

  test('shows the board + grade badge', () => {
    expect(html).toContain('Grade 10 · ICSE');
  });

  test('uses the positive progress template', () => {
    expect(html).toContain('Priya moved from');
    expect(html).toContain('Quadratics');
    expect(html).toContain("that's real progress");
  });

  test('contains no marks/percentage/percentile language', () => {
    expect(html).not.toMatch(/\b\d+%/);
    expect(html.toLowerCase()).not.toContain('percentile');
    expect(html.toLowerCase()).not.toContain('marks');
  });

  test('escapes HTML in dynamic content', () => {
    const evil = renderPtmHtml({ ...baseDto, studentName: '<script>x</script>' });
    expect(evil).not.toContain('<script>x</script>');
    expect(evil).toContain('&lt;script&gt;');
  });
});
