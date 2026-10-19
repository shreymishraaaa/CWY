/**
 * The stage demo's paper: what "AI read your PDF" fills a Social Science
 * upload with — "CWY Pilot Assessment - Grade X", History (Nationalism &
 * Revolutions), 5 marks.
 *
 * The prototype has no model to read a file, so an upload to CBSE Class 10
 * Social Science lands — after the simulated read in `handlers.ts` — holding
 * exactly the paper's questions, options and answers, with every lifeline
 * already written: the one hint, the theory, a video and the common mistakes.
 * From there it is the ordinary flow: the teacher reviews and publishes, and
 * the student sits it on the real attempt ladder.
 *
 * To demo a different paper, edit `DEMO_QUESTIONS` — nothing else reads the
 * content. A `videoRef` that names one YouTube video plays inside the exam; a
 * search opens in a new tab.
 *
 * Everything a student sees before their last try — the hint, the theory note
 * and the explanation's lines — stays on the question it belongs to and never
 * names an option. `demoPaper.test.ts` holds every line to that.
 */
import type { TeamItem } from '~/mock/paperAuthoring';
import { subjectById, subtopicById } from '~/mock/data';

export interface DemoQuestion {
  question: string;
  /** As printed — question 5 has three. */
  options: string[];
  correctOptionIdx: number;
  /** The sub-topic it is filed under, by name, inside CBSE 10 Social Science. */
  subtopic: string;
  hint: string;
  /** E — a line of theory, then the reasoning steps, one per line. */
  explanation: string;
  theoryNote: { title: string; explanation: string; keyPoints: string[] };
  /**
   * One video per question, checked to exist and to allow embedding, and
   * chosen so its title does not give the answer away.
   */
  videoRef: string;
  mistakes: string[];
}

const video = (id: string) => `https://www.youtube.com/watch?v=${id}`;

export const DEMO_SUBJECT = { board: 'CBSE', grade: 'TEN', name: 'Social Science' } as const;

export const DEMO_QUESTIONS: DemoQuestion[] = [
  {
    question: 'When did the French Revolution begin?',
    options: ['1776', '1789', '1857', '1947'],
    correctOptionIdx: 1,
    subtopic: 'The French Revolution and the idea of the nation',
    hint: 'It began in the year the people of Paris stormed the Bastille — late in the 18th century, after the American Declaration of Independence.',
    explanation: [
      'The French Revolution began when the people of France rose against the absolute monarchy of Louis XVI.',
      '1. Place it in the century — It came late in the 18th century, after the American Declaration of Independence.',
      '2. Find the starting event — The storming of the Bastille in Paris on 14 July marks its beginning.',
      '3. Match the year — Choose the year of that event.',
    ].join('\n'),
    theoryNote: {
      title: 'How the French Revolution began',
      explanation:
        'France under Louis XVI was deep in debt, and the Third Estate — the common people — carried the burden of taxes. When the king called the Estates-General, the Third Estate declared itself the National Assembly. Soon after, a crowd in Paris stormed the Bastille, the royal fortress-prison, and that event marks the start of the French Revolution.',
      keyPoints: [
        'The Revolution began with the storming of the Bastille on 14 July',
        'It came late in the 18th century, after the American Declaration of Independence',
        'It ended absolute monarchy in France',
      ],
    },
    videoRef: video('DegiV3LbkOo'),
    mistakes: [
      'Choosing the year of the American Declaration of Independence',
      'Choosing the year of the Revolt in India',
    ],
  },
  {
    question: "Who wrote the famous book 'Hind Swaraj'?",
    options: [
      'Jawaharlal Nehru',
      'Sardar Vallabhbhai Patel',
      'Mahatma Gandhi',
      'Dr. B.R. Ambedkar',
    ],
    correctOptionIdx: 2,
    subtopic: 'Non-cooperation movement',
    hint: 'The author argued that British rule survived only because Indians cooperated with it — and later led a movement built on that idea.',
    explanation: [
      'Hind Swaraj (1909) argued that British rule in India rested on Indian cooperation.',
      '1. Recall the argument — If Indians stopped cooperating, British rule would collapse.',
      '2. Link it to a movement — That idea became the Non-Cooperation Movement of 1920.',
      '3. Identify the author — The book was written by the leader of that movement.',
    ].join('\n'),
    theoryNote: {
      title: "The book 'Hind Swaraj'",
      explanation:
        "Hind Swaraj ('Indian Home Rule') was written in 1909, in Gujarati, on a voyage from London to South Africa. Its author argued that the British had not conquered India so much as been allowed to stay, because Indians cooperated with them. Real swaraj, the book said, meant self-rule won through non-violence.",
      keyPoints: [
        'Written in 1909, first published in Gujarati',
        'Its argument: British rule rested on Indian cooperation',
        'Its author later led the Non-Cooperation Movement on that idea',
      ],
    },
    videoRef: video('PtcuKsrWToo'),
    mistakes: [
      'Choosing the first Prime Minister because the book is about freedom',
      'Choosing the chief architect of the Constitution',
    ],
  },
  {
    question: 'The Jallianwala Bagh massacre occurred in which city?',
    options: ['Amritsar', 'Delhi', 'Lahore', 'Kanpur'],
    correctOptionIdx: 0,
    subtopic: 'Rowlatt Act and Jallianwala Bagh',
    hint: 'The garden lies beside the Golden Temple, in the holy city of the Sikhs in Punjab.',
    explanation: [
      'On 13 April 1919 General Dyer ordered his troops to fire on an unarmed crowd in Jallianwala Bagh.',
      '1. Recall the day — It was Baisakhi, 13 April 1919.',
      '2. Recall the place — Jallianwala Bagh is an enclosed garden next to the Golden Temple.',
      '3. Name the city — Choose the city where the Golden Temple stands.',
    ].join('\n'),
    theoryNote: {
      title: 'The Jallianwala Bagh massacre, 1919',
      explanation:
        'On Baisakhi day, 13 April 1919, a large crowd gathered in Jallianwala Bagh, an enclosed garden with a single narrow exit, many of them to protest the Rowlatt Act. General Dyer blocked the exit and ordered his troops to open fire, killing hundreds. The garden stands beside the Golden Temple, the holiest shrine of the Sikhs, in Punjab.',
      keyPoints: [
        'Date: 13 April 1919, Baisakhi day',
        'Firing ordered by General Reginald Dyer',
        'Jallianwala Bagh is next to the Golden Temple, Punjab',
      ],
    },
    videoRef: video('44NQzaWUgv4'),
    mistakes: [
      'Choosing the capital because the protest was national',
      'Choosing the other large city of undivided Punjab',
    ],
  },
  {
    question:
      'Which famous march led by Mahatma Gandhi marked the beginning of the Civil Disobedience Movement?',
    options: ['Chauri Chaura March', 'Quit India March', 'Dandi March', 'Champaran March'],
    correctOptionIdx: 2,
    subtopic: 'Civil disobedience',
    hint: 'The march was against the salt law — it went from Sabarmati Ashram to the sea in 1930.',
    explanation: [
      'The Civil Disobedience Movement began in 1930 by breaking the salt law.',
      '1. Recall the cause — The tax on salt hurt rich and poor alike.',
      '2. Follow the route — 78 volunteers walked about 240 miles from Sabarmati Ashram to the Gujarat coast in 24 days.',
      '3. Name the march — Choose the march named after the coastal village where salt was made.',
    ].join('\n'),
    theoryNote: {
      title: 'The march that began Civil Disobedience',
      explanation:
        'In 1930 the salt tax became the symbol of unjust British rule, because everyone needed salt. On 12 March, 78 volunteers set out from Sabarmati Ashram and walked about 240 miles in 24 days to a village on the Gujarat coast. There, on 6 April 1930, they made salt from seawater — openly breaking the law and starting the Civil Disobedience Movement.',
      keyPoints: [
        'Set out from Sabarmati Ashram on 12 March 1930',
        'Salt made from seawater on the Gujarat coast, 6 April 1930',
        'Breaking the salt law began Civil Disobedience',
      ],
    },
    videoRef: video('LkIXE2kDIfc'),
    mistakes: [
      'Choosing the 1942 movement, which came twelve years later',
      'Choosing the 1917 indigo satyagraha in Bihar',
      'Choosing the 1922 incident that ended Non-Cooperation',
    ],
  },
  {
    question: 'Who was the primary leader of the Non-Cooperation Movement in India?',
    options: ['Subhas Chandra Bose', 'Bhagat Singh', 'Mahatma Gandhi'],
    correctOptionIdx: 2,
    subtopic: 'Non-cooperation movement',
    hint: 'Think of the leader who returned from South Africa in 1915 and led through satyagraha — non-violent resistance.',
    explanation: [
      'The Non-Cooperation Movement (1920–22) asked Indians to withdraw from British institutions without violence.',
      '1. Recall the launch — It began in 1920 and was adopted by the Congress at Nagpur.',
      '2. Recall the method — Satyagraha: non-violent refusal to cooperate.',
      '3. Name the leader — Choose the leader of satyagraha, who called the movement off after Chauri Chaura.',
    ].join('\n'),
    theoryNote: {
      title: 'The Non-Cooperation Movement, 1920–22',
      explanation:
        'After the Rowlatt Act and the Jallianwala Bagh massacre, the Non-Cooperation Movement was launched in 1920 and adopted by the Congress at Nagpur. Indians were asked to give up British titles and to boycott government schools, courts, councils and foreign goods — without violence. When a crowd turned violent at Chauri Chaura in February 1922, its leader called the movement off.',
      keyPoints: [
        'Launched in 1920; adopted at the Nagpur session of the Congress',
        'Method: satyagraha — non-violent non-cooperation',
        'Called off by its leader after Chauri Chaura, 1922',
      ],
    },
    videoRef: video('Zw0cYKTccT4'),
    mistakes: [
      'Choosing a revolutionary who rejected non-violence',
      'Choosing the leader of the Indian National Army',
    ],
  },
];

/** The CBSE 10 Social Science subject id, if the tree has it. */
function demoSubjectId(): string | undefined {
  for (const s of subjectById.values()) {
    if (
      s.board === DEMO_SUBJECT.board &&
      s.grade === DEMO_SUBJECT.grade &&
      s.name === DEMO_SUBJECT.name
    ) {
      return s.id;
    }
  }
  return undefined;
}

function subtopicIdNamed(subjectId: string, name: string): string | null {
  for (const st of subtopicById.values()) {
    if (st.name === name && st.chapterId.startsWith(`${subjectId}__`)) return st.id;
  }
  return null;
}

/** The demo paper as editor rows, or null when the upload is for another subject. */
export function demoUploadItems(subjectId: string): TeamItem[] | null {
  if (subjectId !== demoSubjectId()) return null;
  return DEMO_QUESTIONS.map((q, i): TeamItem => ({
    index: i + 1,
    type: 'MCQ',
    question: q.question,
    answer: q.options[q.correctOptionIdx],
    marks: 1,
    lightHint: q.hint,
    strongHint: '',
    concept: q.subtopic,
    subtopicId: subtopicIdNamed(subjectId, q.subtopic),
    options: [...q.options],
    correctOptionIdx: q.correctOptionIdx,
    explanation: q.explanation,
    markingScheme: [{ step: 'Chooses the correct option', marks: 1 }],
    mistakes: [...q.mistakes],
    allocatedSeconds: null,
    wordLimit: null,
    videoRef: q.videoRef,
    bankId: null,
    aiDrafted: [],
  }));
}

const normalise = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** The pre-written theory note for a demo question, matched by its text. */
export function demoTheoryFor(questionText: string): DemoQuestion['theoryNote'] | null {
  const needle = normalise(questionText);
  return DEMO_QUESTIONS.find((q) => normalise(q.question) === needle)?.theoryNote ?? null;
}
