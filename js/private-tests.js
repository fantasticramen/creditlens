/*
 * private-tests.js: unit tests for js/private-credit.js (CreditLens Private).
 * Uses the small test kit from tests.js.
 */
(function () {
  'use strict';
  const { test, assertEqual, assertClose, render } = window.TestKit;
  const PC = window.PrivateCredit;
  const POLICY = { sofr: 0.0375, maxLeverage: 5.5, minFccr: 1.25, maxLtv: 0.5, hurdleBps: 350 };

  function sample(id) { return JSON.parse(JSON.stringify(window.PRIVATE_BORROWERS.find(function (b) { return b.id === id; }))); }
  function analyze(b, policy) {
    const p = policy || POLICY;
    const adj = PC.adjustEbitda(PC.ltm(b, 'reportedEbitda'), b.addBacks);
    const m = PC.dealMetrics(b, adj, p);
    const rating = PC.riskRating(m, b.qualitative, b.loan.seniority);
    const tests = PC.creditTests(m, adj, rating, p, b.loan.spreadBps);
    return { adj: adj, m: m, rating: rating, tests: tests, decision: PC.decide(tests) };
  }
  // A simple borrower whose numbers are easy to check by hand.
  function simple() {
    return {
      periods: ['FY2024', 'FY2025'],
      financials: { revenue: [90, 100], reportedEbitda: [18, 20], capex: [4, 4] },
      cash: 5, cashTaxes: 2, addBacks: [],
      loan: { amount: 100, otherDebt: 0, enterpriseValue: 250, spreadBps: 500, amortPct: 0.01, seniority: 'first-lien' },
      qualitative: { concentration: 3, cyclicality: 3, position: 3, management: 3, sponsor: 3 },
    };
  }
  const P4 = Object.assign({}, POLICY, { sofr: 0.04 });

  test('Private: add-backs, accepted vs rejected', function () {
    const adj = PC.adjustEbitda(10, [{ category: 'transaction', amount: 2 }, { category: 'other', amount: 1 }]);
    assertClose(adj.management, 13); assertClose(adj.lender, 12); assertClose(adj.disallowed, 1);
    assertClose(adj.lenderHaircut, 1 / 13);
  });

  test('Private: projected savings are haircut, then capped at 20%', function () {
    const adj = PC.adjustEbitda(10, [{ category: 'synergies', amount: 10 }]);
    assertClose(adj.capLimit, 2, 1e-9, 'cap');
    assertClose(adj.capReduction, 3, 1e-9, 'cut by cap'); // 10 x 50% = 5 accepted, only 2 allowed
    assertClose(adj.lender, 12);
  });

  test('Private: analyst can override a default haircut', function () {
    const adj = PC.adjustEbitda(10, [{ category: 'restructuring', amount: 4, haircut: 0 }]);
    assertClose(adj.lender, 14);
  });

  test('Private: leverage, FCCR and loan-to-value', function () {
    const b = simple();
    const m = PC.dealMetrics(b, PC.adjustEbitda(20, []), P4);
    assertClose(m.rate, 0.09); assertClose(m.interest, 9); assertClose(m.amortization, 1);
    assertClose(m.lender.leverage, 5);
    assertClose(m.lender.fccr, (20 - 4 - 2) / (9 + 1)); // 1.40x
    assertClose(m.ltv, 0.4);
  });

  test('Private: debt capacity is the lower of the leverage and FCCR limits', function () {
    const m = PC.dealMetrics(simple(), PC.adjustEbitda(20, []), P4);
    assertClose(m.capacity.byLeverage, 110);            // 5.5 x 20
    assertClose(m.capacity.byFccr, (14 / 1.25) / 0.10); // 112
    assertClose(m.capacity.supportable, 110);
  });

  test('Private: EBITDA growth skips the overlapping LTM column', function () {
    assertClose(PC.ebitdaGrowth(sample('summit')), 24.6 / 19.9 - 1);
    assertClose(PC.ebitdaGrowth(simple()), 20 / 18 - 1);
  });

  test('Private: factor tiers and grade mapping', function () {
    const lev = PC.FIN_FACTORS.find(function (f) { return f.key === 'leverage'; });
    const fccr = PC.FIN_FACTORS.find(function (f) { return f.key === 'fccr'; });
    const trend = PC.FIN_FACTORS.find(function (f) { return f.key === 'trend'; });
    assertEqual(PC.tierFor(lev, 1.5), 1); assertEqual(PC.tierFor(lev, 4.5), 4); assertEqual(PC.tierFor(lev, 6), 5);
    assertEqual(PC.tierFor(fccr, 2.0), 2); assertEqual(PC.tierFor(fccr, 1.0), 5);
    assertEqual(PC.tierFor(trend, null), 3, 'unknown growth is neutral');
    assertEqual(PC.gradeFromScore(1), 1); assertEqual(PC.gradeFromScore(5), 10); assertEqual(PC.gradeFromScore(3), 6);
  });

  test('Private: expected loss = PD x LGD, higher for second lien', function () {
    const b = simple();
    const m = PC.dealMetrics(b, PC.adjustEbitda(20, []), P4);
    const first = PC.riskRating(m, b.qualitative, 'first-lien');
    const second = PC.riskRating(m, b.qualitative, 'second-lien');
    assertClose(first.expectedLoss, first.pd * 0.35);
    assertClose(second.expectedLoss, second.pd * 0.65);
    assertEqual(first.grade, second.grade, 'seniority changes loss, not default risk');
  });

  test('Private: decision rules', function () {
    assertEqual(PC.decide([{ label: 'A', status: 'pass' }]).decision, 'Approve');
    assertEqual(PC.decide([{ label: 'A', status: 'pass' }, { label: 'B', status: 'watch' }]).decision, 'Approve with conditions');
    assertEqual(PC.decide([{ label: 'A', status: 'watch' }, { label: 'B', status: 'fail' }]).decision, 'Decline or restructure');
  });

  test('Private sample: Brightpath (clean deal) is approved', function () {
    const a = analyze(sample('brightpath'));
    assertEqual(a.decision.decision, 'Approve');
  });

  test('Private sample: Summit (aggressive add-backs) gets conditions', function () {
    const a = analyze(sample('summit'));
    assertEqual(a.decision.decision, 'Approve with conditions');
    assertClose(a.adj.management, 41.0, 1e-9, 'management EBITDA');
    const quality = a.tests.find(function (t) { return t.key === 'quality'; });
    assertEqual(quality.status, 'watch', 'EBITDA quality');
  });

  test('Private sample: Northstar hits the savings cap', function () {
    const a = analyze(sample('northstar'));
    assertClose(a.adj.capReduction, 0.4, 1e-9, 'cap cut');
    assertClose(a.adj.lender, 24.6, 1e-9, 'lender EBITDA');
    assertEqual(a.decision.decision, 'Approve with conditions');
  });

  test('Private sample: Cascade (declining, over-levered) is declined', function () {
    const a = analyze(sample('cascade'));
    assertEqual(a.decision.decision, 'Decline or restructure');
    assertEqual(a.m.lender.fccr < 1, true, 'FCCR below 1.0x');
    assertEqual(a.m.capacity.supportable < 140, true, 'supportable loan below request');
  });

  test('Private: peer ratios skip missing SEC data', function () {
    const p = PC.peerMetrics({ ticker: 'X', name: 'X Corp', financials: { revenue: 1000, ebitda: 200, totalDebt: 0, interestExpense: 20, capex: 50 }, missing: ['totalDebt'] });
    assertEqual(p.leverage, null, 'missing debt gives no leverage');
    assertClose(p.margin, 0.2); assertClose(p.coverage, 10); assertClose(p.capexToRevenue, 0.05);
    assertClose(PC.median([3, 1, null, 2]), 2); assertClose(PC.median([1, 2, 3, 4]), 2.5);
    assertEqual(PC.median([null]), null);
  });

  test('Private: add-back categories are matched from free text', function () {
    assertEqual(PC.matchCategory('Pro forma acquisition EBITDA'), 'acquisition');
    assertEqual(PC.matchCategory('Run-rate cost savings'), 'synergies');
    assertEqual(PC.matchCategory('Stock-based compensation'), 'stockcomp');
    assertEqual(PC.matchCategory('xyz'), null);
  });

  test('Private: Excel template round trip keeps the numbers', function () {
    const original = sample('summit');
    const parsed = PC.parseTemplate(PC.buildTemplateRows(original));
    const b = parsed.borrower;
    assertEqual(parsed.warnings.length, 0, 'warnings');
    assertEqual(b.name, original.name); assertEqual(b.industry, original.industry);
    assertEqual(b.periods.join('|'), original.periods.join('|'));
    assertClose(b.loan.amount, 205); assertClose(b.loan.amortPct, 0.01); assertClose(b.cashTaxes, 3.2);
    assertEqual(b.addBacks.length, original.addBacks.length);
    assertClose(analyze(b).adj.lender, analyze(original).adj.lender, 1e-9, 'lender EBITDA');
  });

  test('Private: a file without a Financials sheet gives a clear error', function () {
    let message = '';
    try { PC.parseTemplate({ Borrower: [['Field', 'Value']] }); } catch (e) { message = e.message; }
    assertEqual(message.indexOf('Financials') !== -1, true, 'error mentions the missing sheet');
  });

  render();
})();
