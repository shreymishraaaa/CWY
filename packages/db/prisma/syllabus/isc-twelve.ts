import type { SeedSubject } from '../curriculum';

/**
 * ISC (CISCE) · Class XII — Physics, Chemistry, Biology, Computer Science and
 * Artificial Intelligence, Paper I (theory) only. Stored as board=ICSE,
 * grade=TWELVE, beside the Mathematics tree in `curriculum.ts`.
 *
 * Session 2026-27, for the ISC Year 2027 examination. Every subject is taken
 * from the CLASS XII half of CISCE's own "ISC Year 2027" syllabus, listed on
 * https://cisce.org/regulations-and-syllabus-isc-2027/ :
 *   Physics (861)                  https://cisce.org/wp-content/uploads/2026/02/ISC-2027-Physics.pdf
 *   Chemistry (862)                https://cisce.org/wp-content/uploads/2025/04/19.-ISC-Chemistry-1.pdf
 *   Biology (863)                  https://cisce.org/wp-content/uploads/2025/04/20.-ISC-Biology.pdf
 *   Computer Science (868)         https://cisce.org/wp-content/uploads/2025/04/25.-ISC-Computer-Science.doc.pdf
 *   Artificial Intelligence (883)  https://cisce.org/wp-content/uploads/2025/04/36.-ISC-Artificial-Intelligence.pdf
 *
 * Units are the syllabus's numbered Class XII units, in its order. Chapters are
 * its named sub-sections — "(i) Electric Charges and Fields" — and a unit
 * printed without any is one chapter of the same name. Sub-topics are the
 * content points under each, grouped so one exam question tests one. Practical
 * work, project work and the practical file are left out.
 *
 * Judgement calls, each a place this file is not a transcription:
 * - Chemistry prints no (i)/(ii) sub-sections, so chapters follow its own
 *   sub-headings where it has them (Haloalkanes / Haloarenes; Alcohols /
 *   Phenols / Ethers; Aldehydes and Ketones / Carboxylic Acids; Amines /
 *   Cyanides and Isocyanides / Diazonium Salts; d-Block / f-Block). Solutions
 *   is split at its "(iii) Colligative properties", and Electrochemistry into
 *   cells and conductance, because neither fits seven sub-topics whole.
 *   Biomolecules stays one chapter: its vitamins and nucleic-acids parts are
 *   too small to stand alone. "d" and "f" stay lower case, as chemists write them.
 * - Computer Science numbers fourteen small topics under three sections, and
 *   the sections are the real division (the theory paper is set in Sections A,
 *   B and C). So the sections are the units, named from what they contain, and
 *   the topics their chapters; Boolean Algebra and Computer Hardware are split
 *   at their own (a)/(b) items, and Data Structures at its (a)/(b). Topic 3
 *   (algorithms implemented in the lab) is practical work and topic 4 is a
 *   heading for revising Class XI, so neither is a chapter.
 * - Artificial Intelligence: CISCE offers "Artificial Intelligence (883)" at
 *   ISC, so the 'AI' subject is its Class XII theory. Unit 2's title is
 *   shortened to fit 70 characters; its three paradigms are its chapters.
 *   Units 3 to 5 print one-line sub-sections, which are the sub-topics of a
 *   single chapter. Unit 5, "Introduction to Computer Vision (CV)", is named
 *   Computer Vision. CISCE's separate "Robotics (884)" is not included.
 * - Physics writes "Huygen's principle"; this file spells it Huygens'.
 */
export const ICSE_TWELVE: SeedSubject[] = [
  // ─────────────────────────────── Physics (861) ───────────────────────────────
  {
    name: 'Physics',
    units: [
      {
        name: 'Electrostatics',
        chapters: [
          {
            name: 'Electric Charges and Fields',
            subtopics: [
              'Quantisation and conservation of electric charge',
              "Coulomb's law and the superposition principle",
              'Electric field due to point charges and charge distributions',
              'Electric field lines and their properties',
              'Electric dipole and torque in a uniform field',
              "Electric flux and Gauss's theorem",
              "Applications of Gauss's theorem",
            ],
          },
          {
            name: 'Electrostatic Potential, Potential Energy and Capacitance',
            subtopics: [
              'Electric potential and potential difference',
              'Potential due to a point charge, a dipole and a system of charges',
              'Equipotential surfaces',
              'Electrostatic potential energy of charges and dipoles',
              'Capacitance and the parallel-plate capacitor',
              'Combination of capacitors and energy stored',
              'Dielectrics and polarisation',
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
              'Drift velocity, mobility and current density',
              "Ohm's law, resistivity and conductivity",
              'Temperature dependence of resistance',
              'Electrical energy and power',
              'Emf, internal resistance and combination of cells',
              "Kirchhoff's laws and the Wheatstone bridge",
              'Metre bridge and potentiometer',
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
              'Biot-Savart law and the field of a circular loop',
              "Ampere's circuital law: straight wire and solenoid",
              'Force on a moving charge and the Lorentz force',
              'Force on a current-carrying conductor and parallel wires',
              'Torque on a current loop in a magnetic field',
              'Moving coil galvanometer and its sensitivity',
              'Conversion of a galvanometer into an ammeter and voltmeter',
            ],
          },
          {
            name: 'Magnetism and Matter',
            subtopics: [
              'Current loop and revolving electron as magnetic dipoles',
              'Field of a bar magnet on its axial and equatorial lines',
              'Torque on a magnetic dipole in a uniform field',
              'Magnetic field lines and magnetic flux',
              'Diamagnetic, paramagnetic and ferromagnetic substances',
              'Electromagnets and permanent magnets',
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
              "Magnetic flux and Faraday's laws",
              "Lenz's law and conservation of energy",
              'Motional emf',
              'Eddy currents',
              'Self-induction and inductance of a solenoid',
              'Mutual induction and mutual inductance',
              'Transformer and transmission of power',
            ],
          },
          {
            name: 'Alternating Current',
            subtopics: [
              'Peak, mean and RMS values of alternating current',
              'AC through a resistor, an inductor and a capacitor',
              'Inductive and capacitive reactance',
              'Series LCR circuit and impedance',
              'Resonance and LC oscillations',
              'Power in AC circuits and wattless current',
              'AC generator',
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
              'Electromagnetic waves and their transverse nature',
              'The electromagnetic spectrum',
              'Sources, detection and uses of electromagnetic waves',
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
              'Spherical mirrors and the mirror formula',
              "Refraction at a plane surface and Snell's law",
              'Total internal reflection and optical fibres',
              'Refraction and dispersion through a prism',
              "Refraction at spherical surfaces and the lens maker's formula",
              'Thin lens formula, power and combination of lenses',
              'Microscopes and telescopes',
            ],
          },
          {
            name: 'Wave Optics',
            subtopics: [
              "Wavefronts and Huygens' principle",
              "Reflection and refraction by Huygens' principle",
              'Coherent sources and interference of light',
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
              "Photoelectric effect: Hertz's and Lenard's observations",
              "Einstein's photoelectric equation",
              'Threshold frequency, work function and stopping potential',
              'Photon momentum and the particle nature of light',
              'De Broglie hypothesis and matter waves',
              'Davisson-Germer experiment',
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
              "Alpha-particle scattering and Rutherford's model",
              'Distance of closest approach and nuclear size',
              "Bohr's model of the hydrogen atom",
              'Energy levels of the hydrogen atom',
              'Hydrogen spectrum and spectral series',
            ],
          },
          {
            name: 'Nuclei',
            subtopics: [
              'Composition and size of the nucleus',
              'Mass-energy relation and mass defect',
              'Binding energy per nucleon and its variation',
              'Nuclear fission and chain reaction',
              'Nuclear reactor',
              'Nuclear fusion and energy of the stars',
            ],
          },
        ],
      },
      {
        name: 'Electronic Devices',
        chapters: [
          {
            name: 'Semiconductor Electronics',
            subtopics: [
              'Energy bands in solids',
              'Conductors, insulators and semiconductors',
              'Intrinsic semiconductors, electrons and holes',
              'Doping: p-type and n-type semiconductors',
              'The p-n junction: depletion region and potential barrier',
            ],
          },
          {
            name: 'Semiconductor Diodes',
            subtopics: [
              'Forward and reverse bias and I-V characteristics',
              'Diode as a half-wave and full-wave rectifier',
              'LED, photodiode and solar cell',
              'Zener diode and its characteristics',
              'Zener diode as a voltage regulator',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Chemistry (862) ───────────────────────────────
  {
    name: 'Chemistry',
    units: [
      {
        name: 'Solutions',
        chapters: [
          {
            name: 'Solutions',
            subtopics: [
              'Expressing concentration of solutions',
              "Solubility of gases and Henry's law",
              "Raoult's law and ideal solutions",
              'Non-ideal solutions and azeotropic mixtures',
            ],
          },
          {
            name: 'Colligative Properties',
            subtopics: [
              'Relative lowering of vapour pressure',
              'Elevation of boiling point',
              'Depression of freezing point',
              'Osmosis and osmotic pressure',
              'Isotonic, hypotonic and hypertonic solutions',
              "Abnormal molecular mass and van't Hoff factor",
            ],
          },
        ],
      },
      {
        name: 'Electrochemistry',
        chapters: [
          {
            name: 'Electrochemical Cells',
            subtopics: [
              'Galvanic cells and cell notation',
              'Standard hydrogen electrode and electrode potential',
              'Electrochemical series and feasibility of reactions',
              'Nernst equation',
              'Cell emf, Gibbs energy and equilibrium constant',
              'Batteries and fuel cells',
              'Corrosion and its prevention',
            ],
          },
          {
            name: 'Conductance and Electrolysis',
            subtopics: [
              'Metallic and electrolytic conductance',
              'Specific conductance and cell constant',
              'Molar and equivalent conductance',
              'Variation of conductivity with concentration',
              "Kohlrausch's law and its applications",
              "Faraday's laws of electrolysis",
            ],
          },
        ],
      },
      {
        name: 'Chemical Kinetics',
        chapters: [
          {
            name: 'Chemical Kinetics',
            subtopics: [
              'Average and instantaneous rate of reaction',
              'Factors affecting rate of reaction',
              'Rate law, rate constant and order of reaction',
              'Molecularity and mechanism of a reaction',
              'Integrated rate equations and half-life',
              'Activation energy and collision theory',
              'Arrhenius equation and effect of temperature',
            ],
          },
        ],
      },
      {
        name: 'd- and f-Block Elements',
        chapters: [
          {
            name: 'd-Block Elements',
            subtopics: [
              'Electronic configuration of transition elements',
              'Metallic character, atomic radii and ionisation enthalpy',
              'Oxidation states and variable valency',
              'Coloured ions and magnetic properties',
              'Catalytic properties, complexes and alloy formation',
              'Potassium permanganate',
              'Potassium dichromate',
            ],
          },
          {
            name: 'f-Block Elements',
            subtopics: [
              'Electronic configuration and oxidation states of lanthanoids',
              'Lanthanoid contraction and its consequences',
              'Chemical reactivity of lanthanoids',
              'Actinoids and comparison with lanthanoids',
            ],
          },
        ],
      },
      {
        name: 'Coordination Compounds',
        chapters: [
          {
            name: 'Coordination Compounds',
            subtopics: [
              "Coordination compounds, double salts and Werner's theory",
              'Ligands, coordination number and oxidation state',
              'IUPAC nomenclature of coordination compounds',
              'Structural and stereoisomerism',
              'Valence bond theory of complexes',
              'Crystal field theory, colour and magnetism',
              'Stability and importance of coordination compounds',
            ],
          },
        ],
      },
      {
        name: 'Haloalkanes and Haloarenes',
        chapters: [
          {
            name: 'Haloalkanes',
            subtopics: [
              'Classification, nomenclature and nature of the C-X bond',
              'Preparation of haloalkanes',
              'Physical properties of haloalkanes',
              'Nucleophilic substitution: SN1 and SN2 mechanisms',
              "Elimination reactions and Saytzeff's rule",
              'Wurtz reaction and Grignard reagent',
              'Polyhalogen compounds and their environmental effects',
            ],
          },
          {
            name: 'Haloarenes',
            subtopics: [
              'Nature of the C-X bond in haloarenes',
              'Preparation of haloarenes',
              'Electrophilic substitution in haloarenes',
              'Nucleophilic substitution in haloarenes',
              'Wurtz-Fittig and Fittig reactions',
            ],
          },
        ],
      },
      {
        name: 'Alcohols, Phenols and Ethers',
        chapters: [
          {
            name: 'Alcohols',
            subtopics: [
              'Classification and nomenclature of alcohols',
              'Preparation of alcohols',
              'Manufacture of methanol and ethanol',
              'Acidic nature and chemical reactions of alcohols',
              'Mechanisms of esterification and dehydration',
              'Conversion of one alcohol into another',
              "Lucas' test for primary, secondary and tertiary alcohols",
            ],
          },
          {
            name: 'Phenols',
            subtopics: [
              'Classification and nomenclature of phenols',
              'Preparation and manufacture of phenol',
              'Acidic character of phenol',
              'Reactions of the hydroxyl group of phenol',
              'Electrophilic substitution in phenol',
              'Kolbe and Reimer-Tiemann reactions',
              'Tests for phenol',
            ],
          },
          {
            name: 'Ethers',
            subtopics: [
              'Structure and nomenclature of ethers',
              "Williamson's synthesis",
              'Chemical reactions of aliphatic ethers',
              'Anisole and electrophilic substitution in aryl ethers',
            ],
          },
        ],
      },
      {
        name: 'Aldehydes, Ketones and Carboxylic Acids',
        chapters: [
          {
            name: 'Aldehydes and Ketones',
            subtopics: [
              'Nomenclature and structure of the carbonyl group',
              'Preparation of aldehydes and ketones',
              'Nucleophilic addition reactions',
              'Oxidation, reduction and the iodoform reaction',
              'Aldol condensation and Cannizzaro reaction',
              'Benzaldehyde: preparation and reactions',
              'Tests to distinguish aldehydes and ketones',
            ],
          },
          {
            name: 'Carboxylic Acids',
            subtopics: [
              'Classification and nomenclature of carboxylic acids',
              'Preparation of carboxylic acids',
              'Acidic character and effect of substituents',
              'Reactions of the carboxyl group and acid derivatives',
              'Decarboxylation and the HVZ reaction',
              'Ring substitution in aromatic carboxylic acids',
              'Tests for formic, acetic and benzoic acids',
            ],
          },
        ],
      },
      {
        name: 'Organic Compounds Containing Nitrogen',
        chapters: [
          {
            name: 'Amines',
            subtopics: [
              'Classification, structure and nomenclature of amines',
              'Preparation of amines',
              'Basic character of amines',
              'Alkylation, acylation and carbylamine reaction',
              "Hinsberg's test for primary, secondary and tertiary amines",
              'Preparation and reactions of aniline',
              'Electrophilic substitution in aniline',
            ],
          },
          {
            name: 'Cyanides and Isocyanides',
            subtopics: [
              'Preparation of cyanides from alkyl halides',
              'Preparation of cyanides from amides',
              'Preparation of isocyanides',
            ],
          },
          {
            name: 'Diazonium Salts',
            subtopics: [
              'Preparation of diazonium salts from aniline',
              'Sandmeyer and Gattermann reactions',
              'Balz-Schiemann reaction and replacement of the diazo group',
              'Coupling reactions with phenol and aniline',
            ],
          },
        ],
      },
      {
        name: 'Biomolecules',
        chapters: [
          {
            name: 'Biomolecules',
            subtopics: [
              'Classification of carbohydrates and reducing sugars',
              'Structures of glucose and fructose',
              'Disaccharides and polysaccharides',
              'Amino acids, zwitter ions and isoelectric point',
              'Structure and denaturation of proteins',
              'Vitamins and deficiency diseases',
              'Nucleic acids: DNA and RNA',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Biology (863) ───────────────────────────────
  {
    name: 'Biology',
    units: [
      {
        name: 'Reproduction',
        chapters: [
          {
            name: 'Sexual Reproduction in Flowering Plants',
            subtopics: [
              'Microsporogenesis and the pollen grain',
              'Megasporogenesis and the female gametophyte',
              'Types of pollination and pollinating agents',
              'Outbreeding devices and pollen-pistil interaction',
              'Artificial hybridisation: emasculation and bagging',
              'Double fertilisation, endosperm and embryo',
              'Seeds, fruits, apomixis, polyembryony and parthenocarpy',
            ],
          },
          {
            name: 'Human Reproduction',
            subtopics: [
              'Male reproductive system',
              'Female reproductive system',
              'Spermatogenesis and oogenesis',
              'Menstrual cycle and its hormonal control',
              'Fertilisation and implantation',
              'Embryonic development and the placenta',
              'Parturition and lactation',
            ],
          },
          {
            name: 'Reproductive Health',
            subtopics: [
              'Reproductive health and its programmes',
              'Population explosion and methods of contraception',
              'Medical termination of pregnancy',
              'Amniocentesis',
              'Infertility and assisted reproductive technologies',
              'Sexually transmitted diseases and their prevention',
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
              "Mendel's laws: monohybrid and dihybrid crosses",
              'Incomplete dominance, co-dominance and multiple alleles',
              'Polygenic inheritance and pleiotropy',
              'Chromosomal theory, linkage and crossing over',
              'Sex determination and sex-linked inheritance',
              'Mutation and pedigree analysis',
              'Mendelian and chromosomal disorders in humans',
            ],
          },
          {
            name: 'Molecular Basis of Inheritance',
            subtopics: [
              'Search for the genetic material',
              'Structure of DNA and RNA and DNA packaging',
              'DNA replication',
              'Central dogma and transcription',
              'Genetic code and translation',
              'Regulation of gene expression: the lac operon',
              'Human Genome Project and DNA fingerprinting',
            ],
          },
          {
            name: 'Evolution',
            subtopics: [
              'Origin of life and the Miller-Urey experiment',
              'Evidences of evolution',
              'Darwinism and natural selection',
              'Modern synthetic theory: gene flow, drift and mutation',
              'Hardy-Weinberg principle',
              'Types of natural selection and adaptive radiation',
              'Human evolution',
            ],
          },
        ],
      },
      {
        name: 'Biology and Human Welfare',
        chapters: [
          {
            name: 'Human Health and Diseases',
            subtopics: [
              'Viral and bacterial diseases',
              'Protozoan, helminthic and fungal diseases',
              'Cancer: causes, diagnosis and treatment',
              'Innate and acquired immunity',
              'Antibodies, vaccination, allergies and autoimmunity',
              'AIDS and replication of HIV',
              'Drug and alcohol abuse',
            ],
          },
          {
            name: 'Microbes in Human Welfare',
            subtopics: [
              'Microbes in household products',
              'Microbes in industrial products',
              'Microbes in sewage treatment',
              'Microbes in biogas production',
              'Microbes as biocontrol agents',
              'Microbes as biofertilisers',
            ],
          },
        ],
      },
      {
        name: 'Biotechnology and Its Applications',
        chapters: [
          {
            name: 'Biotechnology: Principles and Processes',
            subtopics: [
              'Principles of biotechnology and recombinant DNA',
              'Isolation of DNA and gel electrophoresis',
              'Restriction enzymes and DNA ligase',
              'Cloning vectors',
              'Transfer of recombinant DNA and selection of recombinants',
              'Gene amplification by PCR',
              'Bioreactors and downstream processing',
            ],
          },
          {
            name: 'Biotechnology and Its Applications',
            subtopics: [
              'Micropropagation, somatic hybridisation and GM crops',
              'Bt crops and RNA interference',
              'Genetically engineered insulin and vaccines',
              'Stem cell technology and gene therapy',
              'Molecular diagnosis',
              'Transgenic animals',
              'Biosafety, biopiracy and biopatents',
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
              'Population density, natality and mortality',
              'Exponential and logistic growth models',
              'Life history variation and reproductive fitness',
              "Competition and Gause's principle",
              'Predation and parasitism',
              'Mutualism, commensalism and amensalism',
            ],
          },
          {
            name: 'Ecosystem',
            subtopics: [
              'Types and structure of ecosystems',
              'Pond ecosystem',
              'Primary and secondary productivity',
              'Decomposition and its rate',
              'Energy flow and the 10% law',
              'Food chains, food webs and trophic levels',
              'Ecological pyramids',
            ],
          },
          {
            name: 'Biodiversity and Its Conservation',
            subtopics: [
              'Types of biodiversity and global biodiversity',
              'Patterns of biodiversity and species-area relationship',
              'Importance of biodiversity',
              'Loss of biodiversity and its causes',
              'In-situ conservation',
              'Ex-situ conservation',
              'Hotspots, Ramsar sites and the Red Data Book',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Computer Science (868) ───────────────────────────────
  {
    name: 'Computer Science',
    units: [
      {
        name: 'Boolean Algebra and Computer Hardware',
        chapters: [
          {
            name: 'Propositional Logic',
            subtopics: [
              'Propositions and logical connectives',
              'Well-formed formulae and truth tables',
              'Satisfiable, unsatisfiable and valid formulae',
              'Equivalence laws and simplification of formulae',
              'Converse, inverse and contrapositive',
              'Modus ponens and the chain rule',
            ],
          },
          {
            name: 'Boolean Algebra',
            subtopics: [
              'Postulates of Boolean algebra',
              'Theorems of Boolean algebra',
              "De Morgan's theorem",
              'Sum of products and product of sums',
              'Minterms, maxterms and canonical forms',
              'Karnaugh maps up to four variables',
            ],
          },
          {
            name: 'Logic Gates',
            subtopics: [
              'Basic gates: NOT, AND and OR',
              'NAND, NOR, XOR and XNOR gates',
              'Logic circuits from Boolean expressions',
              'NAND and NOR as universal gates',
            ],
          },
          {
            name: 'Combinational Circuits',
            subtopics: ['Half adder', 'Full adder', 'Encoders', 'Decoders', 'Multiplexers'],
          },
        ],
      },
      {
        name: 'Programming in Java',
        chapters: [
          {
            name: 'Objects',
            subtopics: [
              'Objects as data and behaviour',
              'Objects as instances of a class',
              'Constructors',
              'Real-world problems as objects and classes',
              'Input and output with the Scanner class',
              'Input/output exceptions',
              'Tokens and the StringTokenizer class',
            ],
          },
          {
            name: 'Primitive Values, Wrapper Classes, Types and Casting',
            subtopics: [
              'Primitive data types',
              'Wrapper classes',
              'Classes as user-defined types',
              'Type casting and automatic type coercion',
            ],
          },
          {
            name: 'Variables and Expressions',
            subtopics: [
              'Variables and named constants',
              'Arithmetic and logical expressions',
              'Operator precedence and associativity',
              'Assignment: left-hand and right-hand sides',
            ],
          },
          {
            name: 'Statements and Scope',
            subtopics: [
              'Conditional statements: if, if-else and if-else-if',
              'Switch-case and the ternary operator',
              'Loops: for, while and do-while',
              'Break and continue',
              'Blocks, scope and visibility of variables',
            ],
          },
          {
            name: 'Methods',
            subtopics: [
              'Methods as abstractions',
              'Formal and actual arguments',
              'Passing primitive and object arguments',
              'Static methods and variables',
              'The this operator',
              'Problem solving with methods',
            ],
          },
          {
            name: 'Arrays and Strings',
            subtopics: [
              'Single and multidimensional arrays',
              'Row-major and column-major address calculation',
              'Searching and finding the maximum or minimum',
              'Bubble, selection and insertion sort',
              'The String class and its methods',
              'The StringBuffer class',
            ],
          },
          {
            name: 'Recursion',
            subtopics: [
              'Recursion and the base case',
              'Recursive factorial and GCD',
              'Recursive binary search',
              'Base conversion by recursion',
              'Tower of Hanoi',
            ],
          },
        ],
      },
      {
        name: 'Inheritance, Data Structures and Computational Complexity',
        chapters: [
          {
            name: 'Inheritance, Interfaces and Polymorphism',
            subtopics: [
              'Superclasses and derived classes',
              'Member access and protected visibility',
              'Redefining variables and methods in subclasses',
              'Abstract classes and the Object class',
              'Subclass polymorphism and dynamic binding',
              'Interfaces and their implementation',
            ],
          },
          {
            name: 'Stacks and Queues',
            subtopics: [
              'Stack as an abstract data type',
              'Queues',
              'Circular queues',
              'Double-ended queues',
              'Data structures defined through interfaces',
              'Infix to prefix and postfix conversion',
            ],
          },
          {
            name: 'Linked Lists and Binary Trees',
            subtopics: [
              'Singly linked list: insertion and deletion',
              'Reversing and extracting from a linked list',
              'Binary tree terminology',
              'Complete and balanced binary trees',
              'Preorder, inorder and postorder traversals',
            ],
          },
          {
            name: 'Complexity and Big O Notation',
            subtopics: [
              'Computational complexity and input size',
              'Dominant term and constants',
              'Best, average and worst case',
              'Big O notation',
              'Complexity of searching and sorting algorithms',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Artificial Intelligence (883) ───────────────────────────────
  {
    name: 'AI',
    units: [
      {
        name: 'Applications of AI',
        chapters: [
          {
            name: 'Natural Language Processing',
            subtopics: [
              'Named entity recognition',
              'Text summarisation by extraction',
              'Spam email detection using machine learning',
            ],
          },
          {
            name: 'Statistics and Probability',
            subtopics: [
              'Mean, median and mode',
              'Range, variance and standard deviation',
              'Probability as a measure of uncertainty',
              'Uniform, normal and binomial distributions',
            ],
          },
          {
            name: 'Hypothesis Testing and Regression Analysis',
            subtopics: [
              'Null and alternative hypotheses',
              'Type I and Type II errors',
              'Simple linear regression',
              'Correlation coefficient',
            ],
          },
        ],
      },
      {
        name: 'Different Paradigms of AI',
        chapters: [
          {
            name: 'Artificial Neural Networks',
            subtopics: [
              'Neurons and input, hidden and output layers',
              'Forward and backward propagation',
              'Multi-layer perceptron',
              'Recognising handwritten digits with an MLP',
            ],
          },
          {
            name: 'Machine Learning',
            subtopics: [
              'Machine learning as an AI paradigm',
              'Learning from data without explicit programming',
              'Predicting house prices with a decision tree',
            ],
          },
          {
            name: 'Deep Learning',
            subtopics: [
              'Deep learning as an AI paradigm',
              'Neural networks for image and pattern recognition',
              'Classifying images with a convolutional neural network',
            ],
          },
        ],
      },
      {
        name: 'Practical Implications of ANN',
        chapters: [
          {
            name: 'Practical Implications of ANN',
            subtopics: [
              'Data preparation with NumPy, Pandas and Scikit-learn',
              'Building a neural network with Keras or TensorFlow',
              'Training a neural network: epochs and batch size',
              'Model evaluation: accuracy, precision and recall',
              'Hyperparameter tuning: grid and random search',
            ],
          },
        ],
      },
      {
        name: 'Practical Implications of Machine Learning',
        chapters: [
          {
            name: 'Practical Implications of Machine Learning',
            subtopics: ['Predictive maintenance', 'Fraud detection', 'Medical diagnosis'],
          },
        ],
      },
      {
        name: 'Computer Vision',
        chapters: [
          {
            name: 'Computer Vision',
            subtopics: [
              'Computer vision and applications of OpenCV',
              'Image classification',
              'Object detection',
              'Facial recognition',
              'Colour detection',
              'Object tracking',
            ],
          },
        ],
      },
    ],
  },
];
