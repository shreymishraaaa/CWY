/**
 * CWY curriculum backbone — **Mathematics only** for the four MVP board·grade
 * combinations (CBSE 10, CBSE 12, ICSE 10, ISC 12), from the official
 * NCERT/CISCE syllabi. Consumed by seed.ts to build the subject → topic
 * (chapter) → subtopic tree; the full tagged question bank for each lives in
 * `prisma/data/math-*.json` (authored separately).
 *
 * NOTE: ISC (Class 12, CISCE) is modelled as board=ICSE, grade=TWELVE — the
 * schema only has two Board values.
 */
import { Board, Grade } from '@prisma/client';

export interface SeedTopic {
  name: string;
  subtopics: string[];
}
export interface SeedSubject {
  name: string;
  topics: SeedTopic[];
}
export interface SeedCurriculum {
  board: Board;
  grade: Grade;
  subjects: SeedSubject[];
}

export const CURRICULUM: SeedCurriculum[] = [
  // ─────────────────────────────── CBSE · Class 10 · Mathematics ───────────────────────────────
  {
    board: Board.CBSE,
    grade: Grade.TEN,
    subjects: [
      {
        name: 'Mathematics',
        topics: [
          { name: 'Real Numbers', subtopics: ['Fundamental Theorem of Arithmetic', 'Irrational Numbers', 'HCF and LCM'] },
          { name: 'Polynomials', subtopics: ['Zeroes of a Polynomial', 'Relationship Between Zeroes and Coefficients', 'Geometrical Meaning of Zeroes'] },
          { name: 'Pair of Linear Equations in Two Variables', subtopics: ['Graphical Method', 'Substitution Method', 'Elimination Method', 'Consistency of Equations'] },
          { name: 'Quadratic Equations', subtopics: ['Standard Form', 'Solution by Factorisation', 'Quadratic Formula', 'Nature of Roots'] },
          { name: 'Arithmetic Progressions', subtopics: ['nth Term of an AP', 'Sum of First n Terms', 'Common Difference'] },
          { name: 'Triangles', subtopics: ['Similarity of Triangles', 'Basic Proportionality Theorem', 'Criteria for Similarity', 'Pythagoras Theorem'] },
          { name: 'Coordinate Geometry', subtopics: ['Distance Formula', 'Section Formula', 'Midpoint Formula'] },
          { name: 'Introduction to Trigonometry', subtopics: ['Trigonometric Ratios', 'Ratios of Specific Angles', 'Trigonometric Identities'] },
          { name: 'Some Applications of Trigonometry', subtopics: ['Heights and Distances', 'Angle of Elevation', 'Angle of Depression'] },
          { name: 'Circles', subtopics: ['Tangent to a Circle', 'Number of Tangents from a Point', 'Tangent Length Property'] },
          { name: 'Areas Related to Circles', subtopics: ['Area of Sector', 'Length of Arc', 'Area of Segment'] },
          { name: 'Surface Areas and Volumes', subtopics: ['Combination of Solids', 'Surface Area of Combined Solids', 'Volume of Combined Solids'] },
          { name: 'Statistics', subtopics: ['Mean of Grouped Data', 'Median of Grouped Data', 'Mode of Grouped Data'] },
          { name: 'Probability', subtopics: ['Theoretical Probability', 'Simple Events', 'Complementary Events'] },
        ],
      },
    ],
  },

  // ─────────────────────────────── CBSE · Class 12 · Mathematics ───────────────────────────────
  {
    board: Board.CBSE,
    grade: Grade.TWELVE,
    subjects: [
      {
        name: 'Mathematics',
        topics: [
          { name: 'Relations and Functions', subtopics: ['Types of Relations', 'One-One and Onto Functions', 'Composite Functions', 'Invertible Functions'] },
          { name: 'Inverse Trigonometric Functions', subtopics: ['Domain and Range', 'Principal Value Branch', 'Properties of Inverse Functions'] },
          { name: 'Matrices', subtopics: ['Types of Matrices', 'Matrix Operations', 'Transpose', 'Symmetric and Skew-Symmetric'] },
          { name: 'Determinants', subtopics: ['Properties of Determinants', 'Minors and Cofactors', 'Adjoint and Inverse', 'System of Linear Equations'] },
          { name: 'Continuity and Differentiability', subtopics: ['Continuity', 'Chain Rule', 'Logarithmic Differentiation', 'Second Order Derivatives'] },
          { name: 'Application of Derivatives', subtopics: ['Rate of Change', 'Increasing and Decreasing Functions', 'Maxima and Minima', 'Tangents and Normals'] },
          { name: 'Integrals', subtopics: ['Indefinite Integrals', 'Methods of Integration', 'Definite Integrals', 'Properties of Definite Integrals'] },
          { name: 'Application of Integrals', subtopics: ['Area Under Curves', 'Area Between Curves'] },
          { name: 'Differential Equations', subtopics: ['Order and Degree', 'Variable Separable', 'Homogeneous Equations', 'Linear Differential Equations'] },
          { name: 'Vector Algebra', subtopics: ['Types of Vectors', 'Scalar (Dot) Product', 'Vector (Cross) Product', 'Direction Cosines'] },
          { name: 'Three Dimensional Geometry', subtopics: ['Direction Cosines and Ratios', 'Equation of a Line', 'Equation of a Plane', 'Angle Between Lines and Planes'] },
          { name: 'Linear Programming', subtopics: ['Constraints and Objective Function', 'Feasible Region', 'Optimal Solution'] },
          { name: 'Probability', subtopics: ['Conditional Probability', "Bayes' Theorem", 'Random Variables', 'Probability Distribution'] },
        ],
      },
    ],
  },

  // ─────────────────────────────── ICSE · Class 10 · Mathematics ───────────────────────────────
  {
    board: Board.ICSE,
    grade: Grade.TEN,
    subjects: [
      {
        name: 'Mathematics',
        topics: [
          { name: 'Goods and Services Tax (GST)', subtopics: ['Computation of GST', 'Input Tax Credit', 'Intra-state and inter-state trade'] },
          { name: 'Banking', subtopics: ['Recurring deposit accounts', 'Maturity value', 'Interest computation'] },
          { name: 'Shares and Dividends', subtopics: ['Face value and market value', 'Dividend calculation', 'Rate of return'] },
          { name: 'Linear Inequations', subtopics: ['Inequations in one variable', 'Solution on number line', 'Properties of inequalities'] },
          { name: 'Quadratic Equations in One Variable', subtopics: ['Solving by factorisation', 'Quadratic formula', 'Word problems'] },
          { name: 'Ratio and Proportion', subtopics: ['Continued proportion', 'Componendo and dividendo', 'Properties of proportion'] },
          { name: 'Factorisation of Polynomials', subtopics: ['Remainder theorem', 'Factor theorem', 'Factorising polynomials'] },
          { name: 'Matrices', subtopics: ['Order of a matrix', 'Addition and subtraction', 'Matrix multiplication'] },
          { name: 'Arithmetic Progression', subtopics: ['nth term of an AP', 'Sum of n terms', 'Word problems'] },
          { name: 'Geometric Progression', subtopics: ['nth term of a GP', 'Sum of n terms', 'Common ratio'] },
          { name: 'Coordinate Geometry', subtopics: ['Distance formula', 'Section formula', 'Equation of a line'] },
          { name: 'Reflection', subtopics: ['Reflection in axes', 'Reflection about origin', 'Invariant points'] },
          { name: 'Similarity', subtopics: ['Similar triangles', 'Areas of similar triangles', 'Basic proportionality theorem'] },
          { name: 'Loci', subtopics: ['Locus and its construction', 'Equidistant locus', 'Theorems on loci'] },
          { name: 'Circles', subtopics: ['Angle properties', 'Cyclic properties', 'Tangent and secant properties'] },
          { name: 'Constructions', subtopics: ['Construction of tangents', 'Circumscribing and inscribing circles', 'Regular polygons'] },
          { name: 'Mensuration', subtopics: ['Cylinder, cone and sphere', 'Surface area', 'Volume of solids'] },
          { name: 'Trigonometric Identities', subtopics: ['Proving identities', 'Trigonometric ratios', 'Complementary angles'] },
          { name: 'Heights and Distances', subtopics: ['Angle of elevation', 'Angle of depression', 'Application problems'] },
          { name: 'Statistics', subtopics: ['Mean, median and mode', 'Histogram and ogive', 'Quartiles'] },
          { name: 'Probability', subtopics: ['Random experiments', 'Simple events', 'Theoretical probability'] },
        ],
      },
    ],
  },

  // ─────────────────────────────── ISC · Class 12 · Mathematics (board=ICSE, grade=TWELVE) ───────────────────────────────
  {
    board: Board.ICSE,
    grade: Grade.TWELVE,
    subjects: [
      {
        name: 'Mathematics',
        topics: [
          { name: 'Relations and Functions', subtopics: ['Types of Relations', 'One-One and Onto Functions', 'Composition of Functions', 'Inverse of a Function'] },
          { name: 'Inverse Trigonometric Functions', subtopics: ['Domain and Range', 'Principal Value Branch', 'Properties and Identities'] },
          { name: 'Matrices', subtopics: ['Types of Matrices', 'Matrix Operations', 'Transpose and Symmetric Matrices', 'Inverse by Elementary Operations'] },
          { name: 'Determinants', subtopics: ['Properties of Determinants', 'Minors and Cofactors', 'Adjoint and Inverse', 'Solving Linear Equations'] },
          { name: 'Continuity and Differentiability', subtopics: ['Continuity of Functions', 'Differentiability', 'Chain Rule', 'Logarithmic Differentiation'] },
          { name: 'Applications of Derivatives', subtopics: ['Rate of Change', 'Increasing and Decreasing Functions', 'Tangents and Normals', 'Maxima and Minima'] },
          { name: 'Integrals', subtopics: ['Integration by Substitution', 'Integration by Parts', 'Partial Fractions', 'Definite Integrals'] },
          { name: 'Applications of Integrals', subtopics: ['Area Under Curves', 'Area Between Two Curves'] },
          { name: 'Differential Equations', subtopics: ['Order and Degree', 'Variable Separable Method', 'Homogeneous Equations', 'Linear Differential Equations'] },
          { name: 'Vectors', subtopics: ['Types of Vectors', 'Scalar (Dot) Product', 'Vector (Cross) Product', 'Scalar Triple Product'] },
          { name: 'Three Dimensional Geometry', subtopics: ['Direction Cosines and Ratios', 'Equation of a Line', 'Equation of a Plane', 'Angle and Distance'] },
          { name: 'Probability', subtopics: ['Conditional Probability', "Bayes' Theorem", 'Random Variables', 'Binomial Distribution'] },
          { name: 'Linear Programming', subtopics: ['Formulation of LPP', 'Graphical Method', 'Feasible Region and Optimal Solution'] },
          { name: 'Application of Calculus in Commerce and Economics', subtopics: ['Cost and Revenue Functions', 'Marginal Cost and Revenue', 'Demand and Elasticity', 'Consumer and Producer Surplus'] },
          { name: 'Linear Regression', subtopics: ['Scatter Diagram', 'Lines of Regression', 'Regression Coefficients'] },
        ],
      },
    ],
  },
];
