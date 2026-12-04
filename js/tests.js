/*
 * tests.js: unit tests for the math in credit.js.
 * Open tests.html in a browser to run them. Every test should show PASS.
 */
(function () {
  'use strict';

  const C = window.Credit;
  const results = [];

  function test(name, fn) {
    try { fn(); results.push({ name: name, ok: true }); }
    catch (e) { results.push({ name: name, ok: false, error: e.message }); }
  }
  function assertEqual(actual, expected, msg) {
    if (actual !== expected) throw new Error((msg || '') + ' expected ' + expected + ', got ' + actual);
  }
  function assertClose(actual, expected, tol, msg) {
    if (Math.abs(actual - expected) > (tol || 1e-9)) throw new Error((msg || '') + ' expected ~' + expected + ', got ' + actual);
  }
  function company(id) {
    return window.SAMPLE_COMPANIES.find(function (c) { return c.id === id; });
  }
  function metric(key) {
    return C.METRICS.find(function (m) { return m.key === key; });
  }

  // ---- Ratios ----
  test('Ratios: Northwind leverage, coverage and FCF/debt', function () {
    const r = C.calcRatios(company('northwind').financials);
    assertClose(r.debtToEbitda, 1100 / 400);
    assertClose(r.interestCoverage, 400 / 55);
    assertClose(r.fcfToDebt, (300 - 130) / 1100);
    assertClose(r.debtToCapital, 1100 / 2200);
    assertClose(r.netDebt, 950);
  });

  test('Ratios: zero interest expense gives "not meaningful" (Infinity) coverage', function () {
    const f = Object.assign({}, company('summit').financials, { interestExpense: 0 });
    assertEqual(C.calcRatios(f).interestCoverage, Infinity);
  });

  test('Ratios: negative EBITDA with debt is treated as worst-case leverage', function () {
    const f = Object.assign({}, company('northwind').financials, { ebitda: -10 });
    assertEqual(C.calcRatios(f).debtToEbitda, Infinity);
    assertEqual(C.tierFor(metric('debtToEbitda'), Infinity), 6);
  });

  test('Ratios: zero revenue gives null margin, which scores tier 6', function () {
    const f = Object.assign({}, company('northwind').financials, { revenue: 0 });
    assertEqual(C.calcRatios(f).ebitdaMargin, null);
    assertEqual(C.tierFor(metric('ebitdaMargin'), null), 6);
  });

  // ---- Tiers ----
  test('Tiers: Debt/EBITDA boundaries (lower is better)', function () {
    const m = metric('debtToEbitda');
    assertEqual(C.tierFor(m, 1.49), 1);
    assertEqual(C.tierFor(m, 1.5), 2);
    assertEqual(C.tierFor(m, 2.99), 3);
    assertEqual(C.tierFor(m, 4.99), 5);
    assertEqual(C.tierFor(m, 5), 6);
  });

  test('Tiers: EBITDA/Interest boundaries (higher is better)', function () {
    const m = metric('interestCoverage');
    assertEqual(C.tierFor(m, 15), 1);
    assertEqual(C.tierFor(m, 14.9), 2);
    assertEqual(C.tierFor(m, 2), 5);
    assertEqual(C.tierFor(m, 1.9), 6);
    assertEqual(C.tierFor(m, Infinity), 1);
  });

  test('Rating bands map weighted scores to letters', function () {
    assertEqual(C.RATING_SCALE[C.ratingIndexFromScore(1.0)], 'AAA');
    assertEqual(C.RATING_SCALE[C.ratingIndexFromScore(1.5)], 'AAA');
    assertEqual(C.RATING_SCALE[C.ratingIndexFromScore(3.1)], 'BBB');
    assertEqual(C.RATING_SCALE[C.ratingIndexFromScore(5.0000000001)], 'B');
    assertEqual(C.RATING_SCALE[C.ratingIndexFromScore(6)], 'CCC');
  });

  // ---- Altman ----
  test('Altman Z (public): matches the 1968 formula for Northwind', function () {
    const f = company('northwind').financials;
    const a = C.altmanZ(f, 'public');
    const expected = 1.2 * (250 / 2600) + 1.4 * (600 / 2600) + 3.3 * (280 / 2600) + 0.6 * (2200 / 1500) + 1.0 * (2400 / 2600);
    assertClose(a.z, expected);
    assertEqual(a.zone, 'grey');
  });

  test("Altman Z'' (private): Harbor Point is in the distress zone", function () {
    const f = company('harbor').financials;
    const a = C.altmanZ(f, 'private');
    const expected = 6.56 * (80 / 2300) + 3.26 * (-150 / 2300) + 6.72 * (140 / 2300) + 1.05 * (520 / 1780);
    assertClose(a.z, expected);
    assertEqual(a.zone, 'distress');
  });

  test('Altman: returns null when total assets are zero', function () {
    const f = Object.assign({}, company('northwind').financials, { totalAssets: 0 });
    assertEqual(C.altmanZ(f, 'public'), null);
  });

  // ---- Implied ratings of the sample companies ----
  test('Sample ratings: Summit AA, Northwind BBB, Cedar BB', function () {
    ['summit:AA', 'northwind:BBB', 'cedar:BB'].forEach(function (pair) {
      const id = pair.split(':')[0], rating = pair.split(':')[1];
      const c = company(id);
      assertEqual(C.scoreCompany(c.financials, c.altmanModel).rating, rating, id + ':');
    });
  });

  test('Sample ratings: Harbor scores B, and the Altman overlay lowers it to CCC', function () {
    const c = company('harbor');
    const s = C.scoreCompany(c.financials, c.altmanModel);
    assertEqual(s.baseRating, 'B');
    assertEqual(s.rating, 'CCC');
    assertEqual(s.investmentGrade, false);
  });

  // ---- Stress test ----
  test('Stress: 20% EBITDA decline and +200bp on half the debt', function () {
    const f = company('northwind').financials;
    const s = C.stressFinancials(f, { ebitdaDecline: 0.2, rateShockBps: 200, floatingShare: 0.5 });
    assertClose(s.ebitda, 320);
    assertClose(s.ebit, 200);
    assertClose(s.interestExpense, 55 + 1100 * 0.5 * 0.02);
    assertEqual(f.ebitda, 400, 'original financials must not change:');
  });

  test('Stress: no shock leaves the financials unchanged', function () {
    const f = company('cedar').financials;
    const s = C.stressFinancials(f, { ebitdaDecline: 0, rateShockBps: 0, floatingShare: 1 });
    assertClose(s.ebitda, f.ebitda);
    assertClose(s.interestExpense, f.interestExpense);
  });

  // ---- Loan schedule ----
  const LOAN = { amount: 200, rate: 0.08, years: 5, amortPct: 0.10, ebitdaGrowth: 0, maxLeverage: 4, minCoverage: 3 };

  test('Loan schedule: amortizes 10% a year with a balloon at maturity', function () {
    const rows = C.loanSchedule(company('northwind').financials, LOAN);
    assertEqual(rows.length, 6); // closing + 5 years
    assertClose(rows[1].amortization, 20);
    assertClose(rows[1].interest, 16);
    assertClose(rows[1].endingBalance, 180);
    assertClose(rows[5].beginningBalance, 120); // 200 minus four $20M payments
    assertClose(rows[5].balloon, 100);          // 120 minus the final $20M payment
    assertClose(rows[5].endingBalance, 0);
  });

  test('Loan schedule: total principal repaid equals the loan amount', function () {
    const rows = C.loanSchedule(company('cedar').financials, LOAN);
    const repaid = rows.reduce(function (s, r) { return s + r.amortization + r.balloon; }, 0);
    assertClose(repaid, 200);
  });

  test('Loan schedule: closing leverage and covenant test', function () {
    const rows = C.loanSchedule(company('northwind').financials, LOAN);
    assertClose(rows[0].leverage, 1300 / 400);
    assertEqual(rows[0].leveragePass, true);
    assertClose(rows[0].cushion, Math.min(1 - 1300 / (4 * 400), 1 - (3 * (55 + 16)) / 400));
  });

  test('Loan schedule: oversized loan breaches the leverage covenant', function () {
    const big = Object.assign({}, LOAN, { amount: 1000 });
    const rows = C.loanSchedule(company('northwind').financials, big);
    assertEqual(rows[0].leveragePass, false);
    const c = company('northwind');
    const pf = C.scoreCompany(C.proFormaWithLoan(c.financials, big), c.altmanModel);
    assertEqual(C.recommend(pf, rows).tone, 'bad');
  });

  test('Recommendation: strong borrower with a small loan is approved', function () {
    const c = company('summit');
    const loan = Object.assign({}, LOAN, { amount: 50 });
    const pf = C.scoreCompany(C.proFormaWithLoan(c.financials, loan), c.altmanModel);
    assertEqual(C.recommend(pf, C.loanSchedule(c.financials, loan)).decision, 'Approve');
  });

  // ---- Output ----
  function renderResults() {
    const passed = results.filter(function (r) { return r.ok; }).length;
    const summary = document.getElementById('summary');
    summary.textContent = passed + ' of ' + results.length + ' tests passed';
    summary.className = passed === results.length ? 'ok' : 'fail';
    document.getElementById('results').innerHTML = results.map(function (r) {
      return '<li class="' + (r.ok ? 'ok' : 'fail') + '"><strong>' + (r.ok ? 'PASS' : 'FAIL') + '</strong> ' + r.name +
        (r.ok ? '' : '<br><code>' + r.error + '</code>') + '</li>';
    }).join('');
    window.TEST_RESULTS = { passed: passed, total: results.length, results: results };
  }
  renderResults();

  // Shared with sec-tests.js, which adds the SEC data tests.
  window.TestKit = { test: test, assertEqual: assertEqual, assertClose: assertClose, render: renderResults };
})();
