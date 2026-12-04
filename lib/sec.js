/*
 * sec.js: fetches a company's latest 10-K financials from SEC EDGAR and converts
 * them into the inputs CreditLens uses.
 *
 * Used in two places:
 *   - api/company.js and api/search.js (the serverless functions on Vercel)
 *   - the browser, when you preview the site locally (see serve.ps1)
 *
 * SEC data sources (free, no API key):
 *   - Ticker list:     https://www.sec.gov/files/company_tickers.json
 *   - Company info:    https://data.sec.gov/submissions/CIK##########.json  (name, industry code)
 *   - Company facts:   https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json
 *                      (every number the company has tagged in its filings, via XBRL)
 *
 * The SEC requires every request to identify the sender with a User-Agent that includes
 * a contact email. Pass it in as `userAgent`; it is never stored in this file.
 */

const TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
const SUBMISSIONS_URL = (cik10) => `https://data.sec.gov/submissions/CIK${cik10}.json`;
const FACTS_URL = (cik10) => `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik10}.json`;

const DAY_MS = 86400000;

/** An error with an HTTP status code and a message that is safe to show to users. */
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// XBRL tags to look for, in order of preference.
// Companies label the same number differently, so each input has several candidates.
// ---------------------------------------------------------------------------
const TAGS = {
  revenue: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax',
    'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet', 'SalesRevenueGoodsNet'],
  ebit: ['OperatingIncomeLoss'],
  da: ['DepreciationDepletionAndAmortization', 'DepreciationAmortizationAndAccretionNet',
    'DepreciationAndAmortization'],
  depreciation: ['Depreciation'],
  amortization: ['AmortizationOfIntangibleAssets'],
  interestExpense: ['InterestExpense', 'InterestExpenseNonoperating', 'InterestExpenseDebt', 'InterestAndDebtExpense'],
  interestPaid: ['InterestPaidNet', 'InterestPaid'],
  cash: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'Cash'],
  currentAssets: ['AssetsCurrent'],
  currentLiabilities: ['LiabilitiesCurrent'],
  totalAssets: ['Assets'],
  totalLiabilities: ['Liabilities'],
  liabilitiesAndEquity: ['LiabilitiesAndStockholdersEquity'],
  bookEquity: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
  equityInclNci: ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'StockholdersEquity'],
  retainedEarnings: ['RetainedEarningsAccumulatedDeficit'],
  operatingCashFlow: ['NetCashProvidedByUsedInOperatingActivities',
    'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'],
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
  // Debt pieces
  debtTotalLongTerm: ['LongTermDebt', 'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities'],
  debtNoncurrent: ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations', 'LongTermNotesPayable'],
  debtCurrentLongTerm: ['LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent'],
  debtShortTerm: ['ShortTermBorrowings'],
  // Used only when ShortTermBorrowings (the total) is not reported: each is added up.
  debtShortTermParts: ['CommercialPaper', 'ShortTermBankLoansAndNotesPayable', 'ShortTermNonBankLoansAndNotesPayable'],
  debtCurrentTotal: ['DebtCurrent'],
};

// ---------------------------------------------------------------------------
// Picking the right number out of the XBRL facts
// ---------------------------------------------------------------------------

function usdFacts(companyFacts, taxonomy, tag) {
  const concept = companyFacts && companyFacts.facts && companyFacts.facts[taxonomy] && companyFacts.facts[taxonomy][tag];
  return (concept && concept.units && concept.units.USD) || [];
}

function isAnnualReport(fact) {
  return fact.form === '10-K' || fact.form === '10-K/A';
}

function durationDays(fact) {
  return (Date.parse(fact.end) - Date.parse(fact.start)) / DAY_MS;
}

/**
 * Find the value of one tag for the target fiscal year.
 *   kind 'instant':  a balance-sheet value at the fiscal year-end date
 *   kind 'duration': an income-statement or cash-flow value for the full year
 * A 10-K also repeats prior years for comparison, so we match the exact
 * year-end date and prefer the value from the 10-K that first reported that year.
 */
function pickFact(companyFacts, tag, ctx, kind) {
  const matches = usdFacts(companyFacts, 'us-gaap', tag).filter(function (f) {
    if (!isAnnualReport(f) || f.end !== ctx.fyEnd) return false;
    if (kind === 'instant') return !f.start;
    if (!f.start) return false;
    const days = durationDays(f);
    return days >= 340 && days <= 380; // a full year (also allows 52/53-week years)
  });
  if (matches.length === 0) return null;
  const fromPrimary = matches.find(function (f) { return f.accn === ctx.accession; });
  const chosen = fromPrimary || matches.slice().sort(function (a, b) { return a.filed < b.filed ? 1 : -1; })[0];
  return { value: chosen.val, tag: tag };
}

/** Try each candidate tag in order and return the first one that has a value. */
function firstOf(companyFacts, tags, ctx, kind) {
  for (const tag of tags) {
    const found = pickFact(companyFacts, tag, ctx, kind);
    if (found) return found;
  }
  return null;
}

/** Dollars -> $ millions, rounded to one decimal. */
function toMillions(v) {
  return v === null || v === undefined ? null : Math.round(v / 1e5) / 10;
}

/**
 * Convert SEC "company facts" JSON into CreditLens inputs for the latest 10-K.
 * Returns { fiscalYearEnd, filed, accession, financials, missing, estimated, notes, sources }.
 * Missing values are null.
 */
export function extractFinancials(companyFacts) {
  // 1. Find the latest fiscal year-end: the newest balance-sheet date reported in a 10-K.
  const assetFacts = usdFacts(companyFacts, 'us-gaap', 'Assets').filter(function (f) { return isAnnualReport(f) && !f.start; });
  if (assetFacts.length === 0) {
    throw new ApiError(422, 'No 10-K balance sheet data was found for this company in SEC XBRL data. ' +
      'It may file a different annual report (for example a 20-F for foreign companies).');
  }
  const fyEnd = assetFacts.reduce(function (max, f) { return f.end > max ? f.end : max; }, '');
  const primary = assetFacts.filter(function (f) { return f.end === fyEnd; })
    .sort(function (a, b) { return a.filed < b.filed ? -1 : 1; })[0];
  const ctx = { fyEnd: fyEnd, accession: primary.accn };

  const get = function (key, kind) { return firstOf(companyFacts, TAGS[key], ctx, kind); };
  const sources = {}, notes = [], estimated = [];
  const financials = {};

  function set(key, found) {
    financials[key] = found ? found.value : null;
    if (found) sources[key] = found.tag;
  }

  // 2. Income statement
  set('revenue', get('revenue', 'duration'));
  set('ebit', get('ebit', 'duration'));

  // EBITDA is not a reported figure: build it as operating income + depreciation & amortization.
  let da = get('da', 'duration');
  if (!da) {
    const dep = get('depreciation', 'duration');
    const amort = get('amortization', 'duration');
    if (dep) da = { value: dep.value + (amort ? amort.value : 0), tag: 'Depreciation' + (amort ? ' + AmortizationOfIntangibleAssets' : '') };
  }
  if (financials.ebit !== null && da) {
    financials.ebitda = financials.ebit + da.value;
    sources.ebitda = 'OperatingIncomeLoss + ' + da.tag;
  } else if (financials.ebit !== null) {
    financials.ebitda = financials.ebit;
    sources.ebitda = 'OperatingIncomeLoss (no D&A found)';
    estimated.push('ebitda');
    notes.push('Depreciation & amortization was not found, so EBITDA is set equal to operating income (understated).');
  } else {
    financials.ebitda = null;
  }

  let interest = get('interestExpense', 'duration');
  if (!interest) {
    interest = get('interestPaid', 'duration');
    if (interest) {
      estimated.push('interestExpense');
      notes.push('Interest expense is not reported separately; cash interest paid is used instead.');
    }
  }
  set('interestExpense', interest);

  // 3. Balance sheet
  set('cash', get('cash', 'instant'));
  set('currentAssets', get('currentAssets', 'instant'));
  set('currentLiabilities', get('currentLiabilities', 'instant'));
  set('totalAssets', get('totalAssets', 'instant'));
  set('bookEquity', get('bookEquity', 'instant'));
  set('retainedEarnings', get('retainedEarnings', 'instant'));

  let liabilities = get('totalLiabilities', 'instant');
  if (!liabilities) {
    const le = get('liabilitiesAndEquity', 'instant');
    const eq = get('equityInclNci', 'instant');
    if (le && eq) {
      liabilities = { value: le.value - eq.value, tag: 'LiabilitiesAndStockholdersEquity - ' + eq.tag };
      notes.push('Total liabilities is not reported directly; it is calculated as total liabilities & equity minus equity.');
    }
  }
  set('totalLiabilities', liabilities);

  // Total debt = long-term debt (including the current portion) + short-term borrowings.
  // Lease liabilities are excluded.
  const ltTotal = get('debtTotalLongTerm', 'instant');
  const ltNoncurrent = get('debtNoncurrent', 'instant');
  const ltCurrent = get('debtCurrentLongTerm', 'instant');
  let shortTerm = get('debtShortTerm', 'instant');
  if (!shortTerm) {
    const parts = TAGS.debtShortTermParts
      .map(function (tag) { return pickFact(companyFacts, tag, ctx, 'instant'); })
      .filter(Boolean);
    if (parts.length) {
      shortTerm = {
        value: parts.reduce(function (s, p) { return s + p.value; }, 0),
        tag: parts.map(function (p) { return p.tag; }).join(' + '),
      };
    }
  }
  const currentTotal = get('debtCurrentTotal', 'instant');
  const debtParts = [];
  let debt = 0;
  if (ltTotal) {
    debt += ltTotal.value; debtParts.push(ltTotal.tag);
  } else {
    if (ltNoncurrent) { debt += ltNoncurrent.value; debtParts.push(ltNoncurrent.tag); }
    if (ltCurrent) { debt += ltCurrent.value; debtParts.push(ltCurrent.tag); }
  }
  if (shortTerm) {
    debt += shortTerm.value; debtParts.push(shortTerm.tag);
  } else if (!ltTotal && !ltCurrent && currentTotal) {
    debt += currentTotal.value; debtParts.push(currentTotal.tag);
  }
  if (debtParts.length) {
    financials.totalDebt = debt;
    sources.totalDebt = debtParts.join(' + ');
    estimated.push('totalDebt');
    notes.push('Total debt is added up from ' + debtParts.join(' + ') + ' and excludes leases. Check it against the debt footnote.');
  } else {
    financials.totalDebt = null;
    notes.push('No standard debt figures were found. Some companies, often those with a finance arm, report debt ' +
      'under their own custom labels, which the SEC data feed leaves out. Enter total debt from the 10-K balance sheet.');
  }

  // 4. Cash flow
  set('operatingCashFlow', get('operatingCashFlow', 'duration'));
  const capex = get('capex', 'duration');
  set('capex', capex ? { value: Math.abs(capex.value), tag: capex.tag } : null);

  // 5. Market value: the SEC has no share prices, so use the public float from the 10-K cover page.
  const floats = usdFacts(companyFacts, 'dei', 'EntityPublicFloat').filter(isAnnualReport);
  const float = floats.find(function (f) { return f.accn === ctx.accession; }) ||
    floats.slice().sort(function (a, b) { return a.filed < b.filed ? 1 : -1; })[0];
  financials.marketCap = float ? float.val : null;
  if (float) {
    sources.marketCap = 'dei:EntityPublicFloat (' + float.end + ')';
    estimated.push('marketCap');
    notes.push('Market value is the public float reported in the 10-K as of ' + float.end +
      '. It excludes insider holdings and is out of date, so update it with today\'s market cap.');
  }

  // 6. Convert to $ millions and list what is missing.
  const missing = [];
  Object.keys(financials).forEach(function (key) {
    financials[key] = toMillions(financials[key]);
    if (financials[key] === null) missing.push(key);
  });

  return {
    fiscalYearEnd: fyEnd,
    filed: primary.filed,
    accession: primary.accn,
    financials: financials,
    missing: missing,
    estimated: estimated,
    notes: notes,
    sources: sources,
  };
}

// ---------------------------------------------------------------------------
// Industry classification from the SEC's SIC code
// ---------------------------------------------------------------------------

/** 'financial' (banks, insurers, REITs), 'manufacturing', or 'other'. */
export function classifySic(sic) {
  const n = parseInt(sic, 10);
  if (isNaN(n)) return 'other';
  if (n >= 6000 && n <= 6799) return 'financial';
  if (n >= 2000 && n <= 3999) return 'manufacturing';
  return 'other';
}

function titleCase(s) {
  return String(s || '').toLowerCase().replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); });
}

// ---------------------------------------------------------------------------
// Fetching from the SEC
// ---------------------------------------------------------------------------

function makeGetJson(options) {
  const fetchFn = options.fetchFn || globalThis.fetch;
  return async function getJson(url) {
    const headers = { Accept: 'application/json' };
    if (options.userAgent) headers['User-Agent'] = options.userAgent;
    let res;
    try {
      res = await fetchFn(url, { headers: headers });
    } catch (e) {
      throw new ApiError(502, 'Could not reach the SEC. Check your connection and try again.');
    }
    if (res.status === 404) return null;
    if (res.status === 403 || res.status === 429) {
      throw new ApiError(503, 'The SEC is limiting requests right now. Wait a minute and try again.');
    }
    if (!res.ok) throw new ApiError(502, 'The SEC returned an error (HTTP ' + res.status + '). Try again shortly.');
    return res.json();
  };
}

// The ticker list rarely changes, so keep it in memory for 6 hours.
let tickerCache = null;

async function loadTickers(getJson) {
  if (tickerCache && Date.now() - tickerCache.time < 6 * 3600 * 1000) return tickerCache.list;
  const raw = await getJson(TICKERS_URL);
  if (!raw) throw new ApiError(502, 'Could not load the SEC ticker list.');
  const list = Object.keys(raw).map(function (k) {
    return { ticker: raw[k].ticker, name: raw[k].title, cik: raw[k].cik_str };
  });
  tickerCache = { time: Date.now(), list: list };
  return list;
}

/** Find up to 8 companies by ticker or name. */
export async function searchCompanies(query, options) {
  const q = String(query || '').trim().toUpperCase();
  if (!q) return { results: [] };
  if (q.length > 60) throw new ApiError(400, 'Search text is too long.');

  const list = await loadTickers(makeGetJson(options || {}));
  const scored = [];
  const seen = new Set();
  list.forEach(function (c) {
    const name = c.name.toUpperCase();
    let score = null;
    if (c.ticker === q) score = 0;
    else if (c.ticker.startsWith(q)) score = 1;
    else if (name.startsWith(q)) score = 2;
    else if (name.includes(q)) score = 3;
    if (score !== null) scored.push({ score: score, c: c });
  });
  scored.sort(function (a, b) { return a.score - b.score || a.c.ticker.length - b.c.ticker.length; });
  const results = [];
  for (const s of scored) {
    if (seen.has(s.c.cik)) continue; // a company can have several tickers (share classes)
    seen.add(s.c.cik);
    results.push(s.c);
    if (results.length === 8) break;
  }
  return { results: results };
}

/** Look up a ticker and return its latest 10-K financials, ready for CreditLens. */
export async function getCompany(rawTicker, options) {
  const ticker = String(rawTicker || '').trim().toUpperCase().replace(/\./g, '-'); // BRK.B -> BRK-B
  if (!/^[A-Z0-9-]{1,10}$/.test(ticker)) throw new ApiError(400, 'Enter a valid ticker symbol, for example F or AAPL.');

  const getJson = makeGetJson(options || {});
  const list = await loadTickers(getJson);
  const match = list.find(function (c) { return c.ticker === ticker; });
  if (!match) throw new ApiError(404, 'Ticker "' + ticker + '" was not found in the SEC company list.');

  const cik10 = String(match.cik).padStart(10, '0');
  const results = await Promise.all([getJson(SUBMISSIONS_URL(cik10)), getJson(FACTS_URL(cik10))]);
  const submissions = results[0], companyFacts = results[1];

  const industry = classifySic(submissions && submissions.sic);
  if (industry === 'financial') {
    throw new ApiError(422, (submissions.name || match.name) + ' is a financial company (' + titleCase(submissions.sicDescription) +
      '). Banks, insurers and REITs are analyzed with different metrics, so CreditLens does not support them.');
  }
  if (!companyFacts || !companyFacts.facts || !companyFacts.facts['us-gaap']) {
    throw new ApiError(422, 'No US-GAAP financial data is available for ' + match.name +
      '. Foreign companies that report under IFRS are not supported.');
  }

  const data = extractFinancials(companyFacts);
  const accnPath = data.accession.replace(/-/g, '');

  return Object.assign({
    ticker: ticker,
    name: (submissions && submissions.name) || match.name,
    cik: match.cik,
    sic: submissions ? submissions.sic : null,
    sector: submissions && submissions.sicDescription ? titleCase(submissions.sicDescription) : 'Not classified',
    altmanModel: industry === 'manufacturing' ? 'public' : 'private',
    filingUrl: 'https://www.sec.gov/Archives/edgar/data/' + match.cik + '/' + accnPath + '/',
  }, data);
}
