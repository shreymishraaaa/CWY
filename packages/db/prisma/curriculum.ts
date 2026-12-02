/**
 * CWY curriculum backbone for the four MVP board·grade combinations (CBSE 10,
 * CBSE 12, ICSE 10, ISC 12), from the official NCERT/CISCE syllabi. Consumed by
 * seed.ts to build the year → subject → unit → chapter → subtopic tree.
 *
 * Mathematics is written here, because the seed's question banks and past
 * papers hang off it (`prisma/data/math-*.json`, `prisma/data/pyq`). Every
 * other subject's syllabus is in `syllabus/`, one file per board·grade.
 *
 * NOTE: ISC (Class 12, CISCE) is modelled as board=ICSE, grade=TWELVE — the
 * schema only has two Board values.
 *
 * UNITS are the syllabus's own top-level divisions, not an invention: CBSE
 * prints "Unit I: Number Systems" above Real Numbers, and a school splitting
 * Mathematics between two teachers splits it here. They are what a teacher is
 * assigned a slice of, so getting them wrong is not cosmetic.
 *
 * Nothing here carries an id or a key. Both are DERIVED — the key from the slug
 * path by `curriculumKey()` in @cwy/config, the slug from the name by
 * `curriculumSlug()` — so this file stays a syllabus and re-running the seed
 * upserts onto the same rows rather than duplicating the tree.
 */
import type { Board, Grade } from '@cwy/config';

export interface SeedChapter {
  name: string;
  subtopics: string[];
}
export interface SeedUnit {
  name: string;
  chapters: SeedChapter[];
}
export interface SeedSubject {
  name: string;
  units: SeedUnit[];
  /**
   * Other names an installation may already hold this subject under — one an
   * operator created in the console before its syllabus was written. The
   * syllabus-only seed fills that row instead of passing it by.
   */
  alsoKnownAs?: readonly string[];
}
export interface SeedCurriculum {
  board: Board;
  grade: Grade;
  subjects: SeedSubject[];
}

/**
 * Academic years the seed creates. Exactly one is active, and it is the one a
 * new classroom binds to.
 *
 * Adding next year is adding a row here and running the clone — the tree is
 * copied with fresh `key`s and unchanged `conceptKey`s, so the question bank
 * follows it without being re-tagged.
 */
export const ACADEMIC_YEARS: { label: string; isActive: boolean }[] = [
  { label: '2026-27', isActive: true },
];

/**
 * The subjects every board·grade above has, in the order a subject list shows
 * them. Each exists even before its syllabus is written, so a teacher can be
 * given it and publish into it; teacher-published content lives under these
 * rows — NEVER delete a name from this list. A syllabus for a subject not named
 * here is refused by the seed rather than quietly made a new subject.
 */
export const SUBJECT_SHELLS = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'AI',
  'Computer Science',
  'Science',
] as const;

export const CURRICULUM: SeedCurriculum[] = [
  // ─────────────────────────────── CBSE · Class 10 · Mathematics ───────────────────────────────
  {
    board: 'CBSE',
    grade: 'TEN',
    subjects: [
      {
        name: 'Mathematics',
        units: [
          {
            name: 'Number Systems',
            chapters: [
              {
                name: 'Real Numbers',
                subtopics: [
                  'Fundamental Theorem of Arithmetic',
                  'Irrational Numbers',
                  'HCF and LCM',
                ],
              },
            ],
          },
          {
            name: 'Algebra',
            chapters: [
              {
                name: 'Polynomials',
                subtopics: [
                  'Zeroes of a Polynomial',
                  'Relationship Between Zeroes and Coefficients',
                  'Geometrical Meaning of Zeroes',
                ],
              },
              {
                name: 'Pair of Linear Equations in Two Variables',
                subtopics: [
                  'Graphical Method',
                  'Substitution Method',
                  'Elimination Method',
                  'Consistency of Equations',
                ],
              },
              {
                name: 'Quadratic Equations',
                subtopics: [
                  'Standard Form',
                  'Solution by Factorisation',
                  'Quadratic Formula',
                  'Nature of Roots',
                ],
              },
              {
                name: 'Arithmetic Progressions',
                subtopics: ['nth Term of an AP', 'Sum of First n Terms', 'Common Difference'],
              },
            ],
          },
          {
            name: 'Coordinate Geometry',
            chapters: [
              {
                name: 'Coordinate Geometry',
                subtopics: ['Distance Formula', 'Section Formula', 'Midpoint Formula'],
              },
            ],
          },
          {
            name: 'Geometry',
            chapters: [
              {
                name: 'Triangles',
                subtopics: [
                  'Similarity of Triangles',
                  'Basic Proportionality Theorem',
                  'Criteria for Similarity',
                  'Pythagoras Theorem',
                ],
              },
              {
                name: 'Circles',
                subtopics: [
                  'Tangent to a Circle',
                  'Number of Tangents from a Point',
                  'Tangent Length Property',
                ],
              },
            ],
          },
          {
            name: 'Trigonometry',
            chapters: [
              {
                name: 'Introduction to Trigonometry',
                subtopics: [
                  'Trigonometric Ratios',
                  'Ratios of Specific Angles',
                  'Trigonometric Identities',
                ],
              },
              {
                name: 'Some Applications of Trigonometry',
                subtopics: ['Heights and Distances', 'Angle of Elevation', 'Angle of Depression'],
              },
            ],
          },
          {
            name: 'Mensuration',
            chapters: [
              {
                name: 'Areas Related to Circles',
                subtopics: ['Area of Sector', 'Length of Arc', 'Area of Segment'],
              },
              {
                name: 'Surface Areas and Volumes',
                subtopics: [
                  'Combination of Solids',
                  'Surface Area of Combined Solids',
                  'Volume of Combined Solids',
                ],
              },
            ],
          },
          {
            name: 'Statistics and Probability',
            chapters: [
              {
                name: 'Statistics',
                subtopics: [
                  'Mean of Grouped Data',
                  'Median of Grouped Data',
                  'Mode of Grouped Data',
                ],
              },
              {
                name: 'Probability',
                subtopics: ['Theoretical Probability', 'Simple Events', 'Complementary Events'],
              },
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── CBSE · Class 12 · Mathematics ───────────────────────────────
  {
    board: 'CBSE',
    grade: 'TWELVE',
    subjects: [
      {
        name: 'Mathematics',
        units: [
          {
            name: 'Relations and Functions',
            chapters: [
              {
                name: 'Relations and Functions',
                subtopics: [
                  'Types of Relations',
                  'One-One and Onto Functions',
                  'Composite Functions',
                  'Invertible Functions',
                ],
              },
              {
                name: 'Inverse Trigonometric Functions',
                subtopics: [
                  'Domain and Range',
                  'Principal Value Branch',
                  'Properties of Inverse Functions',
                ],
              },
            ],
          },
          {
            name: 'Algebra',
            chapters: [
              {
                name: 'Matrices',
                subtopics: [
                  'Types of Matrices',
                  'Matrix Operations',
                  'Transpose',
                  'Symmetric and Skew-Symmetric',
                ],
              },
              {
                name: 'Determinants',
                subtopics: [
                  'Properties of Determinants',
                  'Minors and Cofactors',
                  'Adjoint and Inverse',
                  'System of Linear Equations',
                ],
              },
            ],
          },
          {
            name: 'Calculus',
            chapters: [
              {
                name: 'Continuity and Differentiability',
                subtopics: [
                  'Continuity',
                  'Chain Rule',
                  'Logarithmic Differentiation',
                  'Second Order Derivatives',
                ],
              },
              {
                name: 'Application of Derivatives',
                subtopics: [
                  'Rate of Change',
                  'Increasing and Decreasing Functions',
                  'Maxima and Minima',
                  'Tangents and Normals',
                ],
              },
              {
                name: 'Integrals',
                subtopics: [
                  'Indefinite Integrals',
                  'Methods of Integration',
                  'Definite Integrals',
                  'Properties of Definite Integrals',
                ],
              },
              {
                name: 'Application of Integrals',
                subtopics: ['Area Under Curves', 'Area Between Curves'],
              },
              {
                name: 'Differential Equations',
                subtopics: [
                  'Order and Degree',
                  'Variable Separable',
                  'Homogeneous Equations',
                  'Linear Differential Equations',
                ],
              },
            ],
          },
          {
            name: 'Vectors and Three-Dimensional Geometry',
            chapters: [
              {
                name: 'Vector Algebra',
                subtopics: [
                  'Types of Vectors',
                  'Scalar (Dot) Product',
                  'Vector (Cross) Product',
                  'Direction Cosines',
                ],
              },
              {
                name: 'Three Dimensional Geometry',
                subtopics: [
                  'Direction Cosines and Ratios',
                  'Equation of a Line',
                  'Equation of a Plane',
                  'Angle Between Lines and Planes',
                ],
              },
            ],
          },
          {
            name: 'Linear Programming',
            chapters: [
              {
                name: 'Linear Programming',
                subtopics: [
                  'Constraints and Objective Function',
                  'Feasible Region',
                  'Optimal Solution',
                ],
              },
            ],
          },
          {
            name: 'Probability',
            chapters: [
              {
                name: 'Probability',
                subtopics: [
                  'Conditional Probability',
                  "Bayes' Theorem",
                  'Random Variables',
                  'Probability Distribution',
                ],
              },
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── ICSE · Class 10 · Mathematics ───────────────────────────────
  {
    board: 'ICSE',
    grade: 'TEN',
    subjects: [
      {
        name: 'Mathematics',
        units: [
          {
            name: 'Commercial Mathematics',
            chapters: [
              {
                name: 'Goods and Services Tax (GST)',
                subtopics: [
                  'Computation of GST',
                  'Input Tax Credit',
                  'Intra-state and inter-state trade',
                ],
              },
              {
                name: 'Banking',
                subtopics: ['Recurring deposit accounts', 'Maturity value', 'Interest computation'],
              },
              {
                name: 'Shares and Dividends',
                subtopics: [
                  'Face value and market value',
                  'Dividend calculation',
                  'Rate of return',
                ],
              },
            ],
          },
          {
            name: 'Algebra',
            chapters: [
              {
                name: 'Linear Inequations',
                subtopics: [
                  'Inequations in one variable',
                  'Solution on number line',
                  'Properties of inequalities',
                ],
              },
              {
                name: 'Quadratic Equations in One Variable',
                subtopics: ['Solving by factorisation', 'Quadratic formula', 'Word problems'],
              },
              {
                name: 'Ratio and Proportion',
                subtopics: [
                  'Continued proportion',
                  'Componendo and dividendo',
                  'Properties of proportion',
                ],
              },
              {
                name: 'Factorisation of Polynomials',
                subtopics: ['Remainder theorem', 'Factor theorem', 'Factorising polynomials'],
              },
              {
                name: 'Matrices',
                subtopics: [
                  'Order of a matrix',
                  'Addition and subtraction',
                  'Matrix multiplication',
                ],
              },
              {
                name: 'Arithmetic Progression',
                subtopics: ['nth term of an AP', 'Sum of n terms', 'Word problems'],
              },
              {
                name: 'Geometric Progression',
                subtopics: ['nth term of a GP', 'Sum of n terms', 'Common ratio'],
              },
              {
                name: 'Coordinate Geometry',
                subtopics: ['Distance formula', 'Section formula', 'Equation of a line'],
              },
            ],
          },
          {
            name: 'Geometry',
            chapters: [
              {
                name: 'Reflection',
                subtopics: ['Reflection in axes', 'Reflection about origin', 'Invariant points'],
              },
              {
                name: 'Similarity',
                subtopics: [
                  'Similar triangles',
                  'Areas of similar triangles',
                  'Basic proportionality theorem',
                ],
              },
              {
                name: 'Loci',
                subtopics: ['Locus and its construction', 'Equidistant locus', 'Theorems on loci'],
              },
              {
                name: 'Circles',
                subtopics: [
                  'Angle properties',
                  'Cyclic properties',
                  'Tangent and secant properties',
                ],
              },
              {
                name: 'Constructions',
                subtopics: [
                  'Construction of tangents',
                  'Circumscribing and inscribing circles',
                  'Regular polygons',
                ],
              },
            ],
          },
          {
            name: 'Mensuration',
            chapters: [
              {
                name: 'Mensuration',
                subtopics: ['Cylinder, cone and sphere', 'Surface area', 'Volume of solids'],
              },
            ],
          },
          {
            name: 'Trigonometry',
            chapters: [
              {
                name: 'Trigonometric Identities',
                subtopics: ['Proving identities', 'Trigonometric ratios', 'Complementary angles'],
              },
              {
                name: 'Heights and Distances',
                subtopics: ['Angle of elevation', 'Angle of depression', 'Application problems'],
              },
            ],
          },
          {
            name: 'Statistics',
            chapters: [
              {
                name: 'Statistics',
                subtopics: ['Mean, median and mode', 'Histogram and ogive', 'Quartiles'],
              },
            ],
          },
          {
            name: 'Probability',
            chapters: [
              {
                name: 'Probability',
                subtopics: ['Random experiments', 'Simple events', 'Theoretical probability'],
              },
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── ISC · Class 12 · Mathematics (board=ICSE, grade=TWELVE) ───────────────────────────────
  {
    board: 'ICSE',
    grade: 'TWELVE',
    subjects: [
      {
        name: 'Mathematics',
        units: [
          {
            name: 'Relations and Functions',
            chapters: [
              {
                name: 'Relations and Functions',
                subtopics: [
                  'Types of Relations',
                  'One-One and Onto Functions',
                  'Composition of Functions',
                  'Inverse of a Function',
                ],
              },
              {
                name: 'Inverse Trigonometric Functions',
                subtopics: [
                  'Domain and Range',
                  'Principal Value Branch',
                  'Properties and Identities',
                ],
              },
            ],
          },
          {
            name: 'Algebra',
            chapters: [
              {
                name: 'Matrices',
                subtopics: [
                  'Types of Matrices',
                  'Matrix Operations',
                  'Transpose and Symmetric Matrices',
                  'Inverse by Elementary Operations',
                ],
              },
              {
                name: 'Determinants',
                subtopics: [
                  'Properties of Determinants',
                  'Minors and Cofactors',
                  'Adjoint and Inverse',
                  'Solving Linear Equations',
                ],
              },
            ],
          },
          {
            name: 'Calculus',
            chapters: [
              {
                name: 'Continuity and Differentiability',
                subtopics: [
                  'Continuity of Functions',
                  'Differentiability',
                  'Chain Rule',
                  'Logarithmic Differentiation',
                ],
              },
              {
                name: 'Applications of Derivatives',
                subtopics: [
                  'Rate of Change',
                  'Increasing and Decreasing Functions',
                  'Tangents and Normals',
                  'Maxima and Minima',
                ],
              },
              {
                name: 'Integrals',
                subtopics: [
                  'Integration by Substitution',
                  'Integration by Parts',
                  'Partial Fractions',
                  'Definite Integrals',
                ],
              },
              {
                name: 'Differential Equations',
                subtopics: [
                  'Order and Degree',
                  'Variable Separable Method',
                  'Homogeneous Equations',
                  'Linear Differential Equations',
                ],
              },
            ],
          },
          {
            name: 'Probability',
            chapters: [
              {
                name: 'Probability',
                subtopics: [
                  'Conditional Probability',
                  "Bayes' Theorem",
                  'Random Variables',
                  'Binomial Distribution',
                ],
              },
            ],
          },
          {
            name: 'Vectors and Three-Dimensional Geometry',
            chapters: [
              {
                name: 'Vectors',
                subtopics: [
                  'Types of Vectors',
                  'Scalar (Dot) Product',
                  'Vector (Cross) Product',
                  'Scalar Triple Product',
                ],
              },
              {
                name: 'Three Dimensional Geometry',
                subtopics: [
                  'Direction Cosines and Ratios',
                  'Equation of a Line',
                  'Equation of a Plane',
                  'Angle and Distance',
                ],
              },
            ],
          },
          {
            name: 'Applications of Integrals',
            chapters: [
              {
                name: 'Applications of Integrals',
                subtopics: ['Area Under Curves', 'Area Between Two Curves'],
              },
            ],
          },
          {
            name: 'Application of Calculus in Commerce and Economics',
            chapters: [
              {
                name: 'Application of Calculus in Commerce and Economics',
                subtopics: [
                  'Cost and Revenue Functions',
                  'Marginal Cost and Revenue',
                  'Demand and Elasticity',
                  'Consumer and Producer Surplus',
                ],
              },
            ],
          },
          {
            name: 'Linear Regression',
            chapters: [
              {
                name: 'Linear Regression',
                subtopics: ['Scatter Diagram', 'Lines of Regression', 'Regression Coefficients'],
              },
            ],
          },
          {
            name: 'Linear Programming',
            chapters: [
              {
                name: 'Linear Programming',
                subtopics: [
                  'Formulation of LPP',
                  'Graphical Method',
                  'Feasible Region and Optimal Solution',
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];
