/*
 * sec-tests.js: unit tests for the SEC data mapping in lib/sec.js.
 * They use a small hand-made "company facts" file shaped like the SEC's, so they
 * run without an internet connection.
 */
import { extractFinancials, classifySic, getCompany } from '../lib/sec.js';

const { test, assertEqual, assertClose, render } = window.TestKit;

const FY = '2025-12-31', PRIOR = '2024-12-31';
const ACCN = '0000000001-26-000010', OLD_ACCN = '0000000001-25-000010';

// One XBRL fact. Duration facts have a start date; balance-sheet facts don't.
function fact(val, end, opts) {
  opts = opts || {};
  return Object.assign({
    val: val, end: end, accn: end === FY ? ACCN : OLD_ACCN, fy: 2025, fp: 'FY', form: '10-K',
    filed: end === FY ? '2026-02-15' : '2025-02-14',
  }, opts);
}
const year = (val, end) => fact(val, end, { start: end === FY ? '2025-01-01' : '2024-01-01' });
const usd = (...facts) => ({ units: { USD: facts } });

function sampleFacts() {
  return {
    cik: 1, entityName: 'Test Manufacturing Corp',
    facts: {
      'us-gaap': {
        // Revenue: the first-choice tag was only used in an older year, so the second tag must be used.
        Revenues: usd(year(4000e6, PRIOR)),
        RevenueFromContractWithCustomerExcludingAssessedTax: usd(
          year(5000e6, FY), year(4000e6, PRIOR),
          fact(1300e6, FY, { start: '2025-10-01' })), // a quarter: must be ignored
        OperatingIncomeLoss: usd(year(600e6, FY), year(500e6, PRIOR)),
        DepreciationDepletionAndAmortization: usd(year(200e6, FY)),
        // No interest expense tag at all: should fall back to interest paid.
        InterestPaidNet: usd(year(80e6, FY)),
        CashAndCashEquivalentsAtCarryingValue: usd(fact(300e6, FY), fact(250e6, PRIOR)),
        AssetsCurrent: usd(fact(1500e6, FY)),
        LiabilitiesCurrent: usd(fact(1000e6, FY)),
        Assets: usd(fact(6000e6, FY), fact(5500e6, PRIOR)),
        Liabilities: usd(fact(4000e6, FY)),
        StockholdersEquity: usd(fact(2000e6, FY)),
        RetainedEarningsAccumulatedDeficit: usd(fact(1200e6, FY)),
        NetCashProvidedByUsedInOperatingActivities: usd(year(700e6, FY)),
        PaymentsToAcquirePropertyPlantAndEquipment: usd(year(250e6, FY)),
        LongTermDebtNoncurrent: usd(fact(1800e6, FY)),
        LongTermDebtCurrent: usd(fact(150e6, FY)),
        ShortTermBorrowings: usd(fact(50e6, FY)),
      },
      dei: {
        EntityPublicFloat: { units: { USD: [fact(7500e6, '2025-06-30', { accn: ACCN })] } },
      },
    },
  };
}

test('SEC: uses the latest fiscal year and converts to $ millions', function () {
  const d = extractFinancials(sampleFacts());
  assertEqual(d.fiscalYearEnd, FY);
  assertEqual(d.accession, ACCN);
  assertEqual(d.financials.totalAssets, 6000);
  assertEqual(d.financials.cash, 300);
});

test('SEC: falls back to the next revenue tag and ignores quarterly figures', function () {
  const d = extractFinancials(sampleFacts());
  assertEqual(d.financials.revenue, 5000);
  assertEqual(d.sources.revenue, 'RevenueFromContractWithCustomerExcludingAssessedTax');
});

test('SEC: EBITDA = operating income + depreciation & amortization', function () {
  assertEqual(extractFinancials(sampleFacts()).financials.ebitda, 800);
});

test('SEC: total debt = long-term (noncurrent + current) + short-term borrowings', function () {
  const d = extractFinancials(sampleFacts());
  assertEqual(d.financials.totalDebt, 2000);
  assertEqual(d.estimated.indexOf('totalDebt') !== -1, true);
});

test('SEC: without a ShortTermBorrowings total, short-term pieces are added up', function () {
  const facts = sampleFacts();
  const g = facts.facts['us-gaap'];
  delete g.ShortTermBorrowings;
  g.CommercialPaper = usd(fact(30e6, FY));
  g.ShortTermNonBankLoansAndNotesPayable = usd(fact(20e6, FY));
  assertEqual(extractFinancials(facts).financials.totalDebt, 2000);
});

test('SEC: no debt tags at all leaves debt missing with an explanation', function () {
  const facts = sampleFacts();
  const g = facts.facts['us-gaap'];
  ['LongTermDebtNoncurrent', 'LongTermDebtCurrent', 'ShortTermBorrowings'].forEach(function (k) { delete g[k]; });
  const d = extractFinancials(facts);
  assertEqual(d.financials.totalDebt, null);
  assertEqual(d.notes.some(function (n) { return n.indexOf('custom labels') !== -1; }), true);
});

test('SEC: uses interest paid when interest expense is not reported, and flags it', function () {
  const d = extractFinancials(sampleFacts());
  assertEqual(d.financials.interestExpense, 80);
  assertEqual(d.estimated.indexOf('interestExpense') !== -1, true);
});

test('SEC: market value comes from the public float and is flagged as an estimate', function () {
  const d = extractFinancials(sampleFacts());
  assertEqual(d.financials.marketCap, 7500);
  assertEqual(d.estimated.indexOf('marketCap') !== -1, true);
});

test('SEC: missing values are null and listed', function () {
  const facts = sampleFacts();
  delete facts.facts['us-gaap'].RetainedEarningsAccumulatedDeficit;
  const d = extractFinancials(facts);
  assertEqual(d.financials.retainedEarnings, null);
  assertEqual(d.missing.join(','), 'retainedEarnings');
});

test('SEC: no D&A means EBITDA = operating income, flagged as an estimate', function () {
  const facts = sampleFacts();
  delete facts.facts['us-gaap'].DepreciationDepletionAndAmortization;
  const d = extractFinancials(facts);
  assertEqual(d.financials.ebitda, 600);
  assertEqual(d.estimated.indexOf('ebitda') !== -1, true);
});

test('SEC: a company with no 10-K balance sheet is rejected with a clear error', function () {
  let message = '';
  try { extractFinancials({ facts: { 'us-gaap': {} } }); } catch (e) { message = e.message; }
  assertEqual(message.indexOf('No 10-K balance sheet') === 0, true);
});

test('SEC: industry codes pick the Altman model and exclude financial companies', function () {
  assertEqual(classifySic('3711'), 'manufacturing'); // motor vehicles
  assertEqual(classifySic('7372'), 'other');         // software
  assertEqual(classifySic('6022'), 'financial');     // banks
  assertEqual(classifySic(''), 'other');
});

// getCompany with a fake SEC, to test the full flow without the internet.
function fakeSec(sic) {
  return async function (url) {
    let body = null;
    if (url.endsWith('company_tickers.json')) body = { 0: { cik_str: 1, ticker: 'TEST', title: 'Test Manufacturing Corp' } };
    else if (url.includes('/submissions/')) body = { name: 'Test Manufacturing Corp', sic: sic, sicDescription: 'MOTOR VEHICLES' };
    else if (url.includes('/companyfacts/')) body = sampleFacts();
    return new Response(body ? JSON.stringify(body) : 'not found', { status: body ? 200 : 404 });
  };
}

async function runAsyncTests() {
  const results = [];
  try {
    const c = await getCompany('test', { fetchFn: fakeSec('3711') });
    results.push(['SEC: full lookup returns name, sector, Altman model and filing link', function () {
      assertEqual(c.ticker, 'TEST');
      assertEqual(c.sector, 'Motor Vehicles');
      assertEqual(c.altmanModel, 'public');
      assertEqual(c.filingUrl, 'https://www.sec.gov/Archives/edgar/data/1/000000000126000010/');
    }]);
  } catch (e) {
    results.push(['SEC: full lookup returns name, sector, Altman model and filing link', function () { throw e; }]);
  }
  const errorOf = async (fn) => { try { await fn(); return ''; } catch (e) { return e.status + ' ' + e.message; } };
  const unknown = await errorOf(() => getCompany('NOPE', { fetchFn: fakeSec('3711') }));
  results.push(['SEC: unknown ticker gives a 404 with a clear message', function () {
    assertEqual(unknown.indexOf('404 Ticker "NOPE" was not found') === 0, true, unknown);
  }]);
  const bank = await errorOf(() => getCompany('TEST', { fetchFn: fakeSec('6022') }));
  results.push(['SEC: banks are rejected with a 422', function () {
    assertEqual(bank.indexOf('422') === 0, true, bank);
  }]);
  results.forEach(([name, fn]) => test(name, fn));
}

await runAsyncTests();
render();
