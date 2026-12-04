/*
 * credit.js: all of the financial math for CreditLens.
 *
 * This file contains only pure functions (numbers in, numbers out) and no
 * page or DOM code, which makes it easy to test (see tests.html).
 * All money figures are in $ millions.
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------------------
  // 1. Rating scale and scorecard settings
  // ---------------------------------------------------------------------------

  // Simplified letter-grade scale, strongest to weakest.
  // BBB and above is "investment grade"; BB and below is "high yield".
  const RATING_SCALE = ['AAA', 'AA', 'A', 'BBB', 'BB', 'B', 'CCC'];

  // Upper bound of the weighted tier score for each rating.
  // A weighted score of 1.0 to 1.5 is AAA, above 1.5 to 2.1 is AA, and so on.
  // Anything above the last band (5.1) is CCC.
  const RATING_BANDS = [1.5, 2.1, 2.8, 3.5, 4.3, 5.1];

  // Each metric is placed in a tier from 1 (strongest) to 6 (weakest).
  // `cuts` are the five tier boundaries. The leverage cut-offs loosely follow the
  // financial-risk tables that rating agencies publish; the rest are
  // illustrative. Weights add up to 100%.
  const METRICS = [
    {
      key: 'debtToEbitda', label: 'Debt / EBITDA', weight: 0.30, higherIsBetter: false,
      cuts: [1.5, 2, 3, 4, 5], format: 'x',
      explain: 'Years of EBITDA needed to repay all debt. The main leverage measure in credit.',
    },
    {
      key: 'interestCoverage', label: 'EBITDA / Interest', weight: 0.25, higherIsBetter: true,
      cuts: [15, 10, 6, 3, 2], format: 'x',
      explain: 'How many times operating earnings cover interest payments.',
    },
    {
      key: 'fcfToDebt', label: 'Free cash flow / Debt', weight: 0.20, higherIsBetter: true,
      cuts: [0.40, 0.25, 0.15, 0.10, 0.05], format: 'pct',
      explain: 'Share of debt that could be repaid each year from free cash flow.',
    },
    {
      key: 'debtToCapital', label: 'Debt / Capital', weight: 0.10, higherIsBetter: false,
      cuts: [0.25, 0.35, 0.45, 0.55, 0.70], format: 'pct',
      explain: 'Portion of the capital structure funded by lenders rather than owners.',
    },
    {
      key: 'ebitdaMargin', label: 'EBITDA margin', weight: 0.15, higherIsBetter: true,
      cuts: [0.30, 0.20, 0.15, 0.10, 0.05], format: 'pct',
      explain: 'Profitability: a thicker margin absorbs downturns better.',
    },
  ];

  // ---------------------------------------------------------------------------
  // 2. Ratios
  // ---------------------------------------------------------------------------

  /**
   * Calculate the key credit ratios from one year of financials.
   * Edge cases:
   *   - null means the ratio cannot be calculated (for example, dividing by zero revenue).
   *   - Infinity means "not meaningful": no interest expense, no debt, or EBITDA <= 0.
   */
  function calcRatios(f) {
    const netDebt = f.totalDebt - f.cash;
    const fcf = f.operatingCashFlow - f.capex; // free cash flow
    const capital = f.totalDebt + f.bookEquity;

    let debtToEbitda;
    if (f.ebitda > 0) debtToEbitda = f.totalDebt / f.ebitda;
    else debtToEbitda = f.totalDebt > 0 ? Infinity : 0; // negative EBITDA = worst case

    return {
      netDebt,
      fcf,
      debtToEbitda,
      netDebtToEbitda: f.ebitda > 0 ? netDebt / f.ebitda : null,
      interestCoverage: f.interestExpense > 0 ? f.ebitda / f.interestExpense : Infinity,
      ebitCoverage: f.interestExpense > 0 ? f.ebit / f.interestExpense : Infinity,
      fcfToDebt: f.totalDebt > 0 ? fcf / f.totalDebt : Infinity,
      debtToCapital: capital > 0 ? f.totalDebt / capital : Infinity,
      ebitdaMargin: f.revenue > 0 ? f.ebitda / f.revenue : null,
      currentRatio: f.currentLiabilities > 0 ? f.currentAssets / f.currentLiabilities : null,
    };
  }

  /** Place one metric value in a tier from 1 (strongest) to 6 (weakest). */
  function tierFor(metric, value) {
    if (value === null || value === undefined || Number.isNaN(value)) return 6; // unknown: be conservative
    for (let i = 0; i < metric.cuts.length; i++) {
      const cut = metric.cuts[i];
      const passes = metric.higherIsBetter ? value >= cut : value < cut;
      if (passes) return i + 1;
    }
    return 6;
  }

  /** Convert a weighted tier score (1 to 6) into an index on RATING_SCALE. */
  function ratingIndexFromScore(score) {
    // Round to 4 decimals so floating-point noise (5.0000000001) can't flip a band.
    const s = Math.round(score * 10000) / 10000;
    for (let i = 0; i < RATING_BANDS.length; i++) {
      if (s <= RATING_BANDS[i]) return i;
    }
    return RATING_SCALE.length - 1;
  }

  // ---------------------------------------------------------------------------
  // 3. Altman Z-score (bankruptcy-risk model)
  // ---------------------------------------------------------------------------

  /**
   * model = 'public':  original 1968 Z-score for public manufacturers.
   * model = 'private': Z''-score (1995) for non-manufacturers and private firms.
   *                   It replaces market value with book equity and drops sales/assets.
   */
  function altmanZ(f, model) {
    if (!(f.totalAssets > 0) || !(f.totalLiabilities > 0)) return null;
    const ta = f.totalAssets;
    const x1 = (f.currentAssets - f.currentLiabilities) / ta; // working capital / assets
    const x2 = f.retainedEarnings / ta;                       // accumulated profitability
    const x3 = f.ebit / ta;                                   // operating return on assets

    let z, safe, distress, components;
    if (model === 'public') {
      const x4 = f.marketCap / f.totalLiabilities;            // market cushion over liabilities
      const x5 = f.revenue / ta;                              // asset turnover
      z = 1.2 * x1 + 1.4 * x2 + 3.3 * x3 + 0.6 * x4 + 1.0 * x5;
      safe = 2.99; distress = 1.81;
      components = { x1, x2, x3, x4, x5 };
    } else {
      const x4 = f.bookEquity / f.totalLiabilities;
      z = 6.56 * x1 + 3.26 * x2 + 6.72 * x3 + 1.05 * x4;
      safe = 2.6; distress = 1.1;
      components = { x1, x2, x3, x4 };
    }

    let zone = 'grey';
    if (z > safe) zone = 'safe';
    else if (z < distress) zone = 'distress';

    return { z, zone, safe, distress, model, components };
  }

  // ---------------------------------------------------------------------------
  // 4. Scorecard: ratios -> implied rating
  // ---------------------------------------------------------------------------

  function scoreCompany(f, altmanModel) {
    const ratios = calcRatios(f);
    const rows = METRICS.map(function (m) {
      const value = ratios[m.key];
      return Object.assign({}, m, { value: value, tier: tierFor(m, value) });
    });
    const weightedScore = rows.reduce(function (sum, r) { return sum + r.tier * r.weight; }, 0);

    let index = ratingIndexFromScore(weightedScore);
    const baseRating = RATING_SCALE[index];

    // Qualitative overlay: a distress-zone Z-score costs one rating category.
    const altman = altmanZ(f, altmanModel);
    let overlay = null;
    if (altman && altman.zone === 'distress' && index < RATING_SCALE.length - 1) {
      index += 1;
      overlay = 'Lowered one category because the Altman Z-score is in the distress zone.';
    }

    return {
      ratios: ratios,
      rows: rows,
      weightedScore: weightedScore,
      baseRating: baseRating,
      rating: RATING_SCALE[index],
      ratingIndex: index,
      investmentGrade: index <= RATING_SCALE.indexOf('BBB'),
      altman: altman,
      overlay: overlay,
    };
  }

  // ---------------------------------------------------------------------------
  // 5. Stress test
  // ---------------------------------------------------------------------------

  /**
   * Shock the financials with an EBITDA decline and an interest-rate rise.
   *   ebitdaDecline: 0.20 means EBITDA falls 20%.
   *   rateShockBps:  200 means rates rise 2.00 percentage points.
   *   floatingShare: share of debt at floating rates, which reprices with the shock.
   * Depreciation is held constant, so EBIT falls by the same dollar amount as EBITDA.
   * Operating cash flow falls by the lost EBITDA plus the extra interest (taxes ignored).
   */
  function stressFinancials(f, s) {
    const lostEbitda = f.ebitda * s.ebitdaDecline;
    const extraInterest = f.totalDebt * s.floatingShare * (s.rateShockBps / 10000);
    return Object.assign({}, f, {
      ebitda: f.ebitda - lostEbitda,
      ebit: f.ebit - lostEbitda,
      interestExpense: f.interestExpense + extraInterest,
      operatingCashFlow: f.operatingCashFlow - lostEbitda - extraInterest,
    });
  }

  // ---------------------------------------------------------------------------
  // 6. New loan: pro forma, amortization schedule and covenant tests
  // ---------------------------------------------------------------------------

  /**
   * Financials after the company borrows `loan.amount`. The proceeds are assumed to
   * fund an investment, so assets and liabilities rise by the same amount. As a
   * conservative assumption, no extra EBITDA is credited from the investment.
   */
  function proFormaWithLoan(f, loan) {
    const newInterest = loan.amount * loan.rate;
    return Object.assign({}, f, {
      totalDebt: f.totalDebt + loan.amount,
      totalAssets: f.totalAssets + loan.amount,
      totalLiabilities: f.totalLiabilities + loan.amount,
      interestExpense: f.interestExpense + newInterest,
      operatingCashFlow: f.operatingCashFlow - newInterest,
    });
  }

  /**
   * Year-by-year schedule for a term loan, tested against two financial covenants:
   *   - Maximum total leverage (Debt / EBITDA)
   *   - Minimum interest coverage (EBITDA / Interest)
   * Existing debt is assumed to stay flat (refinanced at maturity). EBITDA grows at
   * `loan.ebitdaGrowth` a year. The loan amortizes `loan.amortPct` of the original
   * amount each year, with the remaining balance (the "balloon") due at maturity.
   * Year 0 is the closing date.
   */
  function loanSchedule(f, loan) {
    const rows = [];
    const scheduledPayment = loan.amount * loan.amortPct;
    const capexToEbitda = f.ebitda > 0 ? f.capex / f.ebitda : 0;
    let balance = loan.amount;

    for (let year = 0; year <= loan.years; year++) {
      const ebitda = f.ebitda * Math.pow(1 + loan.ebitdaGrowth, year);
      let beginning = balance, interest = 0, amortization = 0, balloon = 0;

      if (year > 0) {
        interest = beginning * loan.rate;
        amortization = Math.min(scheduledPayment, beginning);
        if (year === loan.years) balloon = beginning - amortization;
        balance = beginning - amortization - balloon;
      }

      const totalDebt = f.totalDebt + balance;
      // At closing, show a full year of interest on the new loan (run-rate).
      const loanInterest = year === 0 ? loan.amount * loan.rate : interest;
      const totalInterest = f.interestExpense + loanInterest;
      const leverage = ebitda > 0 ? totalDebt / ebitda : Infinity;
      const coverage = totalInterest > 0 ? ebitda / totalInterest : Infinity;

      // Debt service coverage: cash available after capex vs. interest + scheduled principal.
      // The balloon is excluded and flagged separately as refinancing risk.
      const debtService = totalInterest + (year === 0 ? scheduledPayment : amortization);
      const dscr = debtService > 0 ? (ebitda * (1 - capexToEbitda)) / debtService : Infinity;

      // EBITDA cushion: how far EBITDA could fall before the tighter covenant breaks.
      const leverageCushion = ebitda > 0 ? 1 - totalDebt / (loan.maxLeverage * ebitda) : -1;
      const coverageCushion = ebitda > 0 ? 1 - (loan.minCoverage * totalInterest) / ebitda : -1;

      rows.push({
        year: year,
        ebitda: ebitda,
        beginningBalance: year === 0 ? 0 : beginning,
        interest: interest,
        amortization: amortization,
        balloon: balloon,
        endingBalance: balance,
        totalDebt: totalDebt,
        leverage: leverage,
        coverage: coverage,
        dscr: dscr,
        leveragePass: leverage <= loan.maxLeverage,
        coveragePass: coverage >= loan.minCoverage,
        cushion: Math.min(leverageCushion, coverageCushion),
      });
    }
    return rows;
  }

  // ---------------------------------------------------------------------------
  // 7. Lending recommendation (simple, rule-based)
  // ---------------------------------------------------------------------------

  /** [0, 1, 2] -> "at closing and in years 1, 2" */
  function describeYears(years) {
    const parts = [];
    if (years.indexOf(0) !== -1) parts.push('at closing');
    const later = years.filter(function (y) { return y > 0; });
    if (later.length) parts.push('in year' + (later.length > 1 ? 's ' : ' ') + later.join(', '));
    return parts.join(' and ');
  }

  function recommend(proForma, schedule) {
    const breaches = schedule.filter(function (r) { return !r.leveragePass || !r.coveragePass; });
    const minCushion = Math.min.apply(null, schedule.map(function (r) { return r.cushion; }));

    if (breaches.length > 0) {
      return {
        decision: 'Decline or restructure', tone: 'bad', minCushion: minCushion,
        reason: 'Covenants are breached ' + describeYears(breaches.map(function (r) { return r.year; })) +
          '. Reduce the loan amount, lengthen amortization or reset covenant levels.',
      };
    }
    if (proForma.investmentGrade && minCushion >= 0.20) {
      return {
        decision: 'Approve', tone: 'good', minCushion: minCushion,
        reason: 'Investment-grade profile after the new loan, and covenants hold with at least 20% EBITDA cushion every year.',
      };
    }
    if (proForma.ratingIndex <= RATING_SCALE.indexOf('B')) {
      return {
        decision: 'Approve with conditions', tone: 'warn', minCushion: minCushion,
        reason: 'Covenants hold, but the pro forma profile is ' +
          (proForma.investmentGrade ? 'investment grade with thin headroom' : 'high yield') +
          '. Consider security over assets, tighter reporting and a cash sweep.',
      };
    }
    return {
      decision: 'Decline or restructure', tone: 'bad', minCushion: minCushion,
      reason: 'Covenants hold on paper, but the pro forma credit profile is too weak (' + proForma.rating + ').',
    };
  }

  // ---------------------------------------------------------------------------

  const Credit = {
    RATING_SCALE: RATING_SCALE,
    RATING_BANDS: RATING_BANDS,
    METRICS: METRICS,
    calcRatios: calcRatios,
    tierFor: tierFor,
    ratingIndexFromScore: ratingIndexFromScore,
    altmanZ: altmanZ,
    scoreCompany: scoreCompany,
    stressFinancials: stressFinancials,
    proFormaWithLoan: proFormaWithLoan,
    loanSchedule: loanSchedule,
    recommend: recommend,
  };

  global.Credit = Credit;
  if (typeof module !== 'undefined' && module.exports) module.exports = Credit;
})(typeof window !== 'undefined' ? window : globalThis);
