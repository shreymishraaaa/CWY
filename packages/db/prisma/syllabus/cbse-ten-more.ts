import type { SeedSubject } from '../curriculum';

/**
 * CBSE · Class 10 — English Language and Literature, and Social Science, for
 * the 2026-27 session: the board examination of 2027.
 *
 * Written from CBSE's own 2026-27 documents, listed on
 * cbseacademic.nic.in/curriculum_2027.html (Secondary Curriculum Part 1, Class X):
 *
 *   - English          English Language and Literature (184), Class X (2026-27)
 *                      cbseacademic.nic.in/web_material/CurriculumMain27/SecPart1/English_LL_SecP1_2026-27.pdf
 *                      with NCERT's First Flight and Footprints without Feet, Reprint 2026-27
 *                      ncert.nic.in/textbook/pdf/jeff1ps.pdf, jefp1ps.pdf (contents)
 *   - Social Science   Social Science (087), Class X (2026-27)
 *                      cbseacademic.nic.in/web_material/CurriculumMain27/SecPart1/SocialScience_SecP1X_2026-27.pdf
 *                      with NCERT's four Class X books, Reprint 2026-27: India and the
 *                      Contemporary World - II (jess3), Contemporary India - II (jess1),
 *                      Democratic Politics - II (jess4), Understanding Economic
 *                      Development (jess2), ncert.nic.in/textbook/pdf/
 *
 * UNITS are each syllabus's own top-level divisions, unnumbered. CHAPTERS are
 * the textbook's chapter titles where there is a textbook, and the syllabus's
 * own items where there is not (English reading, grammar and writing).
 * SUB-TOPICS are the textbook's sections, or what a question on a lesson or
 * poem asks, at the grain one exam question tests. Projects, map work,
 * listening and speaking, and internal assessment are left out.
 *
 * Judgement calls, each a place this file is not a transcription:
 *
 *   - English: the paper's Section C, Language through Literature, is split
 *     into a unit per book, First Flight and Footprints Without Feet, because
 *     the paper asks separate questions of each (questions 8 and 10 from one,
 *     9 and 11 from the other) and a school can give them to two teachers.
 *     Chapters follow the textbook's order, which interleaves prose and poems;
 *     the syllabus lists First Flight's prose first, then its poems.
 *   - English: titles are NCERT's, where the syllabus shortens them — "Two
 *     Stories About Flying" (syllabus: "Stories About Flying", covering His
 *     First Flight and The Black Aeroplane), "Nelson Mandela: Long Walk to
 *     Freedom", "The Proposal" (syllabus: "The Proposal (Play)").
 *   - English: grammar is the five items the syllabus names, one chapter each;
 *     gap filling, editing and transformation are how they are tested, not
 *     topics. The workbook Words and Expressions - II is prescribed but not
 *     examined on its own, so it is not a unit. The document's second page
 *     still carries a "2025-26" header; every other page says 2026-27.
 *   - Social Science: only what the board examination examines is here.
 *     The Age of Industrialisation is assessed in periodic tests only;
 *     Lifelines of National Economy is examined by map pointing only;
 *     Consumer Rights is project work. None is a chapter.
 *   - Social Science: The Making of a Global World is examined only in its
 *     sub-topics 1 to 1.3, The Pre-modern World (silk routes, food travels,
 *     conquest, disease and trade); the rest of the chapter is an
 *     interdisciplinary project. Globalisation and the Indian Economy is
 *     examined only in What is Globalisation? and Factors that have Enabled
 *     Globalisation; production across countries, the WTO and fair
 *     globalisation are the same project. Each keeps its NCERT title with
 *     only the examined sections as sub-topics. The G20 learning outcome
 *     printed under Globalisation has no section in the textbook, so it is
 *     not a sub-topic.
 *   - Social Science: Disaster Management (CBSE's Together, towards a safer
 *     India - Part III) is listed among the prescribed books but has no place
 *     in the question paper design, so it is not a unit.
 */
export const CBSE_TEN_MORE: SeedSubject[] = [
  // ─────────────────────────── English Language and Literature (184) ───────────────────────────
  {
    name: 'English Language and Literature',
    units: [
      {
        name: 'Reading Skills',
        chapters: [
          {
            name: 'Discursive Passage',
            subtopics: [
              'Identifying the central idea and supporting points',
              'Inference and interpretation',
              "Analysing the writer's opinion and tone",
              'Evaluating arguments and drawing conclusions',
              'Vocabulary in context',
            ],
          },
          {
            name: 'Case-Based Factual Passage',
            subtopics: [
              'Locating and recalling factual information',
              'Reading statistical data, tables and charts',
              'Drawing inferences from data',
              'Interpreting visual input',
              'Vocabulary in context',
            ],
          },
        ],
      },
      {
        name: 'Writing Skills and Grammar',
        chapters: [
          {
            name: 'Determiners',
            subtopics: [
              'Articles',
              'Demonstrative and possessive determiners',
              'Quantifiers',
              'Distributive determiners and numerals',
            ],
          },
          {
            name: 'Tenses',
            subtopics: [
              'Present tenses',
              'Past tenses',
              'Expressing future time',
              'Sequence and consistency of tenses',
            ],
          },
          {
            name: 'Modals',
            subtopics: [
              'Modals of ability and possibility',
              'Modals of permission and request',
              'Modals of obligation, necessity and advice',
              'Modals of prediction, willingness and habit',
            ],
          },
          {
            name: 'Subject-Verb Concord',
            subtopics: [
              'Agreement of singular and plural subjects',
              'Compound subjects joined by and, or and neither-nor',
              'Collective nouns and indefinite pronouns',
              'Subjects separated from the verb',
            ],
          },
          {
            name: 'Reported Speech',
            subtopics: [
              'Changes in tense, pronouns and expressions of time',
              'Reporting commands and requests',
              'Reporting statements',
              'Reporting questions',
            ],
          },
          {
            name: 'Formal Letter',
            subtopics: [
              'Format and conventions of a formal letter',
              'Letter of complaint',
              'Letter of enquiry',
              'Letter placing an order',
              'Letter to the editor',
            ],
          },
          {
            name: 'Analytical Paragraph',
            subtopics: [
              'Structure of an analytical paragraph',
              'Describing a bar graph, line graph or pie chart',
              'Describing a table or map',
              'Writing from cues',
              'Analysing trends and drawing conclusions',
            ],
          },
        ],
      },
      {
        name: 'First Flight',
        chapters: [
          {
            name: 'A Letter to God',
            subtopics: [
              'Lencho, his harvest and the hailstorm',
              "Lencho's faith and his letter to God",
              "The postmaster's act of charity",
              "Irony in Lencho's second letter",
              'Themes of faith, hope and human kindness',
            ],
          },
          {
            name: 'Dust of Snow',
            subtopics: [
              'Symbolism of the crow and the hemlock tree',
              "The poet's change of mood",
              'Nature as a healer',
              'Rhyme scheme and poetic devices',
            ],
          },
          {
            name: 'Fire and Ice',
            subtopics: [
              'Two ways the world may end',
              'Fire and ice as symbols of desire and hatred',
              'Message about destructive human passions',
              'Understatement, irony and rhyme scheme',
            ],
          },
          {
            name: 'Nelson Mandela: Long Walk to Freedom',
            subtopics: [
              'The inauguration ceremony',
              'Apartheid and the struggle for freedom',
              "Mandela's idea of courage",
              'Twin obligations to family and nation',
              "Mandela's understanding of freedom",
              'Character of Nelson Mandela',
            ],
          },
          {
            name: 'A Tiger in the Zoo',
            subtopics: [
              'The tiger in its natural habitat',
              'The tiger caged in the zoo',
              'Contrast between freedom and captivity',
              'Imagery, alliteration and other poetic devices',
            ],
          },
          {
            name: 'Two Stories About Flying',
            subtopics: [
              "The young seagull's fear of flying",
              "The family's efforts to make the seagull fly",
              'Overcoming fear through self-confidence',
              "The Black Aeroplane: the pilot's flight into the storm",
              'The mysterious black aeroplane',
              'Element of mystery and the supernatural',
            ],
          },
          {
            name: 'How to Tell Wild Animals',
            subtopics: [
              'Humorous ways to identify wild animals',
              'The Asian lion, Bengal tiger and leopard',
              'The bear, hyena, crocodile and chameleon',
              'Humour, irony and poetic devices',
            ],
          },
          {
            name: 'The Ball Poem',
            subtopics: [
              "The boy's loss of his ball",
              'Symbolism of the ball',
              "The poet's decision not to console the boy",
              'Learning the epistemology of loss',
              'Growing up and accepting loss',
            ],
          },
          {
            name: 'From the Diary of Anne Frank',
            subtopics: [
              "Anne's reasons for keeping a diary",
              "Anne's family background",
              'Mr Keesing and the essays on being a chatterbox',
              "Anne's wit, honesty and maturity",
              'Relationship between teacher and student',
            ],
          },
          {
            name: 'Amanda!',
            subtopics: [
              "The mother's constant instructions",
              "Amanda's escape into imagination",
              "Amanda's longing for freedom",
              'Effect of nagging on a child',
              'Structure, parentheses and poetic devices',
            ],
          },
          {
            name: 'Glimpses of India',
            subtopics: [
              'A Baker from Goa: the baker in Goan village life',
              'Coorg: its landscape, people and traditions',
              'Tea from Assam: legends and tea gardens',
              'Cultural and geographical diversity of India',
            ],
          },
          {
            name: 'The Trees',
            subtopics: [
              'Trees moving out of the house into the forest',
              'Nature reclaiming its place from human confinement',
              'The trees as a symbol of women seeking freedom',
              'Imagery and personification',
            ],
          },
          {
            name: 'Mijbil the Otter',
            subtopics: [
              "Maxwell's wish for a pet otter",
              "Mijbil's habits and playful nature",
              'The journey to London',
              "Mijbil in London and people's guesses about him",
              'Bond between humans and animals',
            ],
          },
          {
            name: 'Fog',
            subtopics: [
              'The fog compared to a cat',
              'The silent coming and going of the fog',
              'Extended metaphor, imagery and free verse',
            ],
          },
          {
            name: 'Madam Rides the Bus',
            subtopics: [
              "Valli's curiosity and her plan to ride the bus",
              "Valli's encounter with the conductor and passengers",
              'What Valli saw on the journey',
              'The dead cow and her first brush with death',
              'Character of Valli',
            ],
          },
          {
            name: 'The Tale of Custard the Dragon',
            subtopics: [
              'Belinda and her pets',
              'Custard the cowardly dragon',
              "The pirate and Custard's bravery",
              'Theme of true courage',
              'Humour, ballad form and poetic devices',
            ],
          },
          {
            name: 'The Sermon at Benares',
            subtopics: [
              "Gautama Buddha's path to enlightenment",
              "Kisa Gotami's grief and the search for mustard seed",
              "The Buddha's sermon on death and suffering",
              'Acceptance of the inevitability of death',
            ],
          },
          {
            name: 'For Anne Gregory',
            subtopics: [
              "Anne's yellow hair and the poet's warning",
              "Anne's wish to be loved for herself alone",
              'Inner beauty and outward appearance',
              'Dialogue form, rhyme and poetic devices',
            ],
          },
          {
            name: 'The Proposal',
            subtopics: [
              "Lomov's proposal and his hypochondria",
              'The quarrel over the Oxen Meadows',
              'The quarrel over the dogs Guess and Squeezer',
              'Characters of Lomov, Natalya and Chubukov',
              'Satire on marriage and materialism',
              'Humour and farce in the play',
            ],
          },
        ],
      },
      {
        name: 'Footprints Without Feet',
        chapters: [
          {
            name: 'A Triumph of Surgery',
            subtopics: [
              "Mrs Pumphrey's pampering of Tricki",
              "Tricki's illness from overfeeding",
              "Mr Herriot's treatment of Tricki",
              "Tricki's recovery and return home",
              'Responsible care of pets',
            ],
          },
          {
            name: "The Thief's Story",
            subtopics: [
              "Hari Singh's plan to rob Anil",
              "Anil's trust and generosity",
              "The theft and Hari Singh's change of heart",
              'Transforming power of trust and education',
              'Characters of Hari Singh and Anil',
            ],
          },
          {
            name: 'The Midnight Visitor',
            subtopics: [
              'Ausable, the unlikely secret agent',
              'Max and the stolen papers',
              "Ausable's presence of mind and the balcony story",
              'Suspense and the surprise ending',
            ],
          },
          {
            name: 'A Question of Trust',
            subtopics: [
              'Horace Danby, the honest thief',
              'The robbery at Shotover Grange',
              "The young woman's deception",
              'Irony of a thief being robbed',
              'Theme of misplaced trust',
            ],
          },
          {
            name: 'Footprints Without Feet',
            subtopics: [
              'Griffin, the invisible man',
              "Griffin's adventures in London",
              'Griffin at Iping and the theft at the vicarage',
              'Misuse of science',
              'Character of Griffin',
            ],
          },
          {
            name: 'The Making of a Scientist',
            subtopics: [
              "Richard Ebright's childhood interest in butterflies",
              'Role of his mother and teacher',
              'Experiments and science fair projects',
              'Discoveries about the monarch butterfly and the cell',
              'Qualities that make a scientist',
            ],
          },
          {
            name: 'The Necklace',
            subtopics: [
              "Matilda's discontent and dreams of luxury",
              'The ball and the borrowed necklace',
              'Loss of the necklace and years of hardship',
              'The ironic twist at the end',
              'Themes of vanity, pride and honesty',
            ],
          },
          {
            name: 'Bholi',
            subtopics: [
              "Bholi's neglected childhood",
              "Bholi's schooling and her teacher",
              "Bholi's marriage to Bishamber",
              "Bholi's transformation and courage",
              'Dowry and the neglect of the girl child',
            ],
          },
          {
            name: 'The Book That Saved the Earth',
            subtopics: [
              'The Martian plan to invade the Earth',
              'Think-Tank and his misreading of Mother Goose',
              "Noodle's role in saving the Earth",
              'Characters of Think-Tank and Noodle',
              'Humour and satire in the play',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Social Science (087) ───────────────────────────────
  {
    name: 'Social Science',
    units: [
      {
        name: 'History',
        chapters: [
          {
            name: 'The Rise of Nationalism in Europe',
            subtopics: [
              'French Revolution, Napoleon and the idea of the nation',
              'Liberal nationalism and the new middle class',
              'Conservatism after 1815 and the Treaty of Vienna',
              'Revolutionaries, romanticism and the revolutions of 1830-1848',
              'Unification of Germany and Italy, and the case of Britain',
              'Visualising the nation through allegories',
              'Nationalism, imperialism and the Balkan crisis',
            ],
          },
          {
            name: 'Nationalism in India',
            subtopics: [
              'First World War and its effects in India',
              'The idea of satyagraha',
              'Rowlatt Act and the Jallianwala Bagh massacre',
              'Khilafat and the launch of Non-Cooperation',
              'Differing strands within the Non-Cooperation Movement',
              'Civil Disobedience: the Salt March, participants and limits',
              'The sense of collective belonging',
            ],
          },
          {
            name: 'The Making of a Global World',
            subtopics: [
              'Pre-modern trade and cultural exchange',
              'Silk routes link the world',
              'Food travels: spaghetti and potato',
              'Conquest of the Americas and the spread of disease',
              'Silver from the Americas and the shift in world trade',
            ],
          },
          {
            name: 'Print Culture and the Modern World',
            subtopics: [
              'The first printed books in East Asia',
              'Gutenberg and the coming of print to Europe',
              'The print revolution and religious debates',
              'Reading mania and the French Revolution',
              'Print in the nineteenth century: new readers and innovations',
              'India and the world of print: reform, women and the poor',
              'Print and censorship in colonial India',
            ],
          },
        ],
      },
      {
        name: 'Geography',
        chapters: [
          {
            name: 'Resources and Development',
            subtopics: [
              'Classification of resources',
              'Development of resources and sustainable development',
              'Resource planning in India',
              'Land resources and land use pattern in India',
              'Land degradation and conservation measures',
              'Classification of soils in India',
              'Soil erosion and soil conservation',
            ],
          },
          {
            name: 'Forest and Wildlife Resources',
            subtopics: [
              'Flora, fauna and biodiversity in India',
              'Need for conservation of forests and wildlife',
              'Wildlife Protection Act and Project Tiger',
              'Reserved, protected and unclassed forests',
              'Community and conservation movements',
              'Joint Forest Management',
            ],
          },
          {
            name: 'Water Resources',
            subtopics: [
              'Water scarcity and its causes',
              'Need for water conservation and management',
              'Hydraulic structures in ancient India',
              'Multi-purpose river projects and their benefits',
              'Disadvantages of and opposition to large dams',
              'Traditional rainwater harvesting systems',
              'Rooftop rainwater harvesting',
            ],
          },
          {
            name: 'Agriculture',
            subtopics: [
              'Primitive and intensive subsistence farming',
              'Commercial and plantation farming',
              'Cropping pattern: rabi, kharif and zaid seasons',
              'Major food crops: rice, wheat, millets and pulses',
              'Sugarcane, oilseeds, tea, coffee and horticulture crops',
              'Non-food crops: rubber and fibre crops',
              'Technological and institutional reforms in agriculture',
            ],
          },
          {
            name: 'Minerals and Energy Resources',
            subtopics: [
              'Minerals and their modes of occurrence',
              'Ferrous minerals: iron ore and manganese',
              'Non-ferrous minerals: copper and bauxite',
              'Non-metallic and rock minerals',
              'Hazards of mining and conservation of minerals',
              'Conventional sources of energy',
              'Non-conventional energy and conservation of energy resources',
            ],
          },
          {
            name: 'Manufacturing Industries',
            subtopics: [
              'Importance of manufacturing',
              'Classification of industries',
              'Agro-based industries: textiles and sugar',
              'Mineral-based industries: iron and steel, and aluminium',
              'Chemical, fertiliser, cement and automobile industries',
              'Information technology and electronics industry',
              'Industrial pollution and control of environmental degradation',
            ],
          },
        ],
      },
      {
        name: 'Political Science',
        chapters: [
          {
            name: 'Power-sharing',
            subtopics: [
              'Ethnic composition of Belgium and Sri Lanka',
              'Majoritarianism in Sri Lanka',
              'Accommodation in Belgium',
              'Why power sharing is desirable: prudential and moral reasons',
              'Forms of power sharing',
            ],
          },
          {
            name: 'Federalism',
            subtopics: [
              'Key features of federalism',
              'Coming together and holding together federations',
              'What makes India a federal country',
              'Linguistic states and language policy',
              'Centre-state relations',
              'Decentralisation in India',
              'Panchayati raj and urban local government',
            ],
          },
          {
            name: 'Gender, Religion and Caste',
            subtopics: [
              'Gender and the sexual division of labour',
              "Women's oppression and feminist movements",
              "Women's political representation",
              'Religion, communalism and politics',
              'The secular state',
              'Caste inequalities',
              'Caste in politics and politics in caste',
            ],
          },
          {
            name: 'Political Parties',
            subtopics: [
              'Meaning and components of a political party',
              'Functions of political parties',
              'Necessity of political parties',
              'Party systems: one-party, two-party and multiparty',
              'National and state parties',
              'Challenges to political parties',
              'How parties can be reformed',
            ],
          },
          {
            name: 'Outcomes of Democracy',
            subtopics: [
              "Assessing democracy's outcomes",
              'Accountable, responsive and legitimate government',
              'Economic growth and development',
              'Reduction of inequality and poverty',
              'Accommodation of social diversity',
              'Dignity and freedom of the citizens',
            ],
          },
        ],
      },
      {
        name: 'Economics',
        chapters: [
          {
            name: 'Development',
            subtopics: [
              'Developmental goals of different people',
              'Income and other goals',
              'National development',
              'Comparing countries and states: per capita income',
              'Public facilities and other criteria of development',
              'Human development and the Human Development Index',
              'Sustainability of development',
            ],
          },
          {
            name: 'Sectors of the Indian Economy',
            subtopics: [
              'Primary, secondary and tertiary sectors',
              'Comparing the three sectors: GDP and its measurement',
              'Historical change in sectors and the rise of the tertiary sector',
              'Employment in the three sectors and underemployment',
              'How to create more employment: MGNREGA',
              'Organised and unorganised sectors',
              'Public and private sectors',
            ],
          },
          {
            name: 'Money and Credit',
            subtopics: [
              'Money as a medium of exchange',
              'Modern forms of money: currency and bank deposits',
              'Loan activities of banks',
              'Credit situations and terms of credit',
              'Formal and informal sources of credit',
              'Formal sector credit in India and the role of the RBI',
              'Self-help groups for the poor',
            ],
          },
          {
            name: 'Globalisation and the Indian Economy',
            subtopics: [
              'Meaning of globalisation',
              'Role of MNCs in the globalisation process',
              'Ways in which countries are linked',
              'Improvements in transport technology',
              'Information and communication technology in globalisation',
              'Trade barriers',
              'Liberalisation of foreign trade and investment policy',
            ],
          },
        ],
      },
    ],
  },
];
