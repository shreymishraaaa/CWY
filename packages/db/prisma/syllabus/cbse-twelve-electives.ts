import type { SeedSubject } from '../curriculum';

/**
 * CBSE · Class 12 — three humanities electives: Geography (029), Psychology
 * (037) and Physical Education (048), for the 2026-27 session: the board
 * examination of 2027.
 *
 * Written from CBSE's own Senior School Curriculum 2026-27, listed at
 * cbseacademic.nic.in/curriculum_2027.html, and only its CLASS XII part — each
 * of the academic documents spans Classes XI and XII:
 *
 *   - Geography (029)          cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/Geography_SecP2_2026-27.pdf
 *   - Psychology (037)         cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/Psychology_SecP2_2026-27.pdf
 *   - Physical Education (048) cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/PhysicalEducation_SecP2_2026-27.pdf
 *
 * Chapter titles of Geography and Psychology are checked against the contents
 * pages of NCERT's rationalised books, Reprint 2026-27 (ncert.nic.in/textbook/
 * pdf/legy1ps.pdf, Fundamentals of Human Geography; legy2ps.pdf, India: People
 * and Economy; lepy1ps.pdf, Psychology). Physical Education has no NCERT book:
 * the syllabus prescribes CBSE's own Class XII textbook (cbseacademic.nic.in/
 * web_material/Manuals/PhysicalEducation12_2022.pdf), whose section headings
 * are read where the syllabus names a topic and nothing under it.
 *
 * UNITS are the syllabus's own top-level divisions, unnumbered. CHAPTERS are
 * the NCERT chapter titles where there is a book, and the syllabus's numbered
 * topics for Physical Education. SUB-TOPICS are the content points the
 * syllabus lists, read against the book's section headings, at the grain one
 * exam question tests. Practicals, map work, projects, the practical fitness
 * tests and internal assessment are left out.
 *
 * Judgement calls, each where the documents allow more than one reading:
 *
 *   - Geography's units are its two books. CBSE also numbers units inside each
 *     book (I–III and I–V), each one to five chapters, but the paper is set and
 *     the subject split between teachers by book. Map work (five marks in each
 *     book's paper) and Practical Work in Geography Part II are left out.
 *   - Topics the 2026-27 Geography document keeps "in the syllabus but assessed
 *     only formatively" are left out: Population Composition and Human
 *     Settlements from Fundamentals of Human Geography, and Migration from
 *     India: People and Economy. None is in the board paper or the
 *     rationalised book.
 *   - Geography's chapter titles are NCERT's: "Tertiary and Quaternary
 *     Activities" where CBSE's content list says "Tertiary Activities", and
 *     "Transport and Communication" where its table says "Transport,
 *     Communication and Trade". Both books have a "Transport and
 *     Communication" and an "International Trade", as NCERT prints them; each
 *     pair is told apart by its unit.
 *   - Psychology prints seven units, each one NCERT chapter of the same name,
 *     so each unit holds that one chapter. The "Introduction" each unit opens
 *     with is not a sub-topic. Psychological Disorders lists twelve DSM-5
 *     categories; they are grouped as the book discusses them side by side.
 *   - Physical Education's chapters are the five numbered topics CBSE prints
 *     under each unit. Its Yoga unit lists ten to thirteen asanas per ailment,
 *     so each ailment's asanas are grouped by the posture they are done in; a
 *     question on one asana is tagged to its group. Test and Measurement in
 *     Sports is a theory unit, examined in the written paper, and is kept: its
 *     sub-topics are each test as a question asks about it (purpose, procedure,
 *     scoring). Administering the tests is the practical examination's, and is
 *     not here.
 *   - Rikli and Jones lists the six items the syllabus names; the 2022 textbook
 *     also prints a two-minute step test, which the syllabus does not.
 *     Circuit training is a 2026-27 topic the 2022 textbook predates, so its
 *     sub-topics are the syllabus's own outline. "Divyang" is dropped from the
 *     CWSN unit's name, which the syllabus already spells out as Children with
 *     Special Needs.
 */
export const CBSE_TWELVE_ELECTIVES: SeedSubject[] = [
  // ─────────────────────────────── Geography (029) ───────────────────────────────
  {
    name: 'Geography',
    units: [
      {
        name: 'Fundamentals of Human Geography',
        chapters: [
          {
            name: 'Human Geography: Nature and Scope',
            subtopics: [
              'Nature and definitions of human geography',
              'Naturalisation of humans and humanisation of nature',
              'Approaches to human geography through time',
              'Regional and systematic approaches and dualism',
              'Welfare, radical and behavioural schools of thought',
              'Fields and sub-fields of human geography',
            ],
          },
          {
            name: 'The World Population: Distribution, Density and Growth',
            subtopics: [
              'Distribution and density of world population',
              'Factors influencing the distribution of population',
              'Population growth and its trends',
              'Components of population change: births and deaths',
              'Migration and its push and pull factors',
              'Demographic transition theory',
              'Population control measures',
            ],
          },
          {
            name: 'Human Development',
            subtopics: [
              'Growth, development and the concept of human development',
              'Four pillars of human development',
              'Approaches to human development',
              'Measuring human development: the Human Development Index',
              'Human Poverty Index and Gross National Happiness',
              'International comparisons of human development',
            ],
          },
          {
            name: 'Primary Activities',
            subtopics: [
              'Hunting and gathering',
              'Nomadic herding and commercial livestock rearing',
              'Primitive and intensive subsistence agriculture',
              'Plantation agriculture and extensive commercial grain cultivation',
              'Mixed, dairy and Mediterranean farming; market gardening',
              'Cooperative and collective farming',
              'Mining: factors affecting it and methods of mining',
            ],
          },
          {
            name: 'Secondary Activities',
            subtopics: [
              'Characteristics of modern large-scale manufacturing',
              'Factors influencing industrial location',
              'Classification of industries by size',
              'Classification of industries by inputs and raw material',
              'Classification of industries by output and ownership',
              'Concept of high-tech industry',
            ],
          },
          {
            name: 'Tertiary and Quaternary Activities',
            subtopics: [
              'Concept and types of tertiary activities',
              'Trade and commerce: retail and wholesale trading',
              'Transport, communication and services as tertiary activities',
              'Tourism, tourist regions and attractions',
              'Medical services for overseas patients in India',
              'Quaternary and quinary activities',
              'The digital divide',
            ],
          },
          {
            name: 'Transport and Communication',
            subtopics: [
              'Modes of transportation',
              'Roadways, highways and border roads',
              'Railways and transcontinental railways',
              'Important sea routes and shipping canals',
              'Inland waterways',
              'Air transport and pipelines',
              'Satellite communication and cyberspace',
            ],
          },
          {
            name: 'International Trade',
            subtopics: [
              'History of international trade',
              'Existence and bases of international trade',
              'Balance of trade; bilateral and multilateral trade',
              'Free trade and dumping',
              'World Trade Organisation and regional trade blocs',
              'Concerns related to international trade',
              'Ports as gateways of trade and types of ports',
            ],
          },
        ],
      },
      {
        name: 'India: People and Economy',
        chapters: [
          {
            name: 'Population: Distribution, Density, Growth and Composition',
            subtopics: [
              'Distribution of population',
              'Density of population',
              'Growth of population and its four phases',
              'Regional variation in population growth',
              'Rural-urban, linguistic and religious composition',
              'Composition of working population',
              'Gender sensitivity and Beti Bachao Beti Padhao',
            ],
          },
          {
            name: 'Human Settlements',
            subtopics: [
              'Types of rural settlements and their distribution',
              'Urban settlements: types and distribution',
              'Evolution of towns in India',
              'Urbanisation in India',
              'Functional classification of towns',
              'Smart Cities Mission',
            ],
          },
          {
            name: 'Land Resources and Agriculture',
            subtopics: [
              'Land use categories and land-use changes in India',
              'Common property resources',
              'Agricultural land use, cropping seasons and types of farming',
              'Rice and wheat: geographical conditions and distribution',
              'Commercial crops: cotton, jute, sugarcane, tea, coffee and rubber',
              'Agricultural development, output growth and technology',
              'Problems of Indian agriculture',
            ],
          },
          {
            name: 'Water Resources',
            subtopics: [
              'Surface water and groundwater resources',
              'Lagoons and backwaters',
              'Water demand and utilisation',
              'Deterioration of water quality',
              'Water conservation, management and prevention of pollution',
              'Rainwater harvesting and watershed management',
            ],
          },
          {
            name: 'Mineral and Energy Resources',
            subtopics: [
              'Types of mineral resources',
              'Major mineral belts of India',
              'Ferrous minerals: iron ore and manganese',
              'Non-ferrous and non-metallic minerals: bauxite, copper and mica',
              'Conventional energy: coal, petroleum and natural gas',
              'Non-conventional energy sources',
              'Conservation of mineral resources',
            ],
          },
          {
            name: 'Planning and Sustainable Development in Indian Context',
            subtopics: [
              'Planning in India',
              'Target area planning: hill area and drought prone area programmes',
              'Concept of sustainable development',
              'Integrated Tribal Development Project in Bharmaur region',
              'Indira Gandhi Canal command area',
            ],
          },
          {
            name: 'Transport and Communication',
            subtopics: [
              'Road transport',
              'Rail transport',
              'Oil and gas pipelines',
              'Inland waterways and oceanic routes',
              'Air transport',
              'Personal and mass communication systems',
            ],
          },
          {
            name: 'International Trade',
            subtopics: [
              "Changing composition of India's exports",
              "Changing composition of India's imports",
              "Direction of India's trade",
              'Sea ports as gateways of international trade',
              'Major seaports of India and their hinterlands',
              'Airports',
            ],
          },
          {
            name: 'Geographical Perspective on Selected Issues and Problems',
            subtopics: [
              'Water pollution',
              'Air, noise and land pollution',
              'Urban waste disposal',
              'Rural-urban migration',
              'Problems of slums',
              'Land degradation',
            ],
          },
        ],
      },
    ],
  },
  // ─────────────────────────────── Psychology (037) ───────────────────────────────
  {
    name: 'Psychology',
    units: [
      {
        name: 'Variations in Psychological Attributes',
        chapters: [
          {
            name: 'Variations in Psychological Attributes',
            subtopics: [
              'Individual differences and assessment of psychological attributes',
              'Intelligence and psychometric theories of intelligence',
              'PASS model, triarchic theory and multiple intelligences',
              'Individual differences in intelligence',
              'Culture and intelligence',
              'Emotional intelligence',
              'Special abilities: aptitude and creativity',
            ],
          },
        ],
      },
      {
        name: 'Self and Personality',
        chapters: [
          {
            name: 'Self and Personality',
            subtopics: [
              'Concept of self and its cognitive and behavioural aspects',
              'Culture and self',
              'Concept of personality, and type and trait approaches',
              'Psychodynamic and post-Freudian approaches',
              'Behavioural, cultural and humanistic approaches',
              'Self-report measures of personality',
              'Projective techniques and behavioural analysis',
            ],
          },
        ],
      },
      {
        name: 'Meeting Life Challenges',
        chapters: [
          {
            name: 'Meeting Life Challenges',
            subtopics: [
              'Nature, types and sources of stress',
              'Effects of stress on psychological functioning and health',
              'General adaptation syndrome',
              'Stress, the immune system and lifestyle',
              'Coping with stress and stress management techniques',
              'Life skills',
              'Positive health and well-being',
            ],
          },
        ],
      },
      {
        name: 'Psychological Disorders',
        chapters: [
          {
            name: 'Psychological Disorders',
            subtopics: [
              'Abnormality: concepts, history and classification',
              'Factors underlying abnormal behaviour',
              'Anxiety, obsessive-compulsive and trauma-related disorders',
              'Somatic symptom and dissociative disorders',
              'Depressive and bipolar disorders',
              'Schizophrenia spectrum and other psychotic disorders',
              'Neurodevelopmental, conduct, eating and substance-related disorders',
            ],
          },
        ],
      },
      {
        name: 'Therapeutic Approaches',
        chapters: [
          {
            name: 'Therapeutic Approaches',
            subtopics: [
              'Nature and process of psychotherapy and the therapeutic relationship',
              'Behaviour therapy',
              'Cognitive therapy',
              'Humanistic-existential therapy',
              'Alternative therapies',
              'Factors contributing to healing, and ethics in psychotherapy',
              'Rehabilitation of the mentally ill',
            ],
          },
        ],
      },
      {
        name: 'Attitude and Social Cognition',
        chapters: [
          {
            name: 'Attitude and Social Cognition',
            subtopics: [
              'Explaining social behaviour',
              'Nature and components of attitudes',
              'Attitude formation',
              'Attitude change',
              'Attitude-behaviour relationship',
              'Prejudice and discrimination',
              'Strategies for handling prejudice',
            ],
          },
        ],
      },
      {
        name: 'Social Influence and Group Processes',
        chapters: [
          {
            name: 'Social Influence and Group Processes',
            subtopics: [
              'Nature and formation of groups',
              'Types of groups',
              'Social loafing',
              'Group polarisation',
            ],
          },
        ],
      },
    ],
  },
  // ─────────────────────────────── Physical Education (048) ───────────────────────────────
  {
    name: 'Physical Education',
    units: [
      {
        name: 'Management of Sporting Events',
        chapters: [
          {
            name: 'Functions of Sports Event Management',
            subtopics: ['Planning', 'Organising', 'Staffing', 'Directing', 'Controlling'],
          },
          {
            name: 'Committees and Their Responsibilities',
            subtopics: [
              'Formation of committees for a sports event',
              'Responsibilities before the event',
              'Responsibilities during the event',
              'Responsibilities after the event',
            ],
          },
          {
            name: 'Fixtures and Their Procedures',
            subtopics: [
              'Types of tournaments',
              'Byes and seeding',
              'Knock-out fixtures',
              'League fixtures by the staircase method',
              'League fixtures by the cyclic method',
              'League fixtures by the tabular method',
              'Combination tournaments',
            ],
          },
          {
            name: 'Intramural and Extramural Tournaments',
            subtopics: [
              'Meaning and objectives of intramural tournaments',
              'Significance of intramural tournaments',
              'Meaning and objectives of extramural tournaments',
              'Significance of extramural tournaments',
            ],
          },
          {
            name: 'Community Sports Programmes',
            subtopics: [
              'Purpose and benefits of community sports',
              'Sports day',
              'Health run',
              'Run for fun',
              'Run for a specific cause',
              'Run for unity',
            ],
          },
        ],
      },
      {
        name: 'Children and Women in Sports',
        chapters: [
          {
            name: 'Exercise Guidelines of WHO for Different Age Groups',
            subtopics: [
              'Children under 5 years',
              'Children and youth aged 5 to 17 years',
              'Adults aged 18 to 64 years',
              'Older adults aged 65 years and above',
            ],
          },
          {
            name: 'Common Postural Deformities',
            subtopics: [
              'Knock knees',
              'Flat foot',
              'Round shoulders',
              'Lordosis',
              'Kyphosis',
              'Scoliosis',
              'Bow legs',
            ],
          },
          {
            name: "Women's Participation in Sports",
            subtopics: [
              "Women's participation in sports in India",
              'Physical benefits of sports for women',
              'Psychological benefits of sports for women',
              'Social benefits of sports for women',
            ],
          },
          {
            name: 'Menarche and Menstrual Dysfunction',
            subtopics: [
              'Menarche',
              'Menstrual dysfunction and its causes',
              'Types of menstrual disorders',
            ],
          },
          {
            name: 'Female Athlete Triad',
            subtopics: [
              'Osteoporosis',
              'Amenorrhea',
              'Eating disorders and low energy availability',
            ],
          },
        ],
      },
      {
        name: 'Yoga as Preventive Measure for Lifestyle Disease',
        chapters: [
          {
            name: 'Asanas to Prevent Obesity',
            subtopics: [
              'Standing asanas: Tadasana and Katichakrasana',
              'Lying asanas: Pavanmuktasana, Matsyasana and Halasana',
              'Sitting asanas: Paschimottanasana and Ardha Matsyendrasana',
              'Prone asana: Dhanurasana',
              'Kneeling asana: Ushtrasana',
              'Suryabhedan pranayama',
            ],
          },
          {
            name: 'Asanas to Prevent Diabetes',
            subtopics: [
              'Standing asana: Katichakrasana',
              'Lying asanas: Pavanmuktasana and Supta Vajrasana',
              'Prone asanas: Bhujangasana, Shalabhasana and Dhanurasana',
              'Sitting forward bends: Paschimottanasana, Mandukasana and Yogmudra',
              'Sitting asanas: Ardha Matsyendrasana and Gomukhasana',
              'Kneeling asana: Ushtrasana',
              'Kapalbhati',
            ],
          },
          {
            name: 'Asanas to Prevent Asthma',
            subtopics: [
              'Standing asanas: Tadasana and Urdhwahastottanasana',
              'Sitting asanas: Uttan Mandukasana, Vakrasana and Gomukhasana',
              'Prone asanas: Bhujangasana and Dhanurasana',
              'Kneeling asana: Ushtrasana',
              'Lying asana: Matsyasana',
              'Kapalbhati',
              'Anulom-Vilom pranayama',
            ],
          },
          {
            name: 'Asanas to Prevent Hypertension',
            subtopics: [
              'Standing asanas: Tadasana and Katichakrasana',
              'Lying asanas: Uttanpadasana, Ardha Halasana and Sarala Matsyasana',
              'Sitting asanas: Gomukhasana, Uttan Mandukasana and Vakrasana',
              'Prone asanas: Bhujangasana and Makarasana',
              'Relaxation: Shavasana',
              'Nadi Shodhana and Sheetali pranayama',
            ],
          },
          {
            name: 'Asanas to Prevent Back Pain and Arthritis',
            subtopics: [
              'Standing asanas: Tadasana, Urdhwahastottanasana and Ardha Chakrasana',
              'Kneeling asana: Ushtrasana',
              'Sitting twists: Vakrasana and Sarala Matsyendrasana',
              'Sitting asanas: Gomukhasana and Bhadrasana',
              'Prone asanas: Bhujangasana and Makarasana',
              'Nadi Shodhana pranayama',
            ],
          },
        ],
      },
      {
        name: 'Physical Education and Sports for Children with Special Needs',
        chapters: [
          {
            name: 'Organisations Promoting Disability Sports',
            subtopics: ['Special Olympics', 'Paralympics', 'Deaflympics'],
          },
          {
            name: 'Classification and Divisioning in Sports',
            subtopics: [
              'Concept and need of classification',
              'Classification in the Paralympics',
              'Concept of divisioning',
              'Implementation of divisioning',
            ],
          },
          {
            name: 'Inclusion in Sports',
            subtopics: [
              'Concept of inclusion in sports',
              'Need for inclusion',
              'Implementing inclusion through physical education',
            ],
          },
          {
            name: 'Advantages of Physical Activities for Children with Special Needs',
            subtopics: [
              'Physical benefits',
              'Emotional and psychological benefits',
              'Social and recreational benefits',
              'Behavioural benefits and a healthy lifestyle',
            ],
          },
          {
            name: 'Strategies to Make Physical Activities Accessible',
            subtopics: [
              'Communication and instruction',
              'Space and environment',
              'Adapted equipment',
              'Social strategies',
            ],
          },
        ],
      },
      {
        name: 'Sports and Nutrition',
        chapters: [
          {
            name: 'Balanced Diet and Nutrition',
            subtopics: [
              'Concept of a balanced diet',
              'Food groups and their functions',
              'Concept of nutrition and nutrients',
            ],
          },
          {
            name: 'Macro and Micro Nutrients',
            subtopics: ['Carbohydrates', 'Proteins', 'Fats', 'Water', 'Vitamins', 'Minerals'],
          },
          {
            name: 'Nutritive and Non-Nutritive Components of Diet',
            subtopics: [
              'Nutritive components of diet',
              'Non-nutritive components of diet',
              'Non-nutritive factors that interfere with nutrition',
              'Beneficial non-nutritive factors of foods',
            ],
          },
          {
            name: 'Eating for Weight Control',
            subtopics: [
              'A healthy weight and body mass index',
              'Principles of eating to control weight',
              'Pitfalls of dieting',
              'Food intolerance',
              'Food myths',
            ],
          },
          {
            name: 'Importance of Diet in Sports',
            subtopics: [
              'Role of diet in sports performance',
              'Carbohydrates, proteins and fats for athletes',
              'Pre-competition meal',
              'Nutrition during competition',
              'Post-competition nutrition and recovery',
            ],
          },
        ],
      },
      {
        name: 'Test and Measurement in Sports',
        chapters: [
          {
            name: 'SAI Khelo India Fitness Test',
            subtopics: [
              'Body mass index',
              'Flamingo balance test',
              'Plate tapping test',
              '50 m speed test',
              '600 m run or walk',
              'Sit and reach flexibility test',
              'Strength tests: partial curl-up and push-ups',
            ],
          },
          {
            name: 'Measurement of Cardiovascular Fitness',
            subtopics: [
              'Cardiovascular fitness and its measurement',
              'Procedure of the Harvard step test',
              'Computing the fitness index',
            ],
          },
          {
            name: 'Computing Basal Metabolic Rate',
            subtopics: [
              'Concept of basal metabolic rate',
              'Factors affecting basal metabolic rate',
              'Computing BMR by the Mifflin-St Jeor equation',
            ],
          },
          {
            name: 'Rikli and Jones Senior Citizen Fitness Test',
            subtopics: [
              'Chair stand test',
              'Arm curl test',
              'Chair sit and reach test',
              'Back scratch test',
              'Eight foot up and go test',
              'Six-minute walk test',
            ],
          },
          {
            name: 'Johnson-Metheny Test of Motor Educability',
            subtopics: [
              'Purpose and administration of the test',
              'Front roll',
              'Back roll',
              'Jumping half-turn',
              'Jumping full-turn',
            ],
          },
        ],
      },
      {
        name: 'Physiology and Injuries in Sport',
        chapters: [
          {
            name: 'Physiological Factors Determining Components of Physical Fitness',
            subtopics: [
              'Skeletal muscle, energy production and cardiorespiratory factors',
              'Factors determining strength',
              'Factors determining endurance',
              'Factors determining speed',
              'Factors determining flexibility',
            ],
          },
          {
            name: 'Effect of Exercise on the Muscular System',
            subtopics: [
              'Short-term effects on muscles',
              'Long-term effects: hypertrophy, ligaments and tendons',
              'Long-term metabolic changes in muscles',
            ],
          },
          {
            name: 'Effect of Exercise on the Cardiorespiratory System',
            subtopics: [
              'Short-term effects on the cardiovascular system',
              'Long-term effects on the cardiovascular system',
              'Short-term effects on the respiratory system',
              'Long-term effects on the respiratory system',
            ],
          },
          {
            name: 'Physiological Changes Due to Ageing',
            subtopics: [
              'Changes in muscular strength and body composition',
              'Changes in bone mass',
              'Changes in cardiovascular function',
              'Changes in pulmonary function',
              'Changes in neural function',
              'Endocrine changes',
            ],
          },
          {
            name: 'Sports Injuries',
            subtopics: [
              'Classification of sports injuries',
              'Abrasion, contusion, laceration and incision',
              'Sprain and strain',
              'Dislocation',
              'Fractures and their types',
            ],
          },
        ],
      },
      {
        name: 'Biomechanics and Sports',
        chapters: [
          {
            name: "Newton's Laws of Motion in Sports",
            subtopics: [
              "Newton's first law and its application in sports",
              "Newton's second law and its application in sports",
              "Newton's third law and its application in sports",
            ],
          },
          {
            name: 'Types of Levers and Their Application in Sports',
            subtopics: [
              'Concept and parts of a lever',
              'First class levers',
              'Second class levers',
              'Third class levers',
            ],
          },
          {
            name: 'Equilibrium and Centre of Gravity',
            subtopics: [
              'Concept of equilibrium',
              'Static and dynamic equilibrium',
              'Principles of stability',
              'Centre of gravity and its application in sports',
            ],
          },
          {
            name: 'Friction and Sports',
            subtopics: [
              'Meaning of friction',
              'Types of friction',
              'Methods of reducing friction',
              'Advantages and disadvantages of friction in sports',
            ],
          },
          {
            name: 'Projectiles in Sports',
            subtopics: [
              'Meaning of a projectile and its trajectory',
              'Factors affecting projectile trajectory',
              'Application of projectiles in sports',
            ],
          },
        ],
      },
      {
        name: 'Psychology and Sports',
        chapters: [
          {
            name: 'Personality',
            subtopics: [
              'Meaning and definitions of personality',
              "Jung's classification of personality types",
              'Big Five theory of personality',
            ],
          },
          {
            name: 'Motivation',
            subtopics: [
              'Meaning and concept of motivation',
              'Intrinsic and extrinsic motivation',
              'Techniques of motivation',
            ],
          },
          {
            name: 'Exercise Adherence',
            subtopics: [
              'Meaning of exercise adherence',
              'Reasons to exercise',
              'Benefits of exercise',
              'Strategies for enhancing adherence to exercise',
            ],
          },
          {
            name: 'Aggression in Sports',
            subtopics: [
              'Meaning and concept of aggression',
              'Hostile aggression',
              'Instrumental aggression',
              'Assertive behaviour',
            ],
          },
          {
            name: 'Psychological Attributes in Sports',
            subtopics: ['Self-esteem', 'Mental imagery', 'Self-talk', 'Goal setting'],
          },
        ],
      },
      {
        name: 'Training in Sports',
        chapters: [
          {
            name: 'Talent Identification and Talent Development',
            subtopics: [
              'Concept of talent identification and development',
              'Importance of talent identification',
              'Components of talent identification',
              'Process of talent identification and development',
            ],
          },
          {
            name: 'Sports Training Cycle',
            subtopics: [
              'Meaning and objectives of sports training',
              'Micro cycle',
              'Meso cycle',
              'Macro cycle',
            ],
          },
          {
            name: 'Developing Strength, Endurance and Speed',
            subtopics: [
              'Types of strength',
              'Methods to develop strength',
              'Types of endurance',
              'Methods to develop endurance',
              'Types of speed',
              'Methods to develop speed',
            ],
          },
          {
            name: 'Developing Flexibility and Coordinative Ability',
            subtopics: [
              'Types of flexibility',
              'Methods to improve flexibility',
              'Types of coordinative abilities',
              'Methods to develop coordinative abilities',
            ],
          },
          {
            name: 'Circuit Training',
            subtopics: [
              'Meaning of circuit training',
              'Planning a circuit: stations, load and rest',
              'Importance of circuit training',
            ],
          },
        ],
      },
    ],
  },
];
