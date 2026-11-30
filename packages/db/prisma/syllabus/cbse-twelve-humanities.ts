import type { SeedSubject } from '../curriculum';

/**
 * CBSE · Class 12 — English (Core), History and Political Science, for the
 * 2026-27 session: the board examination of 2027.
 *
 * Written from CBSE's own Senior School Curriculum 2026-27, listed at
 * cbseacademic.nic.in/curriculum_2027.html, and only its CLASS XII part — each
 * of the academic documents spans Classes XI and XII:
 *
 *   - English Core (301)       cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/English_core_SecP2_2026-27.pdf
 *   - History (027)            cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/History_SecP2_2026-27.pdf
 *   - Political Science (028)  cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/PoliticalScience_SecP2_2026-27.pdf
 *
 * Titles and section headings are checked against NCERT's rationalised books,
 * Reprint 2026-27 (ncert.nic.in/textbook/pdf/): Flamingo and Vistas
 * (lefl1ps.pdf, levt1ps.pdf, contents pages), Themes in Indian History Parts
 * I-III (lehs1ps.pdf and every chapter, lehs101-104, lehs201-204,
 * lehs301-304), Contemporary World Politics (leps1ps.pdf, leps101-106) and
 * Politics in India since Independence (leps2ps.pdf, leps201-208).
 *
 * UNITS are the syllabus's own top-level divisions, unnumbered. CHAPTERS are
 * the NCERT chapters, lessons and poems the syllabus names, and for English
 * each reading and writing task its question paper sets. SUB-TOPICS are the
 * content points the syllabus lists, read against the book's section headings
 * — for a lesson or poem, its themes, characters, message and devices — at the
 * grain one exam question tests. Projects, map work, the assessment of
 * listening and speaking, and internal assessment are left out.
 *
 * Judgement calls, each where the documents allow more than one reading:
 *
 *   - English prints three sections: Reading Skills, Creative Writing Skills,
 *     and Literature (Flamingo with Vistas). Literature is a unit per book,
 *     because the paper asks of each book separately and a school can give
 *     them to two teachers. Flamingo's prose comes before its poetry, as the
 *     syllabus lists them. The letter question offers two kinds of letter, a
 *     job application with a resume and a letter to the editor; each is its
 *     own chapter. Only what the 2026-27 syllabus names is here: no note-making
 *     or summary, and none of the lessons rationalised out of either book.
 *   - History's units are the three books; the chapters are NCERT's twelve
 *     theme titles without their subtitles, which would run past seventy
 *     characters ("Bhakti-Sufi Traditions: Changes in Religious Beliefs and
 *     Devotional Texts"). CBSE prints Theme 3 once as "Kingship, Caste and
 *     Class" and once as "Kinship"; the book's "Kinship" is used. Map work is
 *     its own five marks and is left out. Sub-topics are the book's section
 *     headings, merged where a chapter has more than seven.
 *   - Political Science also prescribes "Added Reference Material", an
 *     annexure of sub-topics beyond the books (Arab Spring, BRICS, UNESCO and
 *     UNICEF, NITI Aayog, India-EU relations, JP, Lohia and Deendayal
 *     Upadhyaya, the 2019 reorganisation of Jammu and Kashmir, NDA III-V).
 *     They are examined, so each sits in the chapter the annexure names,
 *     merged with its neighbours where a chapter would run past seven.
 *   - Spelling is Indian English (Organisations, Globalisation), where the
 *     CBSE document mixes -ise and -ize; NCERT's titles use -ise.
 */
export const CBSE_TWELVE_HUMANITIES: SeedSubject[] = [
  // ─────────────────────────────── English (Core) (301) ───────────────────────────────
  {
    name: 'English (Core)',
    units: [
      {
        name: 'Reading Skills',
        chapters: [
          {
            name: 'Unseen Passage',
            subtopics: [
              'Locating facts and details',
              'Identifying the central idea',
              'Inference and interpretation',
              "Analysing the writer's tone and attitude",
              'Vocabulary through inference',
            ],
          },
          {
            name: 'Case-Based Factual Passage',
            subtopics: [
              'Reading data from tables, charts and graphs',
              'Comparing and interpreting statistical data',
              'Inference from verbal and visual inputs',
              'Evaluating claims against the data',
              'Vocabulary through inference',
            ],
          },
        ],
      },
      {
        name: 'Creative Writing Skills',
        chapters: [
          {
            name: 'Notice',
            subtopics: [
              'Format of a notice',
              'Notice announcing an event or activity',
              'Notice for lost and found',
              'Notice calling a meeting',
              'Writing concisely within fifty words',
            ],
          },
          {
            name: 'Invitation and Reply',
            subtopics: [
              'Formal invitation in the third person',
              'Informal invitation',
              'Formal reply accepting an invitation',
              'Formal reply declining an invitation',
              'Informal reply to an invitation',
            ],
          },
          {
            name: 'Job Application with Resume',
            subtopics: [
              'Format of a formal letter',
              'Responding to an advertisement',
              'Presenting qualifications and experience',
              'Bio data or resume: structure and content',
              'Formal tone and organisation of ideas',
            ],
          },
          {
            name: 'Letter to the Editor',
            subtopics: [
              'Format of a letter to the editor',
              'Stating an issue of public interest',
              'Giving reasons and evidence',
              'Offering suggestions and solutions',
              'Formal tone and organisation of ideas',
            ],
          },
          {
            name: 'Article Writing',
            subtopics: [
              'Title and byline',
              'Introducing the issue',
              'Developing ideas with facts and examples',
              'Descriptive and analytical articles',
              'Concluding with suggestions',
            ],
          },
          {
            name: 'Report Writing',
            subtopics: [
              'Heading, byline, place and date',
              'Reporting an event: what, when, where and who',
              'Newspaper report',
              'Report for a school magazine',
              'Sequencing details and quoting people',
            ],
          },
        ],
      },
      {
        name: 'Flamingo',
        chapters: [
          {
            name: 'The Last Lesson',
            subtopics: [
              'Setting: Alsace under Prussian rule',
              "Franz's change of heart",
              'M. Hamel and his farewell',
              'Language as identity and freedom',
              'Linguistic chauvinism',
              'Procrastination and regret',
            ],
          },
          {
            name: 'Lost Spring',
            subtopics: [
              'Saheb and the ragpickers of Seemapuri',
              'Mukesh and the bangle makers of Firozabad',
              'Poverty and the vicious circle of exploitation',
              'Child labour and lost childhood',
              "Mukesh's dream of becoming a motor mechanic",
              "The title and the writer's style",
            ],
          },
          {
            name: 'Deep Water',
            subtopics: [
              'Childhood fear of water',
              'The incident at the YMCA pool',
              'Overcoming fear with an instructor',
              'Testing himself at Lake Wentworth',
              'Fear of death and the will to live',
              'Narration and imagery',
            ],
          },
          {
            name: 'The Rattrap',
            subtopics: [
              "The peddler's philosophy of the rattrap",
              "The crofter's hospitality and the theft",
              "The ironmaster's mistake",
              "Edla Willmansson's kindness",
              'Redemption and the essential goodness of people',
              'The rattrap as a metaphor',
            ],
          },
          {
            name: 'Indigo',
            subtopics: [
              "Rajkumar Shukla and Gandhi's arrival in Champaran",
              'Sharecropping and the indigo planters',
              'Civil disobedience at Motihari',
              'The settlement and the refund to peasants',
              'Self-reliance and social reform',
              "Gandhi's leadership and methods",
            ],
          },
          {
            name: 'Poets and Pancakes',
            subtopics: [
              'Gemini Studios and the make-up department',
              'The office boy and Kothamangalam Subbu',
              'The legal adviser and the story department',
              'The visit of the Moral Re-Armament Army',
              'Stephen Spender and the baffled audience',
              'Humour and irony in the narrative',
            ],
          },
          {
            name: 'The Interview',
            subtopics: [
              'The interview as a form of journalism',
              'Views of celebrities on interviews',
              'Umberto Eco and the empty spaces of time',
              "Eco's non-fiction style as a scholar",
              'The success of The Name of the Rose',
            ],
          },
          {
            name: 'Going Places',
            subtopics: [
              "Sophie's dreams and her family",
              'Jansie as the voice of reality',
              'Hero worship of Danny Casey',
              'The imagined meeting by the canal',
              'Fantasy versus reality in adolescence',
              'Sibling bond with Geoff',
            ],
          },
          {
            name: 'My Mother at Sixty-Six',
            subtopics: [
              'The drive to Cochin airport',
              "The ageing mother's ashen face",
              'Contrast with the sprinting trees and merry children',
              'Fear of separation and loss',
              'Similes and imagery',
              'The parting smile',
            ],
          },
          {
            name: 'Keeping Quiet',
            subtopics: [
              'Counting to twelve and keeping still',
              'Introspection and togetherness',
              'The futility of war and harm to nature',
              'Stillness is not inactivity or death',
              'The earth as a lesson in life',
              'Imagery and symbolism',
            ],
          },
          {
            name: 'A Thing of Beauty',
            subtopics: [
              'A thing of beauty is a joy for ever',
              'Beauty as a bond with the earth',
              'Beauty against despondence and gloom',
              'Objects of beauty in nature',
              'The endless fountain of immortal drink',
              'Imagery and figures of speech',
            ],
          },
          {
            name: 'A Roadside Stand',
            subtopics: [
              'The roadside stand and its owners',
              'Indifference of city travellers',
              'Exploitation by the greedy good-doers',
              "The poet's empathy and its limits",
              'The rural-urban divide',
              'Tone, irony and imagery',
            ],
          },
          {
            name: "Aunt Jennifer's Tigers",
            subtopics: [
              'The tigers on the panel',
              "Aunt Jennifer's fear and oppression in marriage",
              "The weight of Uncle's wedding band",
              'Art as escape and protest',
              'Contrast between the tigers and the aunt',
              'Symbolism and imagery',
            ],
          },
        ],
      },
      {
        name: 'Vistas',
        chapters: [
          {
            name: 'The Third Level',
            subtopics: [
              'Charley and the third level at Grand Central',
              'Escape from the insecurities of modern life',
              'Galesburg in 1894',
              "Sam's letter and the first-day cover",
              'Reality and fantasy',
              'The role of the psychiatrist',
            ],
          },
          {
            name: 'The Tiger King',
            subtopics: [
              "The prophecy about the Maharaja's death",
              'The killing of ninety-nine tigers',
              'Arrogance and abuse of power',
              'The hundredth tiger',
              'Death by the wooden tiger',
              'Satire and irony',
            ],
          },
          {
            name: 'Journey to the End of the Earth',
            subtopics: [
              'The voyage to Antarctica on the Akademik Shokalskiy',
              'Gondwana and the geological history of the earth',
              "Antarctica as a record of the earth's past",
              'Climate change and global warming',
              'The Students on Ice programme',
              'Phytoplankton and the balance of nature',
            ],
          },
          {
            name: 'The Enemy',
            subtopics: [
              'Dr Sadao and the wounded American sailor',
              'Duty as a doctor versus loyalty to the nation',
              "Hana's compassion and the servants' reaction",
              "The General's self-interest",
              "Sadao's help in the prisoner's escape",
              'Humanity above enmity',
            ],
          },
          {
            name: 'On the Face of It',
            subtopics: [
              'Derry and his burnt face',
              'Mr Lamb and his garden without a gate',
              'Loneliness and isolation of the disabled',
              "Mr Lamb's philosophy of life",
              'Acceptance and self-pity',
              "Derry's return and the ending",
            ],
          },
          {
            name: 'Memories of Childhood',
            subtopics: [
              'The Cutting of My Long Hair by Zitkala-Sa',
              'Cultural oppression at the Carlisle school',
              'We Too Are Human Beings by Bama',
              'Untouchability and caste discrimination',
              'Education as a way to resist',
              'Identity of marginalised communities',
            ],
          },
        ],
      },
    ],
  },
  // ─────────────────────────────── History (027) ───────────────────────────────
  {
    name: 'History',
    units: [
      {
        name: 'Themes in Indian History Part I',
        chapters: [
          {
            name: 'Bricks, Beads and Bones',
            subtopics: [
              'Harappan subsistence strategies and agricultural technologies',
              'Mohenjodaro: a planned urban centre',
              'Burials, luxuries and social differences',
              'Craft production and procuring materials',
              'Seals, script and weights',
              'Ancient authority and the end of the civilisation',
              'Discovering the Harappan civilisation and interpreting finds',
            ],
          },
          {
            name: 'Kings, Farmers and Towns',
            subtopics: [
              'Mahajanapadas and the rise of Magadha',
              'The Mauryan empire and its administration',
              'New notions of kingship: chiefs in the south and divine kings',
              'Agriculture, rural society and land grants',
              'Towns, trade and coins',
              'Prinsep and the deciphering of Brahmi and Kharosthi',
              'Inscriptional evidence and its limitations',
            ],
          },
          {
            name: 'Kinship, Caste and Class',
            subtopics: [
              'The critical edition of the Mahabharata',
              'Patriliny, rules of marriage and the gotra of women',
              'Varna, jati and social mobility',
              'Beyond the four varnas: integration and subordination',
              'Access to property by gender and varna',
              'Explaining social differences: a social contract',
              'Handling texts: language, authors and a dynamic text',
            ],
          },
          {
            name: 'Thinkers, Beliefs and Buildings',
            subtopics: [
              'Sacrifices and debates in early religious thought',
              'Mahavira and the message of Jainism',
              'The Buddha: his teachings and followers',
              'Stupas: why and how they were built',
              'Sanchi and Amaravati: discovering stupas',
              'Sculpture: stories in stone and symbols of worship',
              'Mahayana Buddhism, Puranic Hinduism and early temples',
            ],
          },
        ],
      },
      {
        name: 'Themes in Indian History Part II',
        chapters: [
          {
            name: 'Through the Eyes of Travellers',
            subtopics: [
              'Al-Biruni and the Kitab-ul-Hind',
              "Ibn Battuta's Rihla",
              'Francois Bernier: comparing East and West',
              "Al-Biruni's description of the caste system",
              'Ibn Battuta on Indian cities and the postal system',
              'Bernier on landownership and a complex social reality',
              'Women: slaves, sati and labourers',
            ],
          },
          {
            name: 'Bhakti-Sufi Traditions',
            subtopics: [
              'A mosaic of religious beliefs and the integration of cults',
              'Alvars and Nayanars of Tamil Nadu',
              'The Virashaiva tradition of Karnataka',
              'Islamic traditions and the growth of Sufism',
              'The Chishtis: khanqah, ziyarat, qawwali and the state',
              'Kabir, Guru Nanak and Mirabai',
              'Sources for reconstructing religious traditions',
            ],
          },
          {
            name: 'An Imperial Capital: Vijayanagara',
            subtopics: [
              'The discovery of Hampi',
              'Rayas, nayakas and sultans',
              'Kings, traders and the decline of the empire',
              'Water resources, fortifications and the urban core',
              'The royal centre and the mahanavami dibba',
              'The sacred centre: gopurams and mandapas',
              'Plotting palaces, temples and bazaars',
            ],
          },
          {
            name: 'Peasants, Zamindars and the State',
            subtopics: [
              'Peasants, their lands, irrigation and crops',
              'The village community: caste, panchayats and artisans',
              'Women in agrarian society',
              'Forests and tribes',
              'The zamindars',
              'Land revenue system and the flow of silver',
              "The Ain-i Akbari of Abu'l Fazl",
            ],
          },
        ],
      },
      {
        name: 'Themes in Indian History Part III',
        chapters: [
          {
            name: 'Colonialism and the Countryside',
            subtopics: [
              'Permanent Settlement and the zamindars of Bengal',
              'Why zamindars defaulted and the rise of the jotedars',
              'The Fifth Report',
              'The Paharias of the Rajmahal hills',
              'The Santhals: pioneer settlers',
              'Revenue, debt and the cotton boom in the Deccan',
              'The Deccan riots and the Deccan Riots Commission',
            ],
          },
          {
            name: 'Rebels and the Raj',
            subtopics: [
              'How the mutinies began and spread',
              'Leaders, followers, rumours and prophecies',
              'Awadh in revolt',
              'What the rebels wanted: a vision of unity',
              'Repression of the revolt',
              'British images of the revolt',
              'Nationalist imageries of 1857',
            ],
          },
          {
            name: 'Mahatma Gandhi and the Nationalist Movement',
            subtopics: [
              'A leader announces himself: Banaras and Champaran',
              'Non-cooperation and the making of a popular movement',
              "Gandhi as a people's leader",
              'The Salt Satyagraha and the Round Table Conferences',
              'Quit India',
              'The last heroic days',
              'Knowing Gandhi: letters, photographs, police reports, newspapers',
            ],
          },
          {
            name: 'Framing the Constitution',
            subtopics: [
              'A tumultuous time and the making of the Constituent Assembly',
              'The dominant voices of the Assembly',
              'The Objectives Resolution and the will of the people',
              'Defining rights: separate electorates and minorities',
              'Rights of the depressed classes',
              'The powers of the state: centre and provinces',
              'The language of the nation',
            ],
          },
        ],
      },
    ],
  },
  // ─────────────────────────────── Political Science (028) ───────────────────────────────
  {
    name: 'Political Science',
    units: [
      {
        name: 'Contemporary World Politics',
        chapters: [
          {
            name: 'The End of Bipolarity',
            subtopics: [
              'The Soviet system',
              'Gorbachev and the disintegration of the Soviet Union',
              'Causes and consequences of the disintegration',
              'Shock therapy and its consequences',
              'New entities: Russia, the Balkans and Central Asia',
              'India and the post-communist countries',
              'The Arab Spring',
            ],
          },
          {
            name: 'Contemporary Centres of Power',
            subtopics: [
              'The European Union',
              'ASEAN',
              'Rise of China as an economic power',
              'India-China relations',
              'Japan and South Korea as emerging powers',
              'BRICS and its expansion',
              'Russia and India as centres of power',
            ],
          },
          {
            name: 'Contemporary South Asia',
            subtopics: [
              'Military and democracy in Pakistan and Bangladesh',
              'Monarchy and democracy in Nepal',
              'Ethnic conflict and democracy in Sri Lanka',
              'India-Pakistan conflicts',
              'India and its other neighbours',
              'Peace and cooperation: SAARC and SAFTA',
              'The US and China in South Asia',
            ],
          },
          {
            name: 'International Organisations',
            subtopics: [
              'Meaning, importance and future of international organisations',
              'Evolution of the UN and its principal organs',
              'Reform of the UN: structures, processes and jurisdiction',
              'India and the reform of the UN',
              'Key agencies: IMF, World Bank and WTO',
              'ILO, IAEA, UNESCO and UNICEF',
              'NGOs: Amnesty International and Human Rights Watch',
            ],
          },
          {
            name: 'Security in the Contemporary World',
            subtopics: [
              'Meaning and types of security',
              'Traditional notions: external and internal security',
              'Traditional security and cooperation: arms control',
              'Non-traditional notions of security',
              'New sources of threats: terrorism, poverty and epidemics',
              'Cooperative security',
              "India's security strategy",
            ],
          },
          {
            name: 'Environment and Natural Resources',
            subtopics: [
              'Environmental concerns in global politics',
              'Protection of the global commons',
              'Common but differentiated responsibilities',
              "India's stand on environmental issues",
              'Environmental movements',
              'Resource geopolitics',
              'Rights of indigenous peoples',
            ],
          },
          {
            name: 'Globalisation',
            subtopics: [
              'Concept of globalisation',
              'Causes of globalisation',
              'Political, economic and cultural consequences',
              'India and globalisation',
              'Resistance to globalisation',
              'India and resistance to globalisation',
            ],
          },
        ],
      },
      {
        name: 'Politics in India since Independence',
        chapters: [
          {
            name: 'Challenges of Nation Building',
            subtopics: [
              'Three challenges for the new nation',
              'Partition: displacement and rehabilitation',
              'Consequences of Partition',
              "Integration of princely states: the government's approach",
              'Hyderabad and Manipur',
              'Sardar Patel and national integration',
              'Reorganisation of states',
            ],
          },
          {
            name: 'Era of One-Party Dominance',
            subtopics: [
              'The challenge of building democracy',
              'Congress dominance in the first three general elections',
              'Nature of Congress dominance',
              'Congress as a social and ideological coalition',
              'Tolerance and management of factions',
              'Emergence of opposition parties',
            ],
          },
          {
            name: 'Politics of Planned Development',
            subtopics: [
              'Political contestation and ideas of development',
              'Planning and the Planning Commission',
              'The First Five Year Plan',
              'Rapid industrialisation',
              'NITI Aayog',
              'National Development Council',
            ],
          },
          {
            name: "India's External Relations",
            subtopics: [
              "Non-alignment: Nehru's role and distance from the two camps",
              'Afro-Asian unity',
              'Peace and conflict with China: the war of 1962',
              'War and peace with Pakistan',
              'The Bangladesh war of 1971',
              "India's nuclear policy",
              'India and European Union relations',
            ],
          },
          {
            name: 'Challenges to and Restoration of the Congress System',
            subtopics: [
              'Political succession from Nehru to Shastri',
              'From Shastri to Indira Gandhi',
              'The fourth general election of 1967 and non-Congressism',
              'Coalitions and defections',
              'Split in the Congress: Indira versus the Syndicate',
              'The presidential election of 1969',
              'The 1971 election and restoration of the Congress',
            ],
          },
          {
            name: 'The Crisis of Democratic Order',
            subtopics: [
              'Economic context and the Gujarat and Bihar movements',
              'Conflict with the judiciary',
              'Declaration of Emergency: crisis and response',
              'Consequences and lessons of the Emergency',
              'The 1977 elections, the Janata government and its legacy',
              'Ideas of Jayaprakash Narayan, Lohia and Deendayal Upadhyaya',
              'Three democratic upsurges',
            ],
          },
          {
            name: 'Regional Aspirations',
            subtopics: [
              'Region and the nation: the Indian approach and areas of tension',
              'Jammu and Kashmir: roots of the problem and politics since 1948',
              'Insurgency in Kashmir and the reorganisation of 2019',
              'Punjab: political context, violence and the road to peace',
              'The Northeast: autonomy and secessionist movements',
              'Movements against outsiders and the Assam movement',
            ],
          },
          {
            name: 'Recent Developments in Indian Politics',
            subtopics: [
              'Context of the 1990s',
              'Era of coalitions and alliance politics',
              'Political rise of the backward classes: Mandal and after',
              'Communalism, secularism and democracy: the Ayodhya issue',
              'Emergence of a new consensus',
              'Lok Sabha elections since 2004 and NDA III, IV and V',
              'Development and governance schemes',
            ],
          },
        ],
      },
    ],
  },
];
