import type { SeedSubject } from '../curriculum';

/**
 * ICSE · Class 10 — every subject but Mathematics (../curriculum.ts), for the
 * 2026-27 session: the ICSE Year 2027 examination.
 *
 * Written from CISCE's own "Regulations and Syllabuses – ICSE 2027" (published
 * February 2025), and only its CLASS X part — each of these syllabuses spans
 * Classes IX and X, and the Class IX half is not repeated here:
 *
 *   - Physics          Science (52) Paper 1  cisce.org/wp-content/uploads/2025/03/10.-Physics.pdf
 *   - Chemistry        Science (52) Paper 2  cisce.org/wp-content/uploads/2025/03/11.-Chemistry.pdf
 *   - Biology          Science (52) Paper 3  cisce.org/wp-content/uploads/2025/03/12.-Biology.pdf
 *   - Computer Science Computer Applications (86)
 *                                            cisce.org/wp-content/uploads/2025/03/18.-Computer-Applications.pdf
 *   - AI               Robotics and Artificial Intelligence (66)
 *                                            cisce.org/wp-content/uploads/2025/03/1.-ICSE_Robotics-AI-.docx.pdf
 *
 * The first four are listed on cisce.org/regulations-and-syllabus-icse-2027/,
 * the last on cisce.org/vocational-subjects-icse-2027/.
 *
 * UNITS are the syllabus's numbered topics ("1. Force, Work, Power and Energy").
 * CHAPTERS are named as Class 10 ICSE textbooks title them ("Machines",
 * "Refraction through a Lens"), which is what a teacher and a student call
 * them. SUB-TOPICS are the content points the syllabus lists, at the grain one
 * exam question tests. Practical work and internal assessment are left out.
 *
 * Judgement calls, each where the syllabus allows more than one reading:
 *
 *   - ICSE has no subject called Computer Science at this level. Computer
 *     Applications is the one a Class 10 school timetables, so it is written
 *     under that name. Its Class X syllabus opens with "1. Revision of Class IX
 *     Syllabus" and names nine Class IX topics as examinable in Class X; that
 *     unit is kept, its chapters drawn from the Class IX text, because the
 *     board paper asks questions on them. Class IX's "Computing and Ethics" is
 *     not on that list and is not here.
 *   - Arrays is one topic in the syllabus and one chapter in the textbooks, but
 *     its single-dimensional, sorting and searching, and double-dimensional
 *     parts are three different things to be asked, so it is three chapters.
 *   - Organic Chemistry is one textbook chapter carrying seven syllabus
 *     sections; it is split along those sections (structure and isomerism,
 *     homologous series and nomenclature, hydrocarbons, alcohols, carboxylic
 *     acids) so each sub-topic stays one concept.
 *   - Biology's Pollution is split the same way: the types and sources the
 *     syllabus lists under (i), then wastes (ii) with effects and control (iii).
 *   - Sense organs are listed under the nervous system in the syllabus and are a
 *     chapter of their own in the textbooks; they follow the textbooks.
 *   - Opening and closing of stomata is listed under both transpiration and
 *     photosynthesis; it is written once, under Transpiration.
 *   - AI is CISCE's ICSE Robotics and Artificial Intelligence, offered among
 *     its vocational subjects. It is the whole subject — Part I Robotics and
 *     Part II Artificial Intelligence — because that is the paper set; its
 *     numbering restarts in each part, so its eight units are the two parts'
 *     topics in order.
 *
 * Science is not written here: it is derived from Physics, Chemistry and
 * Biology in ./index.ts, which puts every chapter of each side by side under
 * one unit — so a chapter name is never repeated within any of the three.
 */
export const ICSE_TEN: SeedSubject[] = [
  // ─────────────────────────────── Physics · Science Paper 1 ───────────────────────────────
  {
    name: 'Physics',
    units: [
      {
        name: 'Force, Work, Power and Energy',
        chapters: [
          {
            name: 'Force',
            subtopics: [
              'Translational and rotational motion',
              'Moment of a force and its units',
              'Clockwise and anticlockwise moments',
              'Conditions of equilibrium',
              'Principle of moments',
              'Centre of gravity',
              'Uniform circular motion and centripetal force',
            ],
          },
          {
            name: 'Work, Energy and Power',
            subtopics: [
              'Work done by a force',
              'Units of work and energy',
              'Power and its units',
              'Potential energy',
              'Kinetic energy and its forms',
              'Different forms of energy and their conversion',
              'Conservation of mechanical energy',
            ],
          },
          {
            name: 'Machines',
            subtopics: [
              'Machines as force multipliers',
              'Mechanical advantage and velocity ratio',
              'Efficiency and its relation to MA and VR',
              'Classes of levers',
              'Levers in the human body',
              'Single fixed and single movable pulleys',
              'Block and tackle system',
            ],
          },
        ],
      },
      {
        name: 'Light',
        chapters: [
          {
            name: 'Refraction of Light at Plane Surfaces',
            subtopics: [
              'Laws of refraction',
              'Refractive index and speed of light',
              'Refraction through a glass block and lateral displacement',
              'Real and apparent depth',
              'Refraction through a triangular prism',
              'Critical angle and total internal reflection',
              'Total internal reflection in prisms',
            ],
          },
          {
            name: 'Refraction through a Lens',
            subtopics: [
              'Converging and diverging lenses',
              'Principal rays and ray diagrams',
              'Images formed by a convex lens',
              'Images formed by a concave lens',
              'Lens formula and sign convention',
              'Power of a lens',
              'Magnifying glass and applications of lenses',
            ],
          },
          {
            name: 'Spectrum',
            subtopics: [
              'Deviation and dispersion by a prism',
              'Visible spectrum of white light',
              'Electromagnetic spectrum',
              'Properties of electromagnetic radiations',
              'Infrared and ultraviolet radiations',
              'Scattering of light',
            ],
          },
        ],
      },
      {
        name: 'Sound',
        chapters: [
          {
            name: 'Sound',
            subtopics: [
              'Echoes and conditions for their formation',
              'Uses of echoes and SONAR',
              'Natural and damped vibrations',
              'Forced vibrations and resonance',
              'Loudness, intensity and noise pollution',
              'Pitch and frequency',
              'Quality of sound and waveform',
            ],
          },
        ],
      },
      {
        name: 'Electricity and Magnetism',
        chapters: [
          {
            name: 'Current Electricity',
            subtopics: [
              'Charge, current and potential difference',
              "Ohm's law",
              'Ohmic and non-ohmic conductors',
              'Factors affecting resistance and resistivity',
              'Electromotive force and internal resistance',
              'Resistances in series',
              'Resistances in parallel',
            ],
          },
          {
            name: 'Electrical Power and Household Circuits',
            subtopics: [
              'Electrical energy and power',
              'Commercial unit of electrical energy',
              'Power rating and household consumption',
              'Ring main system and power distribution',
              'Fuse, MCB and two-way switches',
              'Earthing and three-pin plugs',
              'Colour coding of wires and safety precautions',
            ],
          },
          {
            name: 'Electromagnetism',
            subtopics: [
              "Oersted's experiment",
              'Magnetic field of a straight wire and a loop',
              'Electromagnets and permanent magnets',
              "Fleming's left hand rule and the DC motor",
              "Electromagnetic induction and Fleming's right hand rule",
              'AC generator and advantages of AC over DC',
              'Step-up and step-down transformers',
            ],
          },
        ],
      },
      {
        name: 'Heat',
        chapters: [
          {
            name: 'Calorimetry',
            subtopics: [
              'Heat and temperature',
              'Heat capacity and specific heat capacity',
              'Principle of method of mixtures',
              'High specific heat capacity of water',
              'Change of state and heating curve of water',
              'Specific latent heat of fusion',
              'Natural phenomena involving latent heat of fusion',
            ],
          },
        ],
      },
      {
        name: 'Modern Physics',
        chapters: [
          {
            name: 'Radioactivity',
            subtopics: [
              'Structure of the nucleus',
              'Radioactivity as spontaneous disintegration',
              'Alpha, beta and gamma radiations',
              'Changes in the nucleus in alpha and beta decay',
              'Uses of radioisotopes',
              'Harmful effects, safety and background radiation',
              'Nuclear fission and fusion',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Chemistry · Science Paper 2 ───────────────────────────────
  {
    name: 'Chemistry',
    units: [
      {
        name: 'Periodic Properties and Variations of Properties',
        chapters: [
          {
            name: 'Periodic Table, Periodic Properties and Variations of Properties',
            subtopics: [
              'Periodicity on the basis of atomic number',
              'Atomic size',
              'Metallic and non-metallic character',
              'Ionisation potential',
              'Electron affinity',
              'Electronegativity',
              'Alkali metals and halogens',
            ],
          },
        ],
      },
      {
        name: 'Chemical Bonding',
        chapters: [
          {
            name: 'Chemical Bonding',
            subtopics: [
              'Electrovalent bonding and electron dot structures',
              'Properties of electrovalent compounds',
              'Non-polar covalent bonding',
              'Polar covalent bonding',
              'Properties of covalent compounds',
              'Electrovalent and covalent compounds compared',
              'Coordinate bonding, hydronium and ammonium ions',
            ],
          },
        ],
      },
      {
        name: 'Study of Acids, Bases and Salts',
        chapters: [
          {
            name: 'Acids, Bases and Salts',
            subtopics: [
              'Acids, bases and alkalis',
              'Ionisation of acids, bases and salts',
              'Indicators and the pH scale',
              'Normal, acid, basic and complex salts',
              'Action of dilute acids on salts',
              'Preparation of salts by direct combination and displacement',
              'Preparation of salts by precipitation and neutralisation',
            ],
          },
        ],
      },
      {
        name: 'Analytical Chemistry',
        chapters: [
          {
            name: 'Analytical Chemistry',
            subtopics: [
              'Colour of salts and their solutions',
              'Action of sodium hydroxide on salt solutions',
              'Action of ammonium hydroxide on salt solutions',
              'Special reactions of copper and ammonium salts',
              'Action of caustic alkalis on aluminium, zinc and lead',
              'Amphoteric oxides and hydroxides',
            ],
          },
        ],
      },
      {
        name: 'Mole Concept and Stoichiometry',
        chapters: [
          {
            name: 'Mole Concept and Stoichiometry',
            subtopics: [
              "Gay-Lussac's law of combining volumes",
              "Avogadro's law and atomicity of gases",
              "Mole and Avogadro's number",
              'Molar volume at STP',
              'Vapour density and relative molecular mass',
              'Empirical and molecular formulae',
              'Calculations based on chemical equations',
            ],
          },
        ],
      },
      {
        name: 'Electrolysis',
        chapters: [
          {
            name: 'Electrolysis',
            subtopics: [
              'Electrolytes and non-electrolytes',
              'Strong and weak electrolytes',
              'Electrodes, ions and oxidation-reduction',
              'Selective discharge of ions',
              'Electrolysis of molten lead bromide',
              'Electrolysis of acidified water and copper sulphate',
              'Electroplating and electrorefining of copper',
            ],
          },
        ],
      },
      {
        name: 'Metallurgy',
        chapters: [
          {
            name: 'Metallurgy',
            subtopics: [
              'Minerals and ores',
              'Concentration of ores',
              'Roasting and calcination',
              'Reduction of metallic oxides',
              "Purification of bauxite by Baeyer's process",
              'Extraction of aluminium by the Hall-Heroult process',
              'Alloys and amalgams',
            ],
          },
        ],
      },
      {
        name: 'Study of Compounds',
        chapters: [
          {
            name: 'Hydrogen Chloride',
            subtopics: [
              'Laboratory preparation of hydrogen chloride',
              'Density and solubility of hydrogen chloride',
              'Preparation of hydrochloric acid without back suction',
              'Reaction with ammonia and acidic properties',
              'Aqua regia',
              'Precipitation with silver nitrate and lead nitrate',
              'Tests for hydrogen chloride and hydrochloric acid',
            ],
          },
          {
            name: 'Ammonia',
            subtopics: [
              'Laboratory preparation of ammonia',
              'Ammonia from nitrides and ammonium salts',
              "Manufacture of ammonia by Haber's process",
              'Density and solubility of ammonia',
              'Oxidation of ammonia by oxygen, metal oxides and chlorine',
              'Reactions of ammonia with acids and salt solutions',
              'Uses of ammonia and tests for it',
            ],
          },
          {
            name: 'Nitric Acid',
            subtopics: [
              'Laboratory preparation of nitric acid',
              "Manufacture of nitric acid by Ostwald's process",
              'Nitric acid as an oxidising agent',
              'Acidic properties of dilute nitric acid',
              'Test for nitric acid',
            ],
          },
          {
            name: 'Sulphuric Acid',
            subtopics: [
              'Manufacture of sulphuric acid by the contact process',
              'Acidic properties of dilute sulphuric acid',
              'Sulphuric acid as a dibasic acid',
              'Concentrated sulphuric acid as an oxidising agent',
              'Concentrated sulphuric acid as a dehydrating agent',
              'Non-volatile nature of sulphuric acid',
              'Tests for sulphuric acid',
            ],
          },
        ],
      },
      {
        name: 'Organic Chemistry',
        chapters: [
          {
            name: 'Structure of Organic Compounds',
            subtopics: [
              'Tetravalency and catenation of carbon',
              'Single, double and triple bonds',
              'Straight, branched and cyclic chains',
              'Structural formulae of hydrocarbons',
              'Chain and position isomerism',
            ],
          },
          {
            name: 'Homologous Series and Nomenclature',
            subtopics: [
              'Characteristics of a homologous series',
              'Alkane, alkene and alkyne series',
              'Functional groups',
              'Longest chain and lowest number rules',
              'Trivial and IUPAC names',
            ],
          },
          {
            name: 'Hydrocarbons',
            subtopics: [
              'Alkanes and their general formula',
              'Preparation of methane and ethane',
              'Combustion and substitution reactions of alkanes',
              'Preparation of ethene',
              'Preparation of ethyne',
              'Addition reactions of alkenes and alkynes',
              'Uses of methane, ethane, ethene and ethyne',
            ],
          },
          {
            name: 'Alcohols',
            subtopics: [
              'Preparation of ethanol from an alkyl halide',
              'Physical properties of ethanol',
              'Chemical properties of ethanol',
              'Denatured and spurious alcohol',
              'Uses of ethanol',
            ],
          },
          {
            name: 'Carboxylic Acids',
            subtopics: [
              'Structure of acetic acid',
              'Physical properties and glacial acetic acid',
              'Chemical properties of acetic acid',
              'Esterification',
              'Uses of acetic acid',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Biology · Science Paper 3 ───────────────────────────────
  {
    name: 'Biology',
    units: [
      {
        name: 'Basic Biology',
        chapters: [
          {
            name: 'Cell Cycle, Cell Division and Structure of Chromosomes',
            subtopics: [
              'Interphase and mitotic phase',
              'Stages of mitosis',
              'Meiosis as reduction division',
              'Homologous chromosomes and crossing over',
              'Mitosis and meiosis compared',
              'Chromatin, chromatids and centromere',
              'Genes and the structure of DNA',
            ],
          },
          {
            name: 'Genetics',
            subtopics: [
              'Genes, alleles and dominance',
              'Genotype, phenotype, mutation and variation',
              "Mendel's laws of inheritance",
              'Monohybrid cross',
              'Dihybrid cross',
              'Sex determination in human beings',
              'Sex-linked inheritance of haemophilia and colour blindness',
            ],
          },
        ],
      },
      {
        name: 'Plant Physiology',
        chapters: [
          {
            name: 'Absorption by Roots',
            subtopics: [
              'Imbibition, diffusion and osmosis',
              'Osmotic pressure, turgidity and flaccidity',
              'Plasmolysis and deplasmolysis',
              'Root hair and absorption of water and minerals',
              'Active and passive transport',
              'Root pressure',
              'Ascent of sap and transpirational pull',
            ],
          },
          {
            name: 'Transpiration',
            subtopics: [
              'Process and significance of transpiration',
              'Opening and closing of stomata',
              'Factors affecting the rate of transpiration',
              'Experiments on transpiration',
              "Ganong's potometer and its limitations",
              'Adaptations to reduce transpiration',
              'Guttation and bleeding',
            ],
          },
          {
            name: 'Photosynthesis',
            subtopics: [
              'Process and significance of photosynthesis',
              'Chloroplast and the sites of light and dark reactions',
              'Light reaction or photochemical phase',
              'Dark reaction or biosynthetic phase',
              'Adaptations in plants for photosynthesis',
              'Experiments on factors essential for photosynthesis',
              'Carbon cycle',
            ],
          },
          {
            name: 'Chemical Coordination in Plants',
            subtopics: [
              'Auxins',
              'Gibberellins and cytokinins',
              'Abscisic acid and ethylene',
              'Phototropism and geotropism',
              'Hydrotropism, thigmotropism and chemotropism',
            ],
          },
        ],
      },
      {
        name: 'Human Anatomy and Physiology',
        chapters: [
          {
            name: 'Circulatory System',
            subtopics: [
              'Composition and functions of blood',
              'Blood coagulation',
              'Tissue fluid, lymph and lymphatic organs',
              'Structure and working of the heart',
              'Double circulation, pulse and blood pressure',
              'Blood vessels and the hepatic portal system',
              'ABO blood groups and Rh factor',
            ],
          },
          {
            name: 'Excretory System',
            subtopics: [
              'Excretory organs of the human body',
              'Parts of the urinary system',
              'Structure of the kidney',
              'Structure of a nephron',
              'Ultrafiltration in the Malpighian capsule',
              'Selective reabsorption and tubular secretion',
            ],
          },
          {
            name: 'Nervous System',
            subtopics: [
              'Structure of a neuron',
              'Parts of the brain and their functions',
              'Spinal cord and grey and white matter',
              'Peripheral and autonomic nervous systems',
              'Voluntary and involuntary actions',
              'Reflex arc',
              'Natural and acquired reflexes',
            ],
          },
          {
            name: 'Sense Organs',
            subtopics: [
              'Structure and functions of the eye',
              'Stereoscopic vision, adaptation and accommodation',
              'Defects of the eye and their correction',
              'Structure and functions of the ear',
              'Perception of sound',
              'Role of the ear in balance',
            ],
          },
          {
            name: 'Endocrine System',
            subtopics: [
              'Endocrine and exocrine glands',
              'Insulin and glucagon from the pancreas',
              'Thyroxine from the thyroid',
              'Hormones of the adrenal gland',
              'Hormones of the pituitary gland',
              'Hyposecretion and hypersecretion of hormones',
              'Feedback mechanism of TSH',
            ],
          },
          {
            name: 'Reproductive System',
            subtopics: [
              'Male and female reproductive organs',
              'Secondary sexual characters and sex hormones',
              'Structure of sperm and egg',
              'Fertilisation, implantation, gestation and parturition',
              'Placenta, foetal membranes and amniotic fluid',
              'Menstrual cycle',
              'Identical and fraternal twins',
            ],
          },
        ],
      },
      {
        name: 'Population',
        chapters: [
          {
            name: 'Population',
            subtopics: [
              'Causes of rapid population growth',
              'Demography and population density',
              'Birth rate, death rate and growth rate',
              'Problems of population explosion',
              'Population control and surgical methods',
            ],
          },
        ],
      },
      {
        name: 'Human Evolution',
        chapters: [
          {
            name: 'Human Evolution',
            subtopics: [
              'Australopithecus and Homo habilis',
              'Homo erectus and Neanderthal man',
              'Cro-Magnon man and modern man',
              'Physical trends in human evolution',
              "Lamarck's theory of inheritance of acquired characters",
              'Use and disuse of organs',
              "Darwin's theory of natural selection",
            ],
          },
        ],
      },
      {
        name: 'Pollution',
        chapters: [
          {
            name: 'Types and Sources of Pollution',
            subtopics: [
              'Air pollution',
              'Water pollution',
              'Thermal pollution',
              'Soil pollution',
              'Biomedical waste',
              'Radiation pollution',
              'Noise pollution',
            ],
          },
          {
            name: 'Effects and Control of Pollution',
            subtopics: [
              'Biodegradable and non-biodegradable wastes',
              'Greenhouse effect and global warming',
              'Acid rain',
              'Ozone layer depletion',
              'Measures to control pollution',
              'Swachh Bharat Abhiyan',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Computer Science · Computer Applications (86) ───────────────────────────────
  {
    name: 'Computer Science',
    units: [
      {
        name: 'Revision of Class IX Syllabus',
        chapters: [
          {
            name: 'Object Oriented Programming Concepts',
            subtopics: [
              'Procedure-oriented and object-oriented programming',
              'Data abstraction and encapsulation',
              'Inheritance and polymorphism',
              'Java applets and applications',
              'Java compilation process and the JVM',
              'Features of Java',
            ],
          },
          {
            name: 'Elementary Concept of Objects and Classes',
            subtopics: [
              'Objects as models of real-world entities',
              'State and behaviour of objects',
              'Class as a blueprint for objects',
              'Message passing between objects',
              'Class as a user-defined data type',
            ],
          },
          {
            name: 'Values and Data Types',
            subtopics: [
              'Character set, ASCII and Unicode',
              'Escape sequences',
              'Tokens and their types',
              'Constants and variables',
              'Primitive and non-primitive data types',
              'Implicit and explicit type conversion',
            ],
          },
          {
            name: 'Operators in Java',
            subtopics: [
              'Unary, binary and ternary operators',
              'Arithmetic, relational and logical operators',
              'Assignment and shorthand operators',
              'Prefix and postfix increment and decrement',
              'Precedence and associativity of operators',
              'Counters and accumulators',
              'The new and dot operators',
            ],
          },
          {
            name: 'Input in Java',
            subtopics: [
              'Input through initialisation and parameters',
              'Packages in Java',
              'Input with the Scanner class',
              'Syntax, runtime and logical errors',
              'Single-line and multiline comments',
            ],
          },
          {
            name: 'Mathematical Library Methods',
            subtopics: [
              'Math class in the java.lang package',
              'Power and root methods',
              'Rounding methods',
              'Absolute value, maximum and minimum',
              'Random numbers with Math.random',
              'Java expressions using Math methods',
            ],
          },
          {
            name: 'Conditional Constructs in Java',
            subtopics: [
              'If and if-else statements',
              'If-else-if ladder',
              'Nested if statements',
              'Switch-case and the break statement',
              'Fall through in switch-case',
              'Menu-driven programs',
              'Terminating a program with System.exit(0)',
            ],
          },
          {
            name: 'Iterative Constructs in Java',
            subtopics: [
              'Entry-controlled for and while loops',
              'Exit-controlled do-while loop',
              'Finite, infinite and delay loops',
              'Loops with multiple counter variables',
              'Break and continue statements',
              'Inter-conversion of for, while and do-while loops',
            ],
          },
          {
            name: 'Nested for Loops',
            subtopics: [
              'Structure of nested for loops',
              'Break and continue in nested loops',
              'Rectangular patterns',
              'Right-angled triangle patterns',
              'Series involving a single variable',
            ],
          },
        ],
      },
      {
        name: 'Class as the Basis of All Computation',
        chapters: [
          {
            name: 'Class as the Basis of All Computation',
            subtopics: [
              'Objects encapsulating state and behaviour',
              'Member variables and member methods',
              'Class as an abstraction for a set of objects',
              'Class as an object factory',
              'Primitive and composite data types',
              'Objects as instances of a class',
            ],
          },
        ],
      },
      {
        name: 'User-Defined Methods',
        chapters: [
          {
            name: 'User-Defined Methods',
            subtopics: [
              'Method definition, prototype and signature',
              'Calling methods and returning values',
              'Actual and formal parameters',
              'Call by value and call by reference',
              'Static and non-static methods',
              'Pure and impure methods',
              'Method overloading',
            ],
          },
        ],
      },
      {
        name: 'Constructors',
        chapters: [
          {
            name: 'Constructors',
            subtopics: [
              'Definition and characteristics of constructors',
              'Default constructor',
              'Parameterised constructor',
              'Constructor overloading',
              'Constructors and methods compared',
            ],
          },
        ],
      },
      {
        name: 'Library Classes',
        chapters: [
          {
            name: 'Library Classes',
            subtopics: [
              'Class as a user-defined composite type',
              'Wrapper classes',
              'Autoboxing and unboxing',
              'Converting strings to numbers',
              'Testing characters with Character methods',
              'Converting the case of characters',
            ],
          },
        ],
      },
      {
        name: 'Encapsulation',
        chapters: [
          {
            name: 'Encapsulation',
            subtopics: [
              'Private, protected and public access specifiers',
              'Visibility rules of access specifiers',
              'Scope of variables',
              'Class and instance variables',
              'Argument and local variables',
            ],
          },
        ],
      },
      {
        name: 'Arrays',
        chapters: [
          {
            name: 'Single Dimensional Arrays',
            subtopics: [
              'Definition and types of arrays',
              'Declaring and initialising an array',
              'Accepting and accessing array elements',
              'Finding the length of an array',
              'Array as a composite type',
            ],
          },
          {
            name: 'Sorting and Searching',
            subtopics: ['Selection sort', 'Bubble sort', 'Linear search', 'Binary search'],
          },
          {
            name: 'Double Dimensional Arrays',
            subtopics: [
              'Declaring and initialising a double dimensional array',
              'Accepting and displaying elements in matrix form',
              'Sum of row and column elements',
              'Sum of left and right diagonal elements',
            ],
          },
        ],
      },
      {
        name: 'String Handling',
        chapters: [
          {
            name: 'String Handling',
            subtopics: [
              'String class and string arrays',
              'Extracting characters and finding positions',
              'Case conversion and trimming',
              'Comparing strings',
              'Joining, extracting and replacing substrings',
              'Converting values to strings with valueOf',
              'Sorting and searching string arrays',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── AI · Robotics and Artificial Intelligence (66) ───────────────────────────────
  {
    name: 'AI',
    units: [
      // Part I: Robotics
      {
        name: 'New Age Robotic Systems',
        chapters: [
          {
            name: 'Types of Robots',
            subtopics: [
              'Warehouse and assistant robots',
              'Smart homes, schools and mobility',
              'Autonomous cars and drones',
              'Robots in medicine and healthcare',
              'Relevance of new age robotic systems',
            ],
          },
          {
            name: 'Machines and Robots',
            subtopics: [
              'Sensing and acting continuously in a robot',
              'Difference between a machine and a robot',
              'Identifying machines and robots',
            ],
          },
          {
            name: 'Cobots',
            subtopics: [
              'Meaning of cobots',
              'Humans in the loop and multi-robot systems',
              'Cobots and robots compared',
              'Importance of cobots',
              'Progress from robots to cobots',
            ],
          },
        ],
      },
      {
        name: 'Components of Robots as a System',
        chapters: [
          {
            name: 'Gears',
            subtopics: [
              'Use of gears in robots',
              'Principles of gears',
              'Types of gears',
              'Gear ratio',
            ],
          },
          {
            name: 'Sensors in Robotics',
            subtopics: [
              'Types of sensors by application',
              'Internal sensors',
              'External sensors',
              'Functions of sensors',
            ],
          },
          {
            name: 'Actuators',
            subtopics: [
              'Meaning and applications of actuators',
              'Linear actuators',
              'Rotary actuators',
            ],
          },
          {
            name: 'Controller for a Robotic System',
            subtopics: [
              'Control systems in daily life',
              'Meaning, functions and working of control systems',
              'Manual and automatic control systems',
              'Block diagram of a feedback control system',
            ],
          },
          {
            name: 'Integrating Sensors, Actuators and Controller',
            subtopics: [
              'Measuring angular position with a position sensor',
              'Driving a revolute joint with a motor',
              'Controlling a robotic arm through feedback',
            ],
          },
        ],
      },
      {
        name: 'Visualization, Design and Creation of Components',
        chapters: [
          {
            name: 'Mechanical Design with Tinkercad',
            subtopics: [
              'Visualising and designing robot components',
              'Revolute and prismatic joints',
              'RR mechanism',
              'Visualising the motion of components',
            ],
          },
        ],
      },
      {
        name: 'Integrating Robots as a System',
        chapters: [
          {
            name: 'Building Simple Robotic Systems',
            subtopics: [
              'Simple robotic systems in Tinkercad',
              'RR mechanism as a system',
              'Single board computer coding',
              'Four-wheeled mobile robot',
            ],
          },
        ],
      },
      // Part II: Artificial Intelligence
      {
        name: 'Decision Making in Machines and Computers',
        chapters: [
          {
            name: 'Automated and Autonomous Systems',
            subtopics: [
              'Automated and autonomous systems compared',
              'Deterministic systems',
              'Probabilistic systems',
            ],
          },
          {
            name: 'Decision Making',
            subtopics: [
              'Subjective decision making by humans',
              'Objective decision making by machines',
              'Object classification by humans and machines',
            ],
          },
          {
            name: 'Machine Learning',
            subtopics: [
              'Meaning of machine learning',
              'Role of data and information',
              'Steps in machine learning',
              'Programming and algorithms in teaching machines',
            ],
          },
        ],
      },
      {
        name: 'Machine Intelligence and Cybersecurity in Computing',
        chapters: [
          {
            name: 'Machine Intelligence',
            subtopics: [
              'Human and machine intelligence compared',
              'Turing test',
              'Connecting human and machine intelligence',
            ],
          },
          {
            name: 'Cybersecurity',
            subtopics: [
              'Unauthorised use of hardware',
              'Theft of software and disputed rights to products',
              'Computer fraud, hacking and data theft',
              'Sabotage by viruses',
              'Reliability of output and false claims for computers',
              'Degradation of work',
            ],
          },
        ],
      },
      {
        name: 'Components of AI Project Framework',
        chapters: [
          {
            name: 'Problem Scoping',
            subtopics: [
              'Factors affecting a problem',
              'The 4 Ws: who, what, where and why',
              'Defining the goal of a project',
              'Problem statement',
            ],
          },
          {
            name: 'Data Acquisition',
            subtopics: [
              'Types of data and data features',
              'Data sources and the Kaggle platform',
              'Training and testing data',
              'System maps',
            ],
          },
          {
            name: 'Data Exploration',
            subtopics: ['Bar graphs and histograms', 'Line graphs', 'Scatter plots', 'Pie charts'],
          },
          {
            name: 'Modelling and Evaluation',
            subtopics: [
              'Prediction with linear regression',
              'Rule-based approach',
              'Learning-based approach',
              'Supervised learning',
              'Unsupervised learning',
            ],
          },
        ],
      },
      {
        name: 'Introduction to Data and Programming with Python',
        chapters: [
          {
            name: 'Modules and Packages',
            subtopics: [
              'Modules, packages and libraries',
              'Importing libraries',
              'NumPy and SciPy',
              'Pandas',
              'Matplotlib',
            ],
          },
          {
            name: 'Lists and Tuples',
            subtopics: [
              'Creating and accessing lists',
              'Appending, inserting and extending lists',
              'Sorting and searching lists',
              'Creating and accessing tuples',
              'Deleting a tuple',
              'Converting between lists and tuples',
            ],
          },
          {
            name: 'Strings',
            subtopics: [
              'Creating and traversing strings',
              'Multiline strings and escape sequences',
              'Concatenation and string operators',
              'Case and character-test functions',
              'Searching and counting in strings',
              'Replacing and joining strings',
              'String slicing',
            ],
          },
        ],
      },
    ],
  },
];
