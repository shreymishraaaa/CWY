import type { SeedSubject } from '../curriculum';

/**
 * CBSE · Class 12 — every subject but Mathematics (../curriculum.ts), for the
 * 2026-27 session: the board examination of 2027.
 *
 * Written from CBSE's own Senior School Curriculum 2026-27, listed at
 * cbseacademic.nic.in/curriculum_2027.html, and only its CLASS XII part — each
 * of the academic documents spans Classes XI and XII:
 *
 *   - Physics (042)          cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/Physics_SecP2_2026-27.pdf
 *   - Chemistry (043)        cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/Chemistry_SecP2_2026-27.pdf
 *   - Biology (044)          cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/Biology_SecP2_2026-27.pdf
 *   - Computer Science (083) cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/Computer_Science_SecP2_2026-27.pdf
 *   - AI, Artificial Intelligence (843), a skill subject:
 *                            cbseacademic.nic.in/web_material/Curriculum27/SrSec/843-AI-XII.pdf
 *     and its Part A,        cbseacademic.nic.in/web_material/Curriculum27/SrSec/EmployabilitySkills_XII.pdf
 *
 * Chapter titles of the three sciences are checked against the contents pages
 * of NCERT's rationalised books, Reprint 2026-27 (ncert.nic.in/textbook/pdf/
 * leph1ps.pdf, leph2ps.pdf, lech1ps.pdf, lech2ps.pdf, lebo1ps.pdf).
 *
 * UNITS are the syllabus's own top-level divisions, unnumbered. CHAPTERS are
 * the NCERT chapter titles for the sciences, and what a teacher calls each part
 * of the syllabus elsewhere. SUB-TOPICS are the content points the syllabus
 * lists, read against the book's section headings, at the grain one exam
 * question tests. Practicals, projects, viva and internal assessment are left
 * out.
 *
 * Judgement calls, each where the documents allow more than one reading:
 *
 *   - Chemistry prints ten "units", each one NCERT chapter, with nothing above
 *     them. They are grouped as Physical, Inorganic and Organic Chemistry —
 *     NCERT's own division of the book (Part I is the first two, Part II the
 *     third) and the way a school splits the subject between teachers.
 *     Biomolecules is Part II's, so it sits under Organic Chemistry.
 *   - Topics the 2026-27 documents keep "in the syllabus but assessed only
 *     formatively" are left out: Chemistry's Surface Chemistry, Isolation of
 *     Elements, Polymers and Chemistry in Everyday Life, and Biology's
 *     Environmental Issues. None is in the board paper or the rationalised book.
 *   - Physics: Polarisation is still printed in NCERT's Wave Optics but is not
 *     in the 2026-27 syllabus, so it is not here. The AC generator is under
 *     Alternating Current, where CBSE lists it (NCERT prints it at the end of
 *     Electromagnetic Induction).
 *   - Biology's units are CBSE's names ("Biology and Human Welfare"); NCERT's
 *     book heads the same chapters "Biology in Human Welfare", "Biotechnology"
 *     and "Ecology". Chapter titles are NCERT's ("Human Health and Disease",
 *     "Biodiversity and Conservation") where CBSE words them slightly apart.
 *     Stem cell technology is CBSE's, not the book's, and is kept.
 *   - Computer Science lists bullets, not chapters. They are grouped as the
 *     NCERT book and teachers do (Functions, Exception Handling, File Handling,
 *     Stack; Computer Networks, Data Communication, Web Services; Database
 *     Concepts, SQL, the Python–SQL interface). "Revision of Python topics
 *     covered in Class XI" is the syllabus's first item and examined, so it is
 *     a chapter.
 *   - The class-level suffixes CBSE prints ("Programming – 2", "Python
 *     Programming – II", "Communication Skills – IV") are numbering across
 *     Classes XI and XII and are dropped; within Class 12 they name nothing.
 *   - AI is the whole skill subject: Part A Employability Skills as one unit,
 *     a chapter per skill, then each Part B unit as one chapter of the same
 *     name. Part B's Python Programming and AI with Orange Data Mining Tool are
 *     assessed in the practical examination only; they are kept because they
 *     are units of the syllabus. Sub-units marked "For Advanced Learners"
 *     (linear regression, OpenCV, Keras, the Gemini API) are never assessed and
 *     are left out.
 *
 * Science is not written here: it is derived from Physics, Chemistry and
 * Biology in ./index.ts, which puts every chapter of each side by side under
 * one unit — so a chapter name is never repeated within any of the three.
 */
export const CBSE_TWELVE: SeedSubject[] = [
  // ─────────────────────────────── Physics (042) ───────────────────────────────
  {
    name: 'Physics',
    units: [
      {
        name: 'Electrostatics',
        chapters: [
          {
            name: 'Electric Charges and Fields',
            subtopics: [
              'Electric charge and its conservation',
              "Coulomb's law",
              'Forces between multiple charges and superposition',
              'Electric field and electric field lines',
              'Electric dipole and torque in a uniform field',
              "Electric flux and Gauss's law",
              "Applications of Gauss's law",
            ],
          },
          {
            name: 'Electrostatic Potential and Capacitance',
            subtopics: [
              'Electric potential and potential difference',
              'Potential due to a point charge, a dipole and a system of charges',
              'Equipotential surfaces',
              'Potential energy of a system of charges and of a dipole',
              'Conductors, dielectrics and polarisation',
              'Capacitance and the parallel plate capacitor',
              'Combination of capacitors and energy stored',
            ],
          },
        ],
      },
      {
        name: 'Current Electricity',
        chapters: [
          {
            name: 'Current Electricity',
            subtopics: [
              'Electric current, drift velocity and mobility',
              "Ohm's law and V-I characteristics",
              'Resistivity and its temperature dependence',
              'Electrical energy and power',
              'EMF and internal resistance of a cell',
              'Cells in series and in parallel',
              "Kirchhoff's rules and the Wheatstone bridge",
            ],
          },
        ],
      },
      {
        name: 'Magnetic Effects of Current and Magnetism',
        chapters: [
          {
            name: 'Moving Charges and Magnetism',
            subtopics: [
              "Magnetic field and Oersted's experiment",
              'Biot-Savart law and the circular current loop',
              "Ampere's circuital law and the solenoid",
              'Motion of a charge in magnetic and electric fields',
              'Force on current-carrying conductors and the ampere',
              'Torque on a current loop and magnetic dipole moment',
              'Moving coil galvanometer, ammeter and voltmeter',
            ],
          },
          {
            name: 'Magnetism and Matter',
            subtopics: [
              'Bar magnet as an equivalent solenoid',
              'Field of a bar magnet and magnetic field lines',
              'Torque on a magnetic dipole in a uniform field',
              'Magnetisation and magnetic intensity',
              'Diamagnetic, paramagnetic and ferromagnetic substances',
              'Effect of temperature on magnetic properties',
            ],
          },
        ],
      },
      {
        name: 'Electromagnetic Induction and Alternating Currents',
        chapters: [
          {
            name: 'Electromagnetic Induction',
            subtopics: [
              'Magnetic flux and the experiments of Faraday and Henry',
              "Faraday's law of induction",
              "Lenz's law and conservation of energy",
              'Motional EMF',
              'Self-inductance',
              'Mutual inductance',
            ],
          },
          {
            name: 'Alternating Current',
            subtopics: [
              'Peak and RMS values of AC',
              'Phasors, inductive and capacitive reactance',
              'Series LCR circuit and impedance',
              'Resonance in a series LCR circuit',
              'Power in AC circuits, power factor and wattless current',
              'AC generator',
              'Transformer',
            ],
          },
        ],
      },
      {
        name: 'Electromagnetic Waves',
        chapters: [
          {
            name: 'Electromagnetic Waves',
            subtopics: [
              'Displacement current',
              'Sources and transverse nature of electromagnetic waves',
              'Electromagnetic spectrum',
              'Uses of electromagnetic waves',
            ],
          },
        ],
      },
      {
        name: 'Optics',
        chapters: [
          {
            name: 'Ray Optics and Optical Instruments',
            subtopics: [
              'Reflection by spherical mirrors and the mirror formula',
              'Refraction, total internal reflection and optical fibres',
              'Refraction at spherical surfaces',
              "Thin lens formula and lens maker's formula",
              'Power of a lens and combination of thin lenses',
              'Refraction through a prism',
              'Microscopes and astronomical telescopes',
            ],
          },
          {
            name: 'Wave Optics',
            subtopics: [
              'Wavefronts and Huygens principle',
              'Reflection and refraction using wavefronts',
              'Coherent sources and interference',
              "Young's double slit experiment and fringe width",
              'Diffraction at a single slit',
            ],
          },
        ],
      },
      {
        name: 'Dual Nature of Radiation and Matter',
        chapters: [
          {
            name: 'Dual Nature of Radiation and Matter',
            subtopics: [
              'Photoelectric effect: Hertz and Lenard',
              'Experimental study of the photoelectric effect',
              "Einstein's photoelectric equation",
              'Particle nature of light: the photon',
              'Wave nature of matter and the de Broglie relation',
            ],
          },
        ],
      },
      {
        name: 'Atoms and Nuclei',
        chapters: [
          {
            name: 'Atoms',
            subtopics: [
              'Alpha-particle scattering experiment',
              "Rutherford's nuclear model of the atom",
              'Bohr model of the hydrogen atom',
              'Radius, velocity and energy of an electron in the nth orbit',
              'Line spectra of the hydrogen atom',
            ],
          },
          {
            name: 'Nuclei',
            subtopics: [
              'Composition and size of the nucleus',
              'Nuclear force',
              'Mass-energy relation and mass defect',
              'Binding energy per nucleon',
              'Nuclear fission and fusion',
            ],
          },
        ],
      },
      {
        name: 'Electronic Devices',
        chapters: [
          {
            name: 'Semiconductor Electronics: Materials, Devices and Simple Circuits',
            subtopics: [
              'Energy bands in conductors, semiconductors and insulators',
              'Intrinsic semiconductors',
              'Extrinsic semiconductors: n-type and p-type',
              'Formation of a p-n junction',
              'Semiconductor diode in forward and reverse bias',
              'Junction diode as a rectifier',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Chemistry (043) ───────────────────────────────
  {
    name: 'Chemistry',
    units: [
      {
        name: 'Physical Chemistry',
        chapters: [
          {
            name: 'Solutions',
            subtopics: [
              'Types of solutions and expressing concentration',
              "Solubility and Henry's law",
              "Vapour pressure and Raoult's law",
              'Ideal and non-ideal solutions',
              'Elevation of boiling point and depression of freezing point',
              'Osmosis and osmotic pressure',
              "Abnormal molar masses and van't Hoff factor",
            ],
          },
          {
            name: 'Electrochemistry',
            subtopics: [
              'Galvanic cells and electrode potential',
              'Nernst equation, Gibbs energy and equilibrium constant',
              'Conductivity and molar conductivity',
              "Variation of molar conductivity and Kohlrausch's law",
              "Electrolysis and Faraday's laws",
              'Batteries and fuel cells',
              'Corrosion',
            ],
          },
          {
            name: 'Chemical Kinetics',
            subtopics: [
              'Rate of a chemical reaction',
              'Rate law, order and molecularity',
              'Integrated rate equation for zero order reactions',
              'First order reactions and half-life',
              'Temperature dependence and the Arrhenius equation',
              'Collision theory of chemical reactions',
            ],
          },
        ],
      },
      {
        name: 'Inorganic Chemistry',
        chapters: [
          {
            name: 'The d- and f-Block Elements',
            subtopics: [
              'Position and electronic configuration of d-block elements',
              'Atomic size, ionisation enthalpy and oxidation states',
              'Magnetic properties, colour and catalytic behaviour',
              'Potassium dichromate and potassium permanganate',
              'Lanthanoids and lanthanoid contraction',
              'Actinoids',
              'Applications of d- and f-block elements',
            ],
          },
          {
            name: 'Coordination Compounds',
            subtopics: [
              "Werner's theory of coordination compounds",
              'Ligands, coordination number and other key terms',
              'Nomenclature of coordination compounds',
              'Isomerism in coordination compounds',
              'Valence bond theory',
              'Crystal field theory',
              'Metal carbonyls and applications of complexes',
            ],
          },
        ],
      },
      {
        name: 'Organic Chemistry',
        chapters: [
          {
            name: 'Haloalkanes and Haloarenes',
            subtopics: [
              'Classification, nomenclature and the C-X bond',
              'Preparation of haloalkanes and haloarenes',
              'Nucleophilic substitution: SN1 and SN2',
              'Stereochemistry of substitution reactions',
              'Elimination reactions and reactions with metals',
              'Reactions of haloarenes',
              'Polyhalogen compounds',
            ],
          },
          {
            name: 'Alcohols, Phenols and Ethers',
            subtopics: [
              'Classification, nomenclature and structure',
              'Preparation of alcohols',
              'Preparation of phenols',
              'Acidity of alcohols and phenols',
              'Chemical reactions of alcohols and phenols',
              'Commercially important alcohols',
              'Preparation and reactions of ethers',
            ],
          },
          {
            name: 'Aldehydes, Ketones and Carboxylic Acids',
            subtopics: [
              'Nomenclature and structure of the carbonyl group',
              'Preparation of aldehydes and ketones',
              'Nucleophilic addition reactions',
              'Oxidation and reduction of aldehydes and ketones',
              'Aldol condensation and Cannizzaro reaction',
              'Preparation of carboxylic acids',
              'Acidity and reactions of carboxylic acids',
            ],
          },
          {
            name: 'Amines',
            subtopics: [
              'Structure, classification and nomenclature of amines',
              'Preparation of amines',
              'Basic character of amines',
              'Chemical reactions of amines',
              'Preparation of diazonium salts',
              'Reactions of diazonium salts and their use in synthesis',
            ],
          },
          {
            name: 'Biomolecules',
            subtopics: [
              'Classification of carbohydrates',
              'Glucose and fructose',
              'Disaccharides and polysaccharides',
              'Amino acids and the structure of proteins',
              'Enzymes and vitamins',
              'Nucleic acids',
              'Hormones',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Biology (044) ───────────────────────────────
  {
    name: 'Biology',
    units: [
      {
        name: 'Reproduction',
        chapters: [
          {
            name: 'Sexual Reproduction in Flowering Plants',
            subtopics: [
              'Stamen, microsporangium and pollen grain',
              'Pistil, megasporangium and embryo sac',
              'Pollination: types and agencies',
              'Outbreeding devices and pollen-pistil interaction',
              'Double fertilisation',
              'Development of endosperm, embryo, seed and fruit',
              'Apomixis, parthenocarpy and polyembryony',
            ],
          },
          {
            name: 'Human Reproduction',
            subtopics: [
              'Male reproductive system',
              'Female reproductive system',
              'Spermatogenesis and oogenesis',
              'Menstrual cycle',
              'Fertilisation and implantation',
              'Pregnancy and placenta formation',
              'Parturition and lactation',
            ],
          },
          {
            name: 'Reproductive Health',
            subtopics: [
              'Reproductive health problems and strategies',
              'Birth control and methods of contraception',
              'Medical termination of pregnancy',
              'Sexually transmitted infections',
              'Infertility and assisted reproductive technologies',
            ],
          },
        ],
      },
      {
        name: 'Genetics and Evolution',
        chapters: [
          {
            name: 'Principles of Inheritance and Variation',
            subtopics: [
              "Mendel's laws and monohybrid inheritance",
              'Incomplete dominance, co-dominance and multiple alleles',
              'Dihybrid cross and independent assortment',
              'Chromosomal theory, linkage and recombination',
              'Polygenic inheritance and pleiotropy',
              'Sex determination',
              'Mendelian and chromosomal disorders',
            ],
          },
          {
            name: 'Molecular Basis of Inheritance',
            subtopics: [
              'Structure of DNA and RNA, and DNA packaging',
              'Search for the genetic material',
              'DNA replication',
              'Transcription',
              'Genetic code and translation',
              'Regulation of gene expression: the lac operon',
              'Human genome project and DNA fingerprinting',
            ],
          },
          {
            name: 'Evolution',
            subtopics: [
              'Origin of life',
              'Evidences for evolution',
              'Adaptive radiation',
              "Darwin's theory and types of natural selection",
              'Mutation, gene flow and genetic drift',
              'Hardy-Weinberg principle',
              'Human evolution',
            ],
          },
        ],
      },
      {
        name: 'Biology and Human Welfare',
        chapters: [
          {
            name: 'Human Health and Disease',
            subtopics: [
              'Bacterial and viral diseases',
              'Protozoan, helminth and fungal diseases',
              'Innate and acquired immunity',
              'Vaccination and immunisation',
              'HIV and AIDS',
              'Cancer',
              'Drug and alcohol abuse',
            ],
          },
          {
            name: 'Microbes in Human Welfare',
            subtopics: [
              'Microbes in household products',
              'Microbes in industrial production',
              'Antibiotics and their judicious use',
              'Microbes in sewage treatment',
              'Microbes in biogas production',
              'Microbes as biocontrol agents',
              'Microbes as biofertilisers',
            ],
          },
        ],
      },
      {
        name: 'Biotechnology and its Applications',
        chapters: [
          {
            name: 'Biotechnology: Principles and Processes',
            subtopics: [
              'Principles of biotechnology',
              'Restriction enzymes and gel electrophoresis',
              'Cloning vectors',
              'Competent host and transformation',
              'Isolation of the genetic material',
              'Polymerase chain reaction',
              'Bioreactors and downstream processing',
            ],
          },
          {
            name: 'Biotechnology and its Applications',
            subtopics: [
              'Bt crops',
              'RNA interference for pest resistance',
              'Recombinant insulin and vaccines',
              'Gene therapy and stem cell technology',
              'Molecular diagnosis',
              'Transgenic animals',
              'Biosafety, biopiracy and patents',
            ],
          },
        ],
      },
      {
        name: 'Ecology and Environment',
        chapters: [
          {
            name: 'Organisms and Populations',
            subtopics: [
              'Population attributes and age pyramids',
              'Population growth and growth models',
              'Predation',
              'Competition',
              'Parasitism',
              'Commensalism and mutualism',
            ],
          },
          {
            name: 'Ecosystem',
            subtopics: [
              'Structure and function of an ecosystem',
              'Productivity',
              'Decomposition',
              'Energy flow and food chains',
              'Ecological pyramids',
            ],
          },
          {
            name: 'Biodiversity and Conservation',
            subtopics: [
              'Levels of biodiversity',
              'Species diversity on earth and in India',
              'Patterns of biodiversity',
              'Importance of biodiversity',
              'Loss of biodiversity and its causes',
              'In situ conservation and biodiversity hotspots',
              'Ex situ conservation',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Computer Science (083) ───────────────────────────────
  {
    name: 'Computer Science',
    units: [
      {
        name: 'Computational Thinking and Programming',
        chapters: [
          {
            name: 'Python Revision Tour',
            subtopics: [
              'Tokens, variables and data types',
              'Operators and expressions',
              'Conditional statements and loops',
              'Strings and string methods',
              'Lists and tuples',
              'Dictionaries',
            ],
          },
          {
            name: 'Functions',
            subtopics: [
              'Built-in, module and user-defined functions',
              'Creating user-defined functions',
              'Arguments and parameters',
              'Default and positional parameters',
              'Returning values from functions',
              'Flow of execution',
              'Scope of variables: global and local',
            ],
          },
          {
            name: 'Exception Handling',
            subtopics: [
              'Syntax errors and exceptions',
              'Built-in exceptions',
              'Handling exceptions with try and except',
              'The finally clause',
            ],
          },
          {
            name: 'File Handling',
            subtopics: [
              'Text, binary and CSV files, and file paths',
              'Opening and closing text files in different modes',
              'Reading and writing text files',
              'Random access with seek() and tell()',
              'Binary files with pickle: dump() and load()',
              'Searching, appending and updating binary files',
              'Reading and writing CSV files',
            ],
          },
          {
            name: 'Stack',
            subtopics: [
              'Stack as a data structure',
              'Push and pop operations',
              'Implementing a stack using a list',
            ],
          },
        ],
      },
      {
        name: 'Computer Networks',
        chapters: [
          {
            name: 'Computer Networks',
            subtopics: [
              'Evolution of networking: ARPANET, NSFNET and the internet',
              'Types of networks: PAN, LAN, MAN and WAN',
              'Network devices',
              'Network topologies: bus, star and tree',
            ],
          },
          {
            name: 'Data Communication',
            subtopics: [
              'Components of data communication',
              'Bandwidth and data transfer rate',
              'IP address',
              'Circuit switching and packet switching',
              'Wired transmission media',
              'Wireless transmission media',
              'Network protocols',
            ],
          },
          {
            name: 'Web Services',
            subtopics: [
              'World Wide Web',
              'HTML and XML',
              'Domain names and URLs',
              'Websites, web browsers and web servers',
              'Web hosting',
            ],
          },
        ],
      },
      {
        name: 'Database Management',
        chapters: [
          {
            name: 'Database Concepts',
            subtopics: [
              'Need for a database',
              'Relational data model: relations, attributes and tuples',
              'Domain, degree and cardinality',
              'Candidate, primary, alternate and foreign keys',
            ],
          },
          {
            name: 'Structured Query Language (SQL)',
            subtopics: [
              'DDL, DML, data types and constraints',
              'Creating, altering and dropping databases and tables',
              'Inserting, updating and deleting records',
              'SELECT with operators, aliases and DISTINCT',
              'WHERE with IN, BETWEEN, LIKE, IS NULL and ORDER BY',
              'Aggregate functions with GROUP BY and HAVING',
              'Cartesian product, equi-join and natural join',
            ],
          },
          {
            name: 'Interface of Python with an SQL Database',
            subtopics: [
              'Connecting Python to an SQL database',
              'Cursor, execute() and commit()',
              'Inserting, updating and deleting from Python',
              'Fetching with fetchone(), fetchall() and rowcount',
              'Parameterised queries with %s and format()',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── AI — Artificial Intelligence (843) ───────────────────────────────
  {
    name: 'AI',
    units: [
      {
        name: 'Employability Skills',
        chapters: [
          {
            name: 'Communication Skills',
            subtopics: [
              'Importance of active listening at the workplace',
              'Steps to active listening',
              'Sentences, phrases and kinds of sentences',
              'Parts of a sentence',
              'Parts of speech and articles',
              'Constructing a paragraph',
            ],
          },
          {
            name: 'Self-Management Skills',
            subtopics: [
              'Motives: needs and desires',
              'Sources of motivation and inspiration',
              'Personality and how it influences others',
              'Basic personality traits',
              'Common personality disorders',
            ],
          },
          {
            name: 'Information and Communication Technology Skills',
            subtopics: [
              'Spreadsheet applications and worksheets',
              'Entering, formatting, copying and moving cell data',
              'Sorting and filtering data',
              'Formulas and functions',
              'Protecting, printing and saving a spreadsheet',
              'Creating a presentation and working with slides',
              'Formatting text, images and slide layouts',
            ],
          },
          {
            name: 'Entrepreneurial Skills',
            subtopics: [
              'Barriers to becoming an entrepreneur',
              'Behavioural and entrepreneurial competencies',
              'Self-confidence, initiative and acting on opportunities',
              'Goal setting, risk taking and concern for quality',
              'Problem solving and creativity',
              'Systematic planning, efficiency and information seeking',
              'Persistence, negotiation and team building',
            ],
          },
          {
            name: 'Green Skills',
            subtopics: [
              'Green jobs in toxin-free homes, gardening and transport',
              'Green jobs in water conservation',
              'Green jobs in solar and wind power',
              'Green jobs in waste reduction and recycling',
              'Green jobs in tourism, construction and technology',
              'Green jobs in energy use and emission limits',
              'Green jobs in restoring ecosystems and climate adaptation',
            ],
          },
        ],
      },
      {
        name: 'Python Programming',
        chapters: [
          {
            name: 'Python Programming',
            subtopics: [
              'NumPy arrays and operations',
              'Pandas Series and DataFrames',
              'Importing and exporting CSV data with DataFrames',
              'Handling missing values',
            ],
          },
        ],
      },
      {
        name: 'Data Science Methodology: An Analytic Approach to Capstone Project',
        chapters: [
          {
            name: 'Data Science Methodology: An Analytic Approach to Capstone Project',
            subtopics: [
              'Business understanding and analytic approach',
              'Data requirements and data collection',
              'Data understanding and data preparation',
              'Modelling and evaluation',
              'Deployment and feedback',
              'Model validation techniques',
              'Model performance evaluation metrics',
            ],
          },
        ],
      },
      {
        name: 'Making Machines See',
        chapters: [
          {
            name: 'Making Machines See',
            subtopics: [
              'How machines see',
              'Working of computer vision',
              'The computer vision process',
              'Applications of computer vision',
              'Challenges of computer vision',
              'Future of computer vision',
            ],
          },
        ],
      },
      {
        name: 'AI with Orange Data Mining Tool',
        chapters: [
          {
            name: 'AI with Orange Data Mining Tool',
            subtopics: [
              'Data mining',
              'Orange data mining tool and its beneficiaries',
              'Getting started with Orange',
              'Components and default widget catalogue',
              'Data science with Orange',
              'Computer vision with Orange',
              'Natural language processing with Orange',
            ],
          },
        ],
      },
      {
        name: 'Introduction to Big Data and Data Analytics',
        chapters: [
          {
            name: 'Introduction to Big Data and Data Analytics',
            subtopics: [
              'Big data and its types',
              'Advantages and disadvantages of big data',
              'Characteristics of big data',
              'Big data analytics',
              'Working of big data analytics',
              'Mining data streams',
              'Future of big data analytics',
            ],
          },
        ],
      },
      {
        name: 'Understanding Neural Networks',
        chapters: [
          {
            name: 'Understanding Neural Networks',
            subtopics: [
              'Parts of a neural network',
              'Components of a neural network',
              'Working of a neural network',
              'Types of neural networks',
              'Future of neural networks and societal impact',
            ],
          },
        ],
      },
      {
        name: 'Generative AI',
        chapters: [
          {
            name: 'Generative AI',
            subtopics: [
              'Working of generative AI',
              'Generative and discriminative models',
              'Applications of generative AI',
              'Large language models',
              'Future of generative AI',
              'Ethical and social implications of generative AI',
            ],
          },
        ],
      },
      {
        name: 'Data Storytelling',
        chapters: [
          {
            name: 'Data Storytelling',
            subtopics: [
              'Storytelling and the elements of a story',
              'Data storytelling and why it is powerful',
              'Essential elements of data storytelling',
              "Narrative structure and Freytag's pyramid",
              'Types of data and visualisations',
              'Steps to create a story through data',
              'Ethics in data storytelling',
            ],
          },
        ],
      },
    ],
  },
];
