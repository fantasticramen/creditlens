/*
 * companies.js: sample companies to analyze.
 * These companies are FICTIONAL. Figures are in $ millions for one fiscal year and
 * were chosen to show a range of credit quality, from strong to distressed.
 */
window.SAMPLE_COMPANIES = [
  {
    id: 'summit',
    name: 'Summit Software Holdings',
    sector: 'Enterprise software',
    altmanModel: 'private',
    description: 'Recurring-revenue software company with high margins, low debt and a large cash balance.',
    financials: {
      revenue: 900, ebitda: 225, ebit: 190, interestExpense: 12,
      cash: 400, currentAssets: 650, currentLiabilities: 300,
      totalAssets: 1500, totalLiabilities: 600, totalDebt: 400,
      retainedEarnings: 500, bookEquity: 900,
      operatingCashFlow: 200, capex: 30, marketCap: 4500,
    },
  },
  {
    id: 'northwind',
    name: 'Northwind Packaging Co.',
    sector: 'Industrial manufacturing',
    altmanModel: 'public',
    description: 'Publicly traded packaging manufacturer with steady demand, moderate leverage and heavy capex.',
    financials: {
      revenue: 2400, ebitda: 400, ebit: 280, interestExpense: 55,
      cash: 150, currentAssets: 700, currentLiabilities: 450,
      totalAssets: 2600, totalLiabilities: 1500, totalDebt: 1100,
      retainedEarnings: 600, bookEquity: 1100,
      operatingCashFlow: 300, capex: 130, marketCap: 2200,
    },
  },
  {
    id: 'cedar',
    name: 'Cedar Valley Health Systems',
    sector: 'Healthcare services',
    altmanModel: 'private',
    description: 'Regional hospital and clinic operator. Stable revenue, but leverage is elevated after acquisitions.',
    financials: {
      revenue: 1800, ebitda: 270, ebit: 190, interestExpense: 60,
      cash: 90, currentAssets: 520, currentLiabilities: 400,
      totalAssets: 2100, totalLiabilities: 1350, totalDebt: 1000,
      retainedEarnings: 300, bookEquity: 750,
      operatingCashFlow: 200, capex: 90, marketCap: 1400,
    },
  },
  {
    id: 'harbor',
    name: 'Harbor Point Retail Group',
    sector: 'Specialty retail',
    altmanModel: 'private',
    description: 'Private-equity-owned retailer with thin margins, high leverage and accumulated losses.',
    financials: {
      revenue: 3200, ebitda: 260, ebit: 140, interestExpense: 92,
      cash: 60, currentAssets: 900, currentLiabilities: 820,
      totalAssets: 2300, totalLiabilities: 1780, totalDebt: 1200,
      retainedEarnings: -150, bookEquity: 520,
      operatingCashFlow: 170, capex: 95, marketCap: 400,
    },
  },
];
