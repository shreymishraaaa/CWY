import type { SeedSubject } from '../curriculum';

/**
 * CBSE · Class 10 — Science, AI and Computer Science (Mathematics is in
 * ../curriculum.ts), for the 2026-27 session: the board examination of 2027.
 *
 * Written from CBSE's own 2026-27 documents, listed on
 * cbseacademic.nic.in/curriculum_2027.html (Secondary Curriculum Part 1, Class X):
 *
 *   - Science          Science (086), Class X 2026-27
 *                      cbseacademic.nic.in/web_material/CurriculumMain27/SecPart1/Science_SecP1_2026-27.pdf
 *                      with NCERT's Science textbook for Class X, Reprint 2026-27
 *                      ncert.nic.in/textbook/pdf/jesc1ps.pdf (contents), jesc101–jesc113.pdf
 *   - AI               Artificial Intelligence (417), Class X, session 2026-2027
 *                      cbseacademic.nic.in/web_material/Curriculum27/Sec/417-AI-X.pdf
 *                      and its Part A, Employability Skills, Class X, session 2026-2027
 *                      cbseacademic.nic.in/web_material/Curriculum27/Sec/EmployabilitySkills-X.pdf
 *   - Computer Science Computer Applications (165), Class X 2026-27
 *                      cbseacademic.nic.in/web_material/CurriculumMain27/SecPart1/Computer_Applications_SecP1X_2026-27.pdf
 *
 * UNITS are each syllabus's own top-level divisions, unnumbered. CHAPTERS are
 * the textbook's chapter titles where there is a textbook (NCERT for Science),
 * and the syllabus's own sub-units where there is not. SUB-TOPICS are the
 * content points the syllabus lists, or the textbook's section headings, at the
 * grain one exam question tests. Practicals, lab exercises, projects, viva,
 * portfolios and internal assessment are left out.
 *
 * Judgement calls, each a place this file is not a transcription:
 *
 *   - Science: CBSE 2026-27 keeps three topics in the syllabus but assesses
 *     them "only formatively", never in the year-end examination: Periodic
 *     Classification of Elements, Evolution, and the electric motor,
 *     electromagnetic induction and electric generator. None is in the
 *     rationalised NCERT textbook (CBSE encloses old NCERT pages as reading
 *     material) and the syllabus points them at the portfolio, so none is
 *     here. Its "Note for Teachers" names them loosely ("Heredity and
 *     Evolution", "Electric Effects of Electric Current"); the unit text is
 *     unambiguous that Heredity itself is examined.
 *   - Science: direct and alternating current are kept under Magnetic Effects
 *     of Electric Current although the rationalised chapter has no section on
 *     them, because the syllabus lists them as examined content. Atmospheric
 *     refraction is kept: it is in the textbook and was never deleted. The
 *     colour of the Sun at sunrise and sunset, which the syllabus excludes, is
 *     not a sub-topic.
 *   - AI: Part A is one unit, Employability Skills, each skill a chapter, named
 *     without the "-II" that only marks it the second year of a two-year
 *     course. Part B's Statistical Data and Advance Python are assessed through
 *     practicals only; they are here because every Part B unit is, with only
 *     their concepts (the Orange Data Mining walk-throughs and the program list
 *     are practical work). Computer Vision and NLP are printed in a theory half
 *     and a practical half; each is one chapter, keeping the concepts of both
 *     (the convolution operator and CNN sit in the practical half) and leaving
 *     out the no-code tool walk-throughs. The first two units split into
 *     chapters at their printed sub-units; the rest are one chapter each.
 *   - AI: unit names keep CBSE's spelling — "Advance Python", "Modeling" — as
 *     printed; "Advanced Concepts of Modeling in AI" is the course table's
 *     form (the detail heading says "Advance").
 *   - Computer Science: CBSE has no Computer Science at Class 10, so this is
 *     Computer Applications (165), the subject a Class 10 school timetables.
 *     It prescribes no textbook, so its chapters are the syllabus's own bullet
 *     points, grouped as Class 10 books title them. Frames appear only in the
 *     lab exercises, so they are not here.
 */
export const CBSE_TEN: SeedSubject[] = [
  // ─────────────────────────────── Science (086) ───────────────────────────────
  {
    name: 'Science',
    units: [
      {
        name: 'Chemical Substances - Nature and Behaviour',
        chapters: [
          {
            name: 'Chemical Reactions and Equations',
            subtopics: [
              'Writing and balancing chemical equations',
              'Combination reactions',
              'Decomposition reactions',
              'Displacement and double displacement reactions',
              'Exothermic and endothermic reactions',
              'Oxidation and reduction',
              'Corrosion and rancidity',
            ],
          },
          {
            name: 'Acids, Bases and Salts',
            subtopics: [
              'Acid-base indicators',
              'Reactions of acids and bases with metals and carbonates',
              'Neutralisation and reactions of metal and non-metal oxides',
              'Acids and bases in water solution',
              'pH scale and its importance in everyday life',
              'Family of salts and pH of salts',
              'Chemicals from common salt and water of crystallisation',
            ],
          },
          {
            name: 'Metals and Non-metals',
            subtopics: [
              'Physical properties of metals and non-metals',
              'Reactions of metals with oxygen, water and acids',
              'Reactivity series',
              'Formation and properties of ionic compounds',
              'Occurrence of metals and enrichment of ores',
              'Extraction and refining of metals',
              'Corrosion and its prevention',
            ],
          },
          {
            name: 'Carbon and Its Compounds',
            subtopics: [
              'Covalent bonding and the versatile nature of carbon',
              'Saturated and unsaturated hydrocarbons',
              'Functional groups and homologous series',
              'Nomenclature of carbon compounds',
              'Chemical properties of carbon compounds',
              'Ethanol and ethanoic acid',
              'Soaps and detergents',
            ],
          },
        ],
      },
      {
        name: 'World of Living',
        chapters: [
          {
            name: 'Life Processes',
            subtopics: [
              'Life processes in living beings',
              'Autotrophic nutrition and photosynthesis',
              'Heterotrophic nutrition and human digestion',
              'Respiration',
              'Transportation in human beings',
              'Transportation in plants',
              'Excretion in human beings and plants',
            ],
          },
          {
            name: 'Control and Coordination',
            subtopics: [
              'Nervous system and neurons',
              'Reflex action and reflex arc',
              'Human brain and voluntary and involuntary actions',
              'Immediate response to stimulus in plants',
              'Tropic movements in plants',
              'Plant hormones',
              'Hormones in animals',
            ],
          },
          {
            name: 'How Do Organisms Reproduce?',
            subtopics: [
              'DNA copying and the importance of variation',
              'Fission, fragmentation and regeneration',
              'Budding, vegetative propagation and spore formation',
              'Significance of sexual reproduction',
              'Sexual reproduction in flowering plants',
              'Reproduction in human beings',
              'Reproductive health and family planning',
            ],
          },
          {
            name: 'Heredity',
            subtopics: [
              'Accumulation of variation during reproduction',
              'Inherited traits',
              "Mendel's experiments and the monohybrid cross",
              'Dihybrid cross and independent inheritance',
              'How traits get expressed',
              'Sex determination',
            ],
          },
        ],
      },
      {
        name: 'Natural Phenomena',
        chapters: [
          {
            name: 'Light - Reflection and Refraction',
            subtopics: [
              'Laws of reflection and spherical mirrors',
              'Image formation by spherical mirrors and their uses',
              'Mirror formula, sign convention and magnification',
              'Refraction through a rectangular glass slab',
              'Laws of refraction and refractive index',
              'Image formation by spherical lenses',
              'Lens formula, magnification and power of a lens',
            ],
          },
          {
            name: 'The Human Eye and the Colourful World',
            subtopics: [
              'Structure and working of the human eye',
              'Power of accommodation',
              'Defects of vision and their correction',
              'Refraction of light through a prism',
              'Dispersion of white light by a prism',
              'Atmospheric refraction',
              'Scattering of light and the Tyndall effect',
            ],
          },
        ],
      },
      {
        name: 'Effects of Current',
        chapters: [
          {
            name: 'Electricity',
            subtopics: [
              'Electric current and circuit diagrams',
              'Electric potential and potential difference',
              "Ohm's law",
              'Factors affecting resistance and resistivity',
              'Resistors in series and parallel',
              'Heating effect of electric current',
              'Electric power and the kilowatt hour',
            ],
          },
          {
            name: 'Magnetic Effects of Electric Current',
            subtopics: [
              'Magnetic field and field lines',
              'Field due to a current in a straight conductor',
              'Right-hand thumb rule',
              'Field due to a circular loop and a solenoid',
              "Force on a conductor and Fleming's left-hand rule",
              'Direct and alternating current',
              'Domestic electric circuits',
            ],
          },
        ],
      },
      {
        name: 'Natural Resources',
        chapters: [
          {
            name: 'Our Environment',
            subtopics: [
              'Ecosystem and its components',
              'Food chains, food webs and trophic levels',
              'Flow of energy and the ten per cent law',
              'Biological magnification',
              'Ozone layer depletion',
              'Biodegradable and non-biodegradable substances',
              'Managing the garbage we produce',
            ],
          },
        ],
      },
    ],
  },

  // ───────────────────────────── Artificial Intelligence (417) ─────────────────────────────
  {
    name: 'AI',
    units: [
      {
        name: 'Employability Skills',
        chapters: [
          {
            name: 'Communication Skills',
            subtopics: [
              'Verbal, non-verbal and visual communication',
              'Communication cycle and importance of feedback',
              'Descriptive, specific and non-specific feedback',
              'Barriers to communication and how to overcome them',
              'Principles and 7 Cs of effective communication',
              'Sentences: phrases, kinds and parts of a sentence',
              'Parts of speech, articles and paragraph writing',
            ],
          },
          {
            name: 'Self-Management Skills',
            subtopics: [
              'Meaning and importance of stress management',
              'Stress management techniques',
              'Working independently',
              'Types of self-awareness',
              'Self-motivation and self-regulation',
            ],
          },
          {
            name: 'Information and Communication Technology Skills',
            subtopics: [
              'Classes of operating systems',
              'Menus, icons and the taskbar',
              'Files, file operations and directory structure',
              'Creating and managing files and folders',
              'Care and maintenance of computers',
              'Protecting computers against viruses',
            ],
          },
          {
            name: 'Entrepreneurial Skills',
            subtopics: [
              'Entrepreneurship and society',
              'Qualities and functions of an entrepreneur',
              'Role and importance of an entrepreneur',
              'Myths about entrepreneurship',
              'Entrepreneurship as a career option',
            ],
          },
          {
            name: 'Green Skills',
            subtopics: [
              'Meaning of sustainable development',
              'Importance of sustainable development',
              'Problems related to sustainable development',
            ],
          },
        ],
      },
      {
        name: 'Revisiting AI Project Cycle & Ethical Frameworks for AI',
        chapters: [
          {
            name: 'AI Project Cycle',
            subtopics: [
              'Problem scoping and the 4Ws problem canvas',
              'Data acquisition',
              'Data exploration and visualisation',
              'Modelling stage',
              'Evaluation stage',
              'Deployment stage',
            ],
          },
          {
            name: 'AI Domains',
            subtopics: [
              'Data science as a domain of AI',
              'Computer vision as a domain of AI',
              'Natural language processing as a domain of AI',
            ],
          },
          {
            name: 'Ethical Frameworks for AI',
            subtopics: [
              'Frameworks and ethical frameworks',
              'Need for ethical frameworks for AI',
              'Types of ethical frameworks',
              'Bioethics and its principles',
            ],
          },
        ],
      },
      {
        name: 'Advanced Concepts of Modeling in AI',
        chapters: [
          {
            name: 'AI, Machine Learning and Deep Learning',
            subtopics: [
              'How AI, ML and DL differ',
              'Data, features and labels',
              'Training data and testing data',
            ],
          },
          {
            name: 'Types of AI Models',
            subtopics: [
              'Rule-based and learning-based approaches',
              'Supervised learning',
              'Unsupervised learning',
              'Reinforcement learning',
              'Classification and regression models',
              'Clustering and association models',
              'Deep learning models: ANN and CNN',
            ],
          },
          {
            name: 'Artificial Neural Networks',
            subtopics: [
              'Neural networks and their layers',
              'Neurons, weights and bias',
              'How AI makes a decision',
            ],
          },
        ],
      },
      {
        name: 'Evaluating Models',
        chapters: [
          {
            name: 'Evaluating Models',
            subtopics: [
              'Need for model evaluation',
              'Train-test split',
              'Accuracy and error',
              'Classification and the confusion matrix',
              'Precision and recall',
              'F1 score and choosing a metric',
              'Ethical concerns in model evaluation',
            ],
          },
        ],
      },
      {
        name: 'Statistical Data',
        chapters: [
          {
            name: 'Statistical Data',
            subtopics: [
              'Statistical data and its applications',
              'No-code and low-code AI',
              'Code and no-code AI compared',
              'No-code AI tools',
              'Important concepts in statistics',
            ],
          },
        ],
      },
      {
        name: 'Computer Vision',
        chapters: [
          {
            name: 'Computer Vision',
            subtopics: [
              'Applications of computer vision',
              'Computer vision tasks',
              'Pixels, resolution and pixel values',
              'Grayscale and RGB images',
              'Image features',
              'Convolution operator and kernels',
              'Convolutional neural networks and their layers',
            ],
          },
        ],
      },
      {
        name: 'Natural Language Processing',
        chapters: [
          {
            name: 'Natural Language Processing',
            subtopics: [
              'Features of natural languages',
              'Applications of natural language processing',
              'Stages of natural language processing',
              'Chatbots: script bots and smart bots',
              'Text normalisation',
              'Bag of words model',
              'Term frequency and inverse document frequency (TF-IDF)',
            ],
          },
        ],
      },
      {
        name: 'Advance Python',
        chapters: [
          {
            name: 'Advance Python',
            subtopics: [
              'Jupyter Notebook and virtual environments',
              'Installing Python packages',
              'Variables and data types',
              'Operators',
              'Conditional statements and loops',
              'Lists and built-in functions',
              'Python libraries: NumPy, Pandas and Matplotlib',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────── Computer Science — Computer Applications (165) ───────────────────────
  {
    name: 'Computer Science',
    units: [
      {
        name: 'Networking',
        chapters: [
          {
            name: 'Internet and the World Wide Web',
            subtopics: [
              'World Wide Web, websites and web pages',
              'Web servers and web clients',
              'Web browsers',
              'Blogs and newsgroups',
              'Web addresses and e-mail addresses',
              'Downloading and uploading files',
            ],
          },
          {
            name: 'Internet Protocols',
            subtopics: [
              'TCP/IP',
              'HTTP and HTTPS',
              'SMTP and POP3 for e-mail',
              'Remote login with SSH and Telnet',
              'File transfer with FTP, SFTP and SCP',
            ],
          },
          {
            name: 'Internet Services',
            subtopics: [
              'Information retrieval',
              'Locating sites with search engines',
              'Finding people on the net',
              'Chat, e-mail and video conferencing',
              'E-learning and e-governance',
              'E-banking, e-shopping and e-reservation',
              'E-groups and social networking',
            ],
          },
          {
            name: 'Mobile Technologies',
            subtopics: [
              'Short message service (SMS)',
              'Multimedia messaging service (MMS)',
              'Mobile generations: 3G, 4G and 5G',
            ],
          },
        ],
      },
      {
        name: 'HTML',
        chapters: [
          {
            name: 'Introduction to HTML',
            subtopics: [
              'Creating and saving an HTML document',
              'Opening a web page in a browser',
              'Basic structure: html, head, title and body tags',
              'Attributes of the body tag',
              'Line breaks, horizontal rules and comments',
            ],
          },
          {
            name: 'Text Formatting and Lists',
            subtopics: [
              'Headings and paragraphs',
              'Bold, italics and underline',
              'Font tag and its attributes',
              'Superscript and subscript',
              'Ordered and unordered lists',
              'Description lists',
            ],
          },
          {
            name: 'Images, Audio and Video',
            subtopics: [
              'Inserting images with the img tag',
              'Image attributes: src, width, height and alt',
              'Embedding audio',
              'Embedding video',
            ],
          },
          {
            name: 'Tables',
            subtopics: [
              'Creating a table with table and tr tags',
              'Header and data cells: th and td',
              'Spanning cells with rowspan and colspan',
            ],
          },
          {
            name: 'Links',
            subtopics: [
              'Significance of linking',
              'Anchor element and the href attribute',
              'E-mail links with mailto',
              'Link targets',
            ],
          },
          {
            name: 'HTML Forms',
            subtopics: [
              'Text boxes and password fields',
              'Radio buttons and checkboxes',
              'Lists and combo boxes',
            ],
          },
          {
            name: 'Cascading Style Sheets',
            subtopics: [
              'Colour and background colour',
              'Border style and outline',
              'Margin, height and width',
              'Font family, style and size',
              'Alignment and float',
            ],
          },
        ],
      },
      {
        name: 'Cyber Ethics',
        chapters: [
          {
            name: 'Cyber Ethics',
            subtopics: [
              'Netiquettes',
              'Software licences and the open source movement',
              'Intellectual property rights',
              'Plagiarism and digital property rights',
              'Freedom of information and the digital divide',
              'Privacy and fraud in e-commerce',
              'Secure data transmission',
            ],
          },
        ],
      },
    ],
  },
];
