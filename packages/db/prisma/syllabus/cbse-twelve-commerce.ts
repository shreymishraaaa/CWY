import type { SeedSubject } from '../curriculum';

/**
 * CBSE · Class 12 — the commerce subjects: Accountancy, Business Studies and
 * Economics, for the 2026-27 session: the board examination of 2027.
 *
 * Written from CBSE's own Senior School Curriculum 2026-27, listed at
 * cbseacademic.nic.in/curriculum_2027.html, and only its CLASS XII part — each
 * of the academic documents spans Classes XI and XII:
 *
 *   - Accountancy (055)      cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/Accountancy_SecP2_2026-27.pdf
 *   - Business Studies (054) cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/BusinessStudies_SecP2_2026-27.pdf
 *   - Economics (030)        cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/Economics_SecP2_2026-27.pdf
 *
 * Chapter titles are checked against the contents pages of NCERT's
 * rationalised books, Reprint 2026-27 (ncert.nic.in/textbook/pdf/): Accountancy
 * Parts I and II (leac1ps.pdf, leac2ps.pdf), Computerised Accounting System
 * (leca1ps.pdf), Business Studies Parts I and II (lebs1ps.pdf, lebs2ps.pdf),
 * Introductory Macroeconomics (leec1ps.pdf) and Indian Economic Development
 * (keec1ps.pdf — NCERT prints it as a Class XI book; CBSE prescribes it for
 * Class XII's Part B).
 *
 * UNITS are the syllabus's own Parts, unnumbered. CHAPTERS are the units CBSE
 * numbers under each Part, or the NCERT chapters where a CBSE unit spans
 * several. SUB-TOPICS are the content points the syllabus lists, read against
 * the book's section headings, at the grain one exam question tests. Project
 * work, the practical file and viva are left out.
 *
 * Judgement calls, each where the documents allow more than one reading:
 *
 *   - Accountancy's Part B is a CHOICE: a school teaches either Financial
 *     Statement Analysis or Computerised Accounting, each 20 marks of the
 *     theory paper. Both are units here, so a school assigns whichever it
 *     teaches. The Part keeps CBSE's name, "Financial Statement Analysis"; its
 *     first unit, Analysis of Financial Statements, is a chapter under it.
 *   - Accountancy's Part A prints two units, Partnership Firms and Companies,
 *     each a run of bullets. Each bullet that is a topic of its own is a
 *     chapter: Goodwill and Change in Profit Sharing Ratio as CBSE lists them
 *     (NCERT folds both into Admission), Admission, Retirement and Death,
 *     Dissolution; then Share Capital and Debentures. Forfeiture and re-issue,
 *     a bullet of Accounting for Share Capital, is its own chapter so that
 *     neither runs past seven sub-topics.
 *   - Redemption of debentures is still printed in NCERT's Part II but is not
 *     in the syllabus beyond issue "with terms of redemption", so its methods
 *     are left out. So is what CBSE excludes by name: piecemeal distribution,
 *     sale to a company and insolvency on dissolution; interest on calls; TDS
 *     on debenture interest; exceptional and extraordinary items.
 *   - Computerised Accounting's chapters are CBSE's three headings. NCERT's
 *     book cuts the spreadsheet material into four chapters and has none for
 *     installing and using a CAS, which the syllabus keeps.
 *   - Business Studies: Financial Markets is Unit 10 of the 2026-27 syllabus
 *     and in the theory paper, though NCERT's rationalised Part II no longer
 *     prints it; it is kept. Marketing is the syllabus's unit heading and
 *     NCERT's chapter title; only the marks table says "Marketing Management".
 *   - Economics: Part A's chapters are CBSE's five units, each one NCERT
 *     chapter (NCERT's "National Income Accounting" and "Open Economy
 *     Macroeconomics" are CBSE's "National Income and Related Aggregates" and
 *     "Balance of Payments"). Part B prints three broad units over eight NCERT
 *     chapters, so its chapters are NCERT's eight; the rationalised book has no
 *     Poverty or Infrastructure chapter, and neither has the syllabus.
 *   - Spelling is Indian English (Organising, Demonetisation, Computerised)
 *     where CBSE's documents mix -ise and -ize.
 */
export const CBSE_TWELVE_COMMERCE: SeedSubject[] = [
  // ─────────────────────────────── Accountancy (055) ───────────────────────────────
  {
    name: 'Accountancy',
    units: [
      {
        name: 'Accounting for Partnership Firms and Companies',
        chapters: [
          {
            name: 'Accounting for Partnership: Basic Concepts',
            subtopics: [
              'Partnership: features and the partnership deed',
              'Indian Partnership Act 1932 in the absence of a deed',
              'Fixed and fluctuating capital accounts',
              "Interest on capital, drawings and partner's loan",
              'Profit and loss appropriation account',
              'Guarantee of profit to a partner',
              'Past adjustments',
            ],
          },
          {
            name: 'Goodwill: Nature and Valuation',
            subtopics: [
              'Goodwill: meaning and nature',
              'Factors affecting the value of goodwill',
              'Need for valuation of goodwill',
              'Average profit method',
              'Super profit method',
              'Capitalisation method',
            ],
          },
          {
            name: 'Change in Profit Sharing Ratio Among Existing Partners',
            subtopics: [
              'Sacrificing ratio and gaining ratio',
              'Revaluation of assets and reassessment of liabilities',
              'Treatment of reserves, accumulated profits and losses',
              'Revaluation account and balance sheet after the change',
            ],
          },
          {
            name: 'Admission of a Partner',
            subtopics: [
              'New profit sharing ratio and sacrificing ratio',
              'Treatment of goodwill as per AS 26',
              'Revaluation of assets and reassessment of liabilities',
              'Treatment of reserves, accumulated profits and losses',
              "Adjustment of partners' capital accounts",
              'Capital accounts and balance sheet of the new firm',
            ],
          },
          {
            name: 'Retirement and Death of a Partner',
            subtopics: [
              'New profit sharing ratio and gaining ratio',
              'Treatment of goodwill as per AS 26',
              'Revaluation, reserves and accumulated profits and losses',
              'Adjustment of capital accounts and the balance sheet',
              "Retiring partner's loan account",
              "Deceased partner's share of profit till the date of death",
              "Deceased partner's capital account and executor's account",
            ],
          },
          {
            name: 'Dissolution of Partnership Firm',
            subtopics: [
              'Dissolution of partnership and dissolution of the firm',
              'Types of dissolution of a firm',
              'Settlement of accounts on dissolution',
              'Realisation account',
              'Treatment of realisation expenses',
              "Partners' capital accounts and the cash or bank account",
            ],
          },
          {
            name: 'Accounting for Share Capital',
            subtopics: [
              'Companies and share capital: nature and types',
              'Issue of shares at par and at a premium',
              'Over-subscription and under-subscription of shares',
              'Calls in arrears and calls in advance',
              'Issue of shares for consideration other than cash',
              'Private placement, ESOP and sweat equity',
              'Disclosure of share capital in the balance sheet',
            ],
          },
          {
            name: 'Forfeiture and Re-issue of Shares',
            subtopics: [
              'Forfeiture of shares issued at par',
              'Forfeiture of shares issued at a premium',
              'Re-issue of forfeited shares',
              'Transfer of the gain on re-issue to capital reserve',
            ],
          },
          {
            name: 'Accounting for Debentures',
            subtopics: [
              'Debentures: meaning and types',
              'Issue of debentures at par, at a premium and at a discount',
              'Issue of debentures for consideration other than cash',
              'Issue of debentures with terms of redemption',
              'Debentures as collateral security',
              'Interest on debentures',
              'Writing off discount or loss on issue of debentures',
            ],
          },
        ],
      },
      {
        name: 'Financial Statement Analysis',
        chapters: [
          {
            name: 'Financial Statements of a Company',
            subtopics: [
              'Financial statements: meaning and nature',
              'Uses and importance of financial statements',
              'Balance sheet: major headings and sub-headings (Schedule III)',
              'Statement of profit and loss (Schedule III)',
            ],
          },
          {
            name: 'Analysis of Financial Statements',
            subtopics: [
              'Meaning and significance of financial statement analysis',
              'Objectives of financial statement analysis',
              'Limitations of financial statement analysis',
              'Tools of financial statement analysis',
              'Comparative statements',
              'Common size statements',
            ],
          },
          {
            name: 'Accounting Ratios',
            subtopics: [
              'Meaning, objectives and advantages of ratio analysis',
              'Classification of accounting ratios',
              'Liquidity ratios: current ratio and quick ratio',
              'Solvency ratios',
              'Activity (turnover) ratios',
              'Profitability ratios and return on investment',
            ],
          },
          {
            name: 'Cash Flow Statement',
            subtopics: [
              'Meaning, objectives and benefits of a cash flow statement',
              'Cash and cash equivalents',
              'Operating, investing and financing activities',
              'Cash flow from operating activities by the indirect method',
              'Cash flow from investing activities',
              'Cash flow from financing activities',
              'Preparing a cash flow statement as per AS 3',
            ],
          },
        ],
      },
      {
        name: 'Computerised Accounting',
        chapters: [
          {
            name: 'Overview of Computerised Accounting System',
            subtopics: [
              'Application of computers in accounting',
              'Features of a computerised accounting system',
              'Structure of a computerised accounting system',
              'Accounting software: generic, specific and tailored',
            ],
          },
          {
            name: 'Accounting Application of Electronic Spreadsheet',
            subtopics: [
              'Concept of an electronic spreadsheet',
              'Features of an electronic spreadsheet',
              'Bank reconciliation statement on a spreadsheet',
              'Asset accounting on a spreadsheet',
              'Loan repayment schedule on a spreadsheet',
              'Ratio analysis on a spreadsheet',
              'Graphs, charts and diagrams',
            ],
          },
          {
            name: 'Using Computerised Accounting System',
            subtopics: [
              'Installing a computerised accounting system',
              'Codification and hierarchy of account heads',
              'Creating accounts',
              'Data entry, validation and verification',
              'Adjusting entries, final accounts and closing entries',
              'Need for security and security features of the system',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Business Studies (054) ───────────────────────────────
  {
    name: 'Business Studies',
    units: [
      {
        name: 'Principles and Functions of Management',
        chapters: [
          {
            name: 'Nature and Significance of Management',
            subtopics: [
              'Management: concept, effectiveness and efficiency',
              'Objectives and importance of management',
              'Management as a science, an art and a profession',
              'Levels of management',
              'Functions of management',
              'Coordination: concept, features and importance',
            ],
          },
          {
            name: 'Principles of Management',
            subtopics: [
              'Principles of management: concept and nature',
              'Significance of principles of management',
              "Fayol's principles of management",
              "Taylor's scientific management: principles",
              'Techniques of scientific management',
              'Contributions of Fayol and Taylor compared',
            ],
          },
          {
            name: 'Business Environment',
            subtopics: [
              'Business environment: concept and features',
              'Importance of business environment',
              'Dimensions: economic, social, technological, political and legal',
              'Demonetisation: concept and features',
            ],
          },
          {
            name: 'Planning',
            subtopics: [
              'Planning: concept and features',
              'Importance of planning',
              'Limitations of planning',
              'Planning process',
              'Single-use and standing plans',
              'Objectives, strategy and policy',
              'Procedure, method, rule, budget and programme',
            ],
          },
          {
            name: 'Organising',
            subtopics: [
              'Organising: concept and importance',
              'Organising process',
              'Functional structure',
              'Divisional structure',
              'Formal and informal organisation',
              'Delegation: concept, elements and importance',
              'Decentralisation: concept and importance',
            ],
          },
          {
            name: 'Staffing',
            subtopics: [
              'Staffing: concept and importance',
              'Staffing as a part of human resource management',
              'Staffing process',
              'Recruitment: internal and external sources',
              'Selection process',
              'Training and development: concept and importance',
              'Methods of training: on the job and off the job',
            ],
          },
          {
            name: 'Directing',
            subtopics: [
              'Directing: concept and importance',
              'Elements of directing',
              "Motivation and Maslow's hierarchy of needs",
              'Financial and non-financial incentives',
              'Leadership: concept and styles',
              'Communication: concept, formal and informal',
              'Barriers to effective communication and overcoming them',
            ],
          },
          {
            name: 'Controlling',
            subtopics: [
              'Controlling: concept and importance',
              'Relationship between planning and controlling',
              'Steps in the process of control',
            ],
          },
        ],
      },
      {
        name: 'Business Finance and Marketing',
        chapters: [
          {
            name: 'Financial Management',
            subtopics: [
              'Financial management: concept, role and objectives',
              'Investment decision',
              'Financing decision',
              'Dividend decision',
              'Financial planning: concept and importance',
              'Capital structure and factors affecting it',
              'Fixed and working capital and factors affecting them',
            ],
          },
          {
            name: 'Financial Markets',
            subtopics: [
              'Financial markets: concept and functions',
              'Money market',
              'Capital market: primary and secondary markets',
              'Stock exchange: functions',
              'Trading procedure, depository services and demat accounts',
              'SEBI: objectives and functions',
            ],
          },
          {
            name: 'Marketing',
            subtopics: [
              'Marketing: concept and functions',
              'Marketing philosophies',
              'Marketing mix: concept and elements',
              'Product: branding, labelling and packaging',
              'Price and the factors determining it',
              'Physical distribution and channels of distribution',
              'Promotion mix and its elements',
            ],
          },
          {
            name: 'Consumer Protection',
            subtopics: [
              'Consumer protection: concept and importance',
              'Consumer Protection Act 2019: scope and who is a consumer',
              'Rights and responsibilities of consumers',
              'Who can file a complaint and against whom',
              'Redressal machinery under the Act',
              'Remedies available to consumers',
              'Consumer organisations and NGOs',
            ],
          },
        ],
      },
    ],
  },

  // ─────────────────────────────── Economics (030) ───────────────────────────────
  {
    name: 'Economics',
    units: [
      {
        name: 'Introductory Macroeconomics',
        chapters: [
          {
            name: 'National Income and Related Aggregates',
            subtopics: [
              'Meaning of macroeconomics',
              'Final and intermediate goods, consumption and capital goods',
              'Stocks and flows, gross investment and depreciation',
              'Circular flow of income in a two-sector model',
              'Product, expenditure and income methods of national income',
              'GNP, NNP, GDP and NDP at market price and factor cost',
              'Real and nominal GDP, GDP deflator, and GDP and welfare',
            ],
          },
          {
            name: 'Money and Banking',
            subtopics: [
              'Money: meaning and functions',
              'Supply of money: currency and demand deposits',
              'Money creation by commercial banks',
              'Functions of the central bank (RBI)',
              'Bank rate, CRR, SLR, repo and reverse repo rates',
              'Open market operations and margin requirements',
            ],
          },
          {
            name: 'Determination of Income and Employment',
            subtopics: [
              'Aggregate demand and its components',
              'Propensity to consume and to save: average and marginal',
              'Short-run equilibrium output',
              'Investment multiplier and its mechanism',
              'Full employment and involuntary unemployment',
              'Excess demand and deficient demand',
              'Measures to correct excess and deficient demand',
            ],
          },
          {
            name: 'Government Budget and the Economy',
            subtopics: [
              'Government budget: meaning, objectives and components',
              'Revenue receipts and capital receipts',
              'Revenue expenditure and capital expenditure',
              'Balanced, surplus and deficit budgets',
              'Measures of government deficit',
            ],
          },
          {
            name: 'Balance of Payments',
            subtopics: [
              'Balance of payments: current and capital account',
              'Balance of payments surplus and deficit',
              'Foreign exchange rate: fixed and flexible rates',
              'Determination of the exchange rate in a free market',
              'Merits and demerits of flexible and fixed exchange rates',
              'Managed floating exchange rate system',
            ],
          },
        ],
      },
      {
        name: 'Indian Economic Development',
        chapters: [
          {
            name: 'Indian Economy on the Eve of Independence',
            subtopics: [
              'Low level of economic development under colonial rule',
              'Agricultural sector under colonial rule',
              'Industrial sector under colonial rule',
              'Foreign trade under colonial rule',
              'Demographic condition and occupational structure',
              'Infrastructure under colonial rule',
            ],
          },
          {
            name: 'Indian Economy 1950-1990',
            subtopics: [
              'Indian economic system and goals of five year plans',
              'Land reforms and institutional aspects of agriculture',
              'Green revolution: the new agricultural strategy',
              'Industrial Policy Resolution 1956',
              'Small-scale industries: role and importance',
              'Trade policy: import substitution',
            ],
          },
          {
            name: 'Liberalisation, Privatisation and Globalisation: An Appraisal',
            subtopics: [
              'Background to the economic reforms of 1991',
              'Liberalisation: industrial, financial, tax and trade reforms',
              'Privatisation and disinvestment',
              'Globalisation, outsourcing and the WTO',
              'Indian economy during reforms: an appraisal',
              'Demonetisation: concept',
              'Goods and services tax (GST)',
            ],
          },
          {
            name: 'Human Capital Formation in India',
            subtopics: [
              'Human capital: meaning and sources',
              'Role of human capital in economic development',
              'Human capital and human development',
              'State of human capital formation in India',
              'Growth of the education sector in India',
            ],
          },
          {
            name: 'Rural Development',
            subtopics: [
              'Rural development: meaning and key issues',
              'Credit in rural areas',
              'Agricultural marketing',
              'Cooperatives in rural credit and marketing',
              'Diversification into productive activities',
              'Organic farming',
            ],
          },
          {
            name: 'Employment: Growth, Informalisation and Other Issues',
            subtopics: [
              'Workers, employment and the workforce participation rate',
              'Self-employed and hired workers',
              'Growth and changing structure of employment',
              'Formal and informal sectors and informalisation',
              'Unemployment and its types',
              'Government and employment generation',
            ],
          },
          {
            name: 'Environment and Sustainable Development',
            subtopics: [
              'Environment: meaning and functions',
              'Effects of economic development on resources and environment',
              "State of India's environment",
              'Global warming',
              'Sustainable development: meaning',
              'Strategies for sustainable development',
            ],
          },
          {
            name: 'Comparative Development Experiences of India and Its Neighbours',
            subtopics: [
              'Developmental paths of India, Pakistan and China',
              'Demographic indicators',
              'Gross domestic product and sectors',
              'Indicators of human development',
              'Development strategies: an appraisal',
            ],
          },
        ],
      },
    ],
  },
];
