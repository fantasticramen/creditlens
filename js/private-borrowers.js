/*
 * private-borrowers.js: sample private borrowers for CreditLens Private.
 * These companies and their owners are FICTIONAL. Figures are in $ millions.
 * Each one teaches a different lesson about lending to private companies.
 */
window.PRIVATE_BORROWERS = [
  {
    id: 'summit',
    name: 'Summit Comfort Partners',
    industry: 'business_services',
    sponsor: 'Ridgeline Capital (private equity)',
    description: 'HVAC repair and installation company built by buying 11 local businesses in three years. Lesson: aggressive add-backs make leverage look lower than it is.',
    periods: ['FY2023', 'FY2024', 'FY2025', 'LTM Sep-2026'],
    financials: {
      revenue: [142, 176, 214, 238],
      reportedEbitda: [15.8, 19.9, 24.6, 27.4],
      capex: [2.9, 3.4, 4.1, 4.5],
    },
    cash: 6,
    cashTaxes: 3.2,
    addBacks: [
      { description: 'Integration costs for acquired businesses', category: 'restructuring', amount: 2.1 },
      { description: 'Deal fees for three add-on acquisitions', category: 'transaction', amount: 1.4 },
      { description: 'Full-year EBITDA of businesses bought mid-year', category: 'acquisition', amount: 4.3 },
      { description: 'Expected purchasing savings, not yet achieved', category: 'synergies', amount: 3.8 },
      { description: 'Sponsor management fee', category: 'owner', amount: 0.8 },
      { description: 'Technician recruiting and training program', category: 'other', amount: 1.2 },
    ],
    loan: { amount: 205, otherDebt: 0, enterpriseValue: 480, spreadBps: 525, amortPct: 0.01, seniority: 'first-lien' },
    qualitative: { concentration: 2, cyclicality: 2, position: 3, management: 3, sponsor: 2 },
  },
  {
    id: 'brightpath',
    name: 'Brightpath Dental Partners',
    industry: 'healthcare_services',
    sponsor: 'Harborview Equity (private equity)',
    description: 'Runs 64 dental offices in four states. Steady demand and modest add-backs. Lesson: what a clean, well-supported deal looks like.',
    periods: ['FY2023', 'FY2024', 'FY2025', 'LTM Sep-2026'],
    financials: {
      revenue: [88, 97, 109, 115],
      reportedEbitda: [13.1, 14.8, 16.9, 17.8],
      capex: [3.0, 3.3, 3.8, 4.0],
    },
    cash: 4,
    cashTaxes: 1.6,
    addBacks: [
      { description: 'Start-up losses at 5 newly opened offices', category: 'nonrecurring', amount: 1.1 },
      { description: 'Signing bonuses to recruit dentists', category: 'other', amount: 0.6 },
      { description: 'Sponsor management fee', category: 'owner', amount: 0.5 },
      { description: 'Legal fees for the refinancing', category: 'transaction', amount: 0.4 },
    ],
    loan: { amount: 95, otherDebt: 0, enterpriseValue: 260, spreadBps: 500, amortPct: 0.01, seniority: 'first-lien' },
    qualitative: { concentration: 2, cyclicality: 1, position: 3, management: 2, sponsor: 2 },
  },
  {
    id: 'northstar',
    name: 'Northstar Fleet Software',
    industry: 'software',
    sponsor: 'Crestline Growth Partners (private equity)',
    description: 'Subscription software for trucking fleets, growing fast. Lesson: large "projected savings" add-backs hit the lender\'s cap.',
    periods: ['FY2023', 'FY2024', 'FY2025', 'LTM Sep-2026'],
    financials: {
      revenue: [41, 52, 64, 71],
      reportedEbitda: [6.2, 9.4, 13.8, 16.5],
      capex: [2.1, 2.6, 3.0, 3.2],
    },
    cash: 11,
    cashTaxes: 0.6,
    addBacks: [
      { description: 'Stock-based compensation', category: 'stockcomp', amount: 3.1 },
      { description: 'Expected savings from moving to a cheaper cloud provider', category: 'synergies', amount: 9.0 },
      { description: 'Fees for the recapitalization', category: 'transaction', amount: 0.9 },
    ],
    loan: { amount: 120, otherDebt: 0, enterpriseValue: 420, spreadBps: 575, amortPct: 0.01, seniority: 'first-lien' },
    qualitative: { concentration: 2, cyclicality: 2, position: 3, management: 3, sponsor: 2 },
  },
  {
    id: 'cascade',
    name: 'Cascade Specialty Coatings',
    industry: 'chemicals',
    sponsor: 'Family-owned',
    description: 'Industrial coatings maker with falling sales after a strong 2024. Lesson: a cyclical business asking for more than its cash flow supports.',
    periods: ['FY2023', 'FY2024', 'FY2025', 'LTM Sep-2026'],
    financials: {
      revenue: [205, 221, 198, 184],
      reportedEbitda: [31.2, 34.0, 25.1, 21.6],
      capex: [8.5, 9.1, 8.0, 7.4],
    },
    cash: 9,
    cashTaxes: 2.4,
    addBacks: [
      { description: 'Costs of closing the Ohio plant', category: 'restructuring', amount: 2.4 },
      { description: '"Temporary" raw material price increases', category: 'other', amount: 3.5 },
      { description: 'Owner pay above market rate', category: 'owner', amount: 1.2 },
    ],
    loan: { amount: 140, otherDebt: 12, enterpriseValue: 230, spreadBps: 575, amortPct: 0.025, seniority: 'first-lien' },
    qualitative: { concentration: 3, cyclicality: 5, position: 3, management: 3, sponsor: 4 },
  },
];
