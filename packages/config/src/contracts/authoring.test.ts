import { describe, expect, it } from 'vitest';
import { storedVideos } from './api';
import {
  QUESTION_VIDEOS,
  blankTeamParts,
  conceptPlaceLabel,
  defaultAllocatedSeconds,
  groupConceptsByUnit,
  lacksMarkingScheme,
  paperCodeFor,
  paperSeconds,
  questionVideoQueries,
  similarQuestionProblem,
  wordCount,
  wordLimitFor,
  videoSearchFor,
  youTubeEmbedUrl,
  youTubeSearchQuery,
} from './authoring';

describe('time and length', () => {
  it('defaults the time with the publish rule — a minute an MCQ, 90 s a mark, capped', () => {
    expect(defaultAllocatedSeconds('MCQ', 4)).toBe(60);
    expect(defaultAllocatedSeconds('SHORT_DESC', 2)).toBe(180);
    expect(defaultAllocatedSeconds('LONG_DESC', 20)).toBe(600);
    expect(defaultAllocatedSeconds('SHORT_DESC', 0.5)).toBe(60);
  });

  it("counts a paper as the sum of its questions' own times, and nothing else", () => {
    const items = [
      { type: 'MCQ' as const, marks: 1, allocatedSeconds: null },
      { type: 'SHORT_DESC' as const, marks: 2, allocatedSeconds: 120 },
    ];
    expect(paperSeconds(items)).toBe(60 + 120);
  });

  it('counts a formula as one word, however long its LaTeX', () => {
    expect(wordCount('The roots are $x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$ here')).toBe(5);
  });

  it('gives a written answer its type default, and an MCQ no limit', () => {
    expect(wordLimitFor({ type: 'SHORT_DESC' })).toBe(40);
    expect(wordLimitFor({ type: 'LONG_DESC', wordLimit: 200 })).toBe(200);
    expect(wordLimitFor({ type: 'MCQ', wordLimit: 50 })).toBeNull();
  });
});

describe('TEAM', () => {
  it('says which parts are still blank', () => {
    expect(
      blankTeamParts({
        lightHint: '',
        strongHint: 'a retired second hint does not count',
        explanation: 'x',
        answer: 'y',
        markingScheme: [],
        mistakes: ['  '],
      }),
    ).toEqual(['T', 'A', 'M']);
  });

  it('counts the one hint as the whole of T', () => {
    expect(blankTeamParts({ lightHint: 'a', strongHint: '' })).not.toContain('T');
  });
});

describe('video', () => {
  it('embeds one video and declines a search', () => {
    expect(youTubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
    );
    expect(youTubeEmbedUrl('https://www.youtube.com/results?search_query=hcf')).toBeNull();
  });

  it('reads back the query of a search link, and nothing else', () => {
    const ref = videoSearchFor('CBSE', 'Class 10', 'Mathematics', 'Real Numbers', "Euclid's lemma");
    expect(youTubeSearchQuery(ref)).toBe("CBSE Class 10 Mathematics Real Numbers Euclid's lemma");
    expect(youTubeSearchQuery('https://youtu.be/dQw4w9WgXcQ')).toBeNull();
    expect(youTubeSearchQuery('https://evil.example/results?search_query=x')).toBeNull();
    expect(youTubeSearchQuery('https://notyoutube.com/results?search_query=x')).toBeNull();
    expect(youTubeSearchQuery('https://m.youtube.com/results?search_query=hcf')).toBe('hcf');
    expect(youTubeSearchQuery('not a url')).toBeNull();
    expect(youTubeSearchQuery('https://www.youtube.com/results?search_query=%20')).toBeNull();
  });
});

describe('a question’s video searches', () => {
  const place = {
    boardLabel: 'CBSE',
    gradeLabel: '10',
    subjectName: 'Mathematics',
    chapterName: 'Real Numbers',
    subtopicName: 'HCF and LCM',
  };

  it('runs from the question’s own focus, to its sub-topic, to its topic', () => {
    expect(questionVideoQueries(place, 'HCF by prime  factorisation')).toEqual({
      specific: 'CBSE Class 10 Mathematics HCF by prime factorisation',
      general: 'CBSE Class 10 Mathematics HCF and LCM',
      broad: 'CBSE Class 10 Mathematics Real Numbers',
    });
  });

  it('spends no search on a focus that only repeats the sub-topic or topic', () => {
    expect(questionVideoQueries(place, 'hcf and lcm').specific).toBeNull();
    expect(questionVideoQueries(place, 'LCM').specific).toBeNull();
    expect(questionVideoQueries(place, '  ').specific).toBeNull();
    expect(questionVideoQueries(place).specific).toBeNull();
  });

  it('has no topic fallback for an untagged row, which has only its concept', () => {
    const untagged = { ...place, chapterName: '', subtopicName: 'Byes in a knockout' };
    expect(questionVideoQueries(untagged)).toEqual({
      specific: null,
      general: 'CBSE Class 10 Mathematics Byes in a knockout',
      broad: null,
    });
  });
});

describe('stored videos', () => {
  const video = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    title: `Video ${id}`,
    channel: 'Maths',
    thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    durationSeconds: 420,
    ...over,
  });

  it('keeps what parses, once each, in order, and no more than a question carries', () => {
    const ids = ['aaaaaaaaaa1', 'aaaaaaaaaa2', 'aaaaaaaaaa3', 'aaaaaaaaaa4', 'aaaaaaaaaa5'];
    const read = storedVideos([
      video('aaaaaaaaaa1'),
      video('aaaaaaaaaa1'),
      { id: 'short' },
      ...ids.slice(1).map((id) => video(id)),
      video('aaaaaaaaaa6'),
    ]);
    expect(read.map((v) => v.id)).toEqual(ids.slice(0, QUESTION_VIDEOS.max));
    expect(read[0]).toEqual(video('aaaaaaaaaa1'));
  });

  it('refuses a thumbnail from anywhere but YouTube’s image host', () => {
    expect(
      storedVideos([video('aaaaaaaaaa1', { thumbnailUrl: 'https://evil.example/p.gif' })]),
    ).toEqual([]);
    expect(
      storedVideos([video('aaaaaaaaaa1', { thumbnailUrl: null })])[0]?.thumbnailUrl,
    ).toBeNull();
  });

  it('reads anything that is not a list as no videos', () => {
    expect(storedVideos(undefined)).toEqual([]);
    expect(storedVideos('nope')).toEqual([]);
  });
});

describe('the paper code', () => {
  it('is six digits and a pure function of the id', () => {
    const code = paperCodeFor('paper_abc123');
    expect(code).toMatch(/^\d{6}$/);
    expect(paperCodeFor('paper_abc123')).toBe(code);
    expect(paperCodeFor('paper_abc124')).not.toBe(code);
  });
});

describe('similarQuestionProblem — the one rule for a similar question', () => {
  const mcqRow = {
    type: 'MCQ' as const,
    question: 'The HCF of 96 and 404 is:',
    options: ['2', '4', '6', '8'],
  };
  const writtenRow = {
    type: 'SHORT_DESC' as const,
    question: 'Define a rational number.',
    options: null,
  };
  const goodMcq = {
    question: 'The HCF of 135 and 225 is:',
    answer: '45',
    options: ['5', '15', '45', '75'],
    correctOptionIdx: 2,
  };

  it('accepts a well-formed similar MCQ and a written one', () => {
    expect(similarQuestionProblem(mcqRow, goodMcq)).toBeNull();
    expect(
      similarQuestionProblem(writtenRow, {
        question: 'Define an irrational number.',
        answer: 'A number that cannot be written as p/q.',
      }),
    ).toBeNull();
  });

  it('refuses text that repeats the row, whatever the case or spacing', () => {
    expect(
      similarQuestionProblem(mcqRow, { ...goodMcq, question: '  the HCF of 96 and  404 is: ' }),
    ).toBe('repeats the original question');
  });

  it('refuses an MCQ with the row’s own option set, in any order', () => {
    expect(similarQuestionProblem(mcqRow, { ...goodMcq, options: ['8', '6', '4', '2.'] })).toBe(
      'reuses the original options',
    );
  });

  it('refuses an MCQ without a usable key', () => {
    expect(similarQuestionProblem(mcqRow, { ...goodMcq, correctOptionIdx: null })).toBe(
      'needs a correct choice',
    );
    expect(similarQuestionProblem(mcqRow, { ...goodMcq, correctOptionIdx: 9 })).toBe(
      'needs a correct choice',
    );
    expect(similarQuestionProblem(mcqRow, { ...goodMcq, options: ['45'] })).toBe(
      'needs two to six options',
    );
  });

  it('reads the key against the choices as written, blanks included', () => {
    expect(
      similarQuestionProblem(mcqRow, {
        ...goodMcq,
        options: ['', '5', '15', '45'],
        correctOptionIdx: 3,
      }),
    ).toBeNull();
    expect(
      similarQuestionProblem(mcqRow, {
        ...goodMcq,
        options: ['5', '', '15', '45'],
        correctOptionIdx: 1,
      }),
    ).toBe('needs a correct choice');
  });

  it('refuses a written one with options, or with no answer', () => {
    expect(
      similarQuestionProblem(writtenRow, {
        question: 'Define an integer.',
        answer: 'x',
        options: ['a', 'b'],
      }),
    ).toBe('has options, but the question is written-answer');
    expect(
      similarQuestionProblem(writtenRow, { question: 'Define an integer.', answer: ' ' }),
    ).toBe('has no answer');
  });

  it('refuses one with no text', () => {
    expect(similarQuestionProblem(mcqRow, { ...goodMcq, question: '' })).toBe(
      'has no question text',
    );
  });

  // "Identify the asana" about another asana: the picture is what differs.
  it('accepts the row’s words and options from one with a picture of its own', () => {
    const asanaRow = {
      type: 'MCQ' as const,
      question: 'Identify the asana.',
      options: ['Tadasana', 'Vrikshasana', 'Shavasana'],
    };
    const another = {
      question: 'Identify the asana.',
      answer: 'Vrikshasana',
      options: ['Shavasana', 'Tadasana', 'Vrikshasana'],
      correctOptionIdx: 2,
    };
    const picture = {
      key: 'local/tenants/t1/question-images/u1/a.png',
      width: null,
      height: null,
      alt: null,
    };
    expect(similarQuestionProblem(asanaRow, another)).toBe('repeats the original question');
    expect(similarQuestionProblem(asanaRow, { ...another, images: [picture] })).toBeNull();
    // Drafting says so for a picture still to be drawn.
    expect(similarQuestionProblem(asanaRow, another, { picture: true })).toBeNull();
    expect(similarQuestionProblem(asanaRow, { ...another, question: '' }, { picture: true })).toBe(
      'has no question text',
    );
    // The row's own figure again is no picture of its own.
    expect(
      similarQuestionProblem({ ...asanaRow, images: [picture] }, { ...another, images: [picture] }),
    ).toBe('repeats the original question');
  });

  // "Which of these is Shavasana?" over four pictures labelled Figure (a)–(d).
  describe('choices that are pictures', () => {
    const labels = ['Figure (a)', 'Figure (b)', 'Figure (c)', 'Figure (d)'];
    const choice = (name: string, option: number) => ({
      key: `local/tenants/t1/question-images/u1/${name}.png`,
      width: null,
      height: null,
      alt: null,
      option,
    });
    const rowChoices = ['shava', 'tada', 'vajra', 'padma'].map(choice);
    const pictureRow = {
      type: 'MCQ' as const,
      question: 'Which of these is Shavasana?',
      options: labels,
      images: rowChoices,
    };

    it('does not compare their labels: the pictures are what the student chooses between', () => {
      expect(
        similarQuestionProblem(pictureRow, {
          question: 'Which of these is Vajrasana?',
          answer: 'Figure (c)',
          options: labels,
          correctOptionIdx: 2,
          images: rowChoices,
        }),
      ).toBeNull();
    });

    it('refuses the row’s own pictures under the row’s own question', () => {
      expect(
        similarQuestionProblem(pictureRow, {
          question: 'Which of these is Shavasana?',
          answer: 'Figure (a)',
          options: labels,
          correctOptionIdx: 0,
          images: rowChoices,
        }),
      ).toBe('repeats the original question');
    });

    it('accepts the row’s words over new pictures, drawn or still to be drawn', () => {
      const same = {
        question: 'Which of these is Shavasana?',
        answer: 'Figure (b)',
        options: labels,
        correctOptionIdx: 1,
      };
      const drawn = ['a', 'b', 'c', 'd'].map(choice);
      expect(similarQuestionProblem(pictureRow, { ...same, images: drawn })).toBeNull();
      expect(similarQuestionProblem(pictureRow, same, { choices: true })).toBeNull();
    });

    it('compares labels again once a choice has lost its picture', () => {
      expect(
        similarQuestionProblem(pictureRow, {
          question: 'Which of these is Vajrasana?',
          answer: 'Figure (c)',
          options: labels,
          correctOptionIdx: 2,
          images: rowChoices.slice(0, 3),
        }),
      ).toBe('reuses the original options');
    });
  });
});

describe('a written question without a marking scheme', () => {
  const written = { type: 'MEDIUM_DESC', question: 'Prove that √2 is irrational.' };

  it('is a written question with words and no scheme', () => {
    expect(lacksMarkingScheme({ ...written, markingScheme: [] })).toBe(true);
    expect(lacksMarkingScheme({ ...written, markingScheme: null })).toBe(true);
    // A row of blank steps is no scheme.
    expect(lacksMarkingScheme({ ...written, markingScheme: [{ step: ' ', marks: 1 }] })).toBe(true);
  });

  it('is not one that has a scheme', () => {
    expect(
      lacksMarkingScheme({ ...written, markingScheme: [{ step: 'Assumes p/q', marks: 1 }] }),
    ).toBe(false);
  });

  it('is never an MCQ, which is marked by its key, nor a row with no question yet', () => {
    expect(lacksMarkingScheme({ type: 'MCQ', question: 'Pick one.', markingScheme: [] })).toBe(
      false,
    );
    expect(lacksMarkingScheme({ type: 'SHORT_DESC', question: '  ', markingScheme: [] })).toBe(
      false,
    );
  });
});

describe('concept options under their units', () => {
  const option = (subtopicId: string, chapterId: string, chapterName: string, unitId: string) => ({
    subtopicId,
    name: `Sub-topic ${subtopicId}`,
    chapterId,
    chapterName,
    unitId,
    unitName: `Unit ${unitId}`,
  });

  it('groups Unit › Topic in the order the options arrive', () => {
    const groups = groupConceptsByUnit([
      option('s1', 'c1', 'Real numbers', 'u1'),
      option('s2', 'c1', 'Real numbers', 'u1'),
      option('s3', 'c2', 'Polynomials', 'u2'),
      option('s4', 'c3', 'Quadratic equations', 'u2'),
    ]);
    expect(groups.map((unit) => unit.unitName)).toEqual(['Unit u1', 'Unit u2']);
    expect(groups[0]!.topics.map((topic) => topic.options.length)).toEqual([2]);
    expect(groups[1]!.topics.map((topic) => topic.chapterName)).toEqual([
      'Polynomials',
      'Quadratic equations',
    ]);
  });

  it('keeps two topics of the same name in two units apart', () => {
    const groups = groupConceptsByUnit([
      option('s1', 'c1', 'Revision', 'u1'),
      option('s2', 'c2', 'Revision', 'u2'),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.map((unit) => unit.topics[0]!.chapterId)).toEqual(['c1', 'c2']);
  });

  it('reads a place most specific first, leaving out what it does not know', () => {
    expect(
      conceptPlaceLabel({
        name: 'HCF and LCM',
        chapterName: 'Real numbers',
        unitName: 'Number Systems',
      }),
    ).toBe('HCF and LCM · Real numbers · Number Systems');
    expect(conceptPlaceLabel({ name: 'HCF and LCM', chapterName: 'Real numbers' })).toBe(
      'HCF and LCM · Real numbers',
    );
    expect(conceptPlaceLabel({ name: 'Byes', chapterName: '', unitName: ' ' })).toBe('Byes');
  });
});
