/*
 * private-credit.js: the math for CreditLens Private (lending to private companies).
 *
 * Pure functions only (numbers in, numbers out), so it is easy to test (see tests.html).
 * All money figures are in $ millions. Rates and percentages are decimals (0.09 = 9%).
 *
 * The workflow it models:
 *   1. Adjust EBITDA: accept, haircut or reject each of management's "add-backs".
 *   2. Measure the deal: leverage, coverage, fixed charge coverage, loan-to-value, debt capacity.
 *   3. Rate the risk: a 1–10 internal rating from financial and judgment factors, then
 *      probability of default, loss given default and expected loss.
 *   4. Test against the lender's policy and recommend approve / conditions / decline.
 *   5. Benchmark against public peers (data from SEC filings via lib/sec.js).
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------------------
  // 1. EBITDA add-backs
  // ---------------------------------------------------------------------------

  // Each category has a default lender haircut: the share of the add-back the lender
  // does NOT accept. 0 = accept in full, 1 = reject. The analyst can override any line.
  const ADDBACK_CATEGORIES = {
    nonrecurring: {
      label: 'One-time / non-recurring cost', haircut: 0,
      help: 'Accepted if truly one-time and documented. Watch for "one-time" costs that appear every year.',
    },
    transaction: {
      label: 'Transaction & deal fees', haircut: 0,
      help: 'Legal, advisory and financing fees for a deal. Clearly one-time.',
    },
    owner: {
      label: 'Owner / sponsor fees & excess owner pay', haircut: 0,
      help: 'Costs that stop after the deal, such as a sponsor\'s management fee (usually paid only after the lender).',
    },
    stockcomp: {
      label: 'Stock-based compensation', haircut: 0,
      help: 'Pay in shares instead of cash. Usually accepted because it uses no cash, though it is a real cost to owners.',
    },
    restructuring: {
      label: 'Restructuring & integration', haircut: 0.25,
      help: 'Severance, closures and costs of merging acquisitions. Often recurs at companies that keep acquiring.',
    },
    acquisition: {
      label: 'Pro forma EBITDA of acquisitions', haircut: 0.2,
      help: 'Earnings of businesses bought during the year, counted as if owned all year. Needs a quality-of-earnings report.',
    },
    synergies: {
      label: 'Projected cost savings (synergies)', haircut: 0.5, capped: true,
      help: 'Savings management expects but has not achieved yet. Lenders cut these and cap the total.',
    },
    other: {
      label: 'Other / unsupported', haircut: 1,
      help: 'Anything without clear support, or a normal cost of doing business. Usually rejected.',
    },
  };

  const HAIRCUT_OPTIONS = [0, 0.1, 0.2, 0.25, 0.5, 0.75, 1];

  // Projected savings (after haircut) may not exceed this share of EBITDA before them.
  const SYNERGY_CAP = 0.20;

  function sum(values) {
    return values.reduce(function (s, v) { return s + (Number(v) || 0); }, 0);
  }

  function defaultHaircut(category) {
    return (ADDBACK_CATEGORIES[category] || ADDBACK_CATEGORIES.other).haircut;
  }

  /**
   * Bridge from reported EBITDA to management's adjusted EBITDA and to the lender's.
   *   management = reported + every add-back in full
   *   lender     = reported + accepted add-backs (after haircuts), with projected savings capped
   */
  function adjustEbitda(reported, addBacks, capPct) {
    const cap = capPct === undefined ? SYNERGY_CAP : capPct;
    const lines = addBacks.map(function (a) {
      const cat = ADDBACK_CATEGORIES[a.category] || ADDBACK_CATEGORIES.other;
      const haircut = a.haircut === undefined || a.haircut === null ? cat.haircut : a.haircut;
      return Object.assign({}, a, { haircut: haircut, accepted: a.amount * (1 - haircut), capped: !!cat.capped });
    });

    const totalAddBacks = sum(lines.map(function (l) { return l.amount; }));
    const acceptedNormal = sum(lines.filter(function (l) { return !l.capped; }).map(function (l) { return l.accepted; }));
    const acceptedCapped = sum(lines.filter(function (l) { return l.capped; }).map(function (l) { return l.accepted; }));

    const base = reported + acceptedNormal;
    const capLimit = Math.max(0, base * cap);
    const cappedAllowed = Math.min(acceptedCapped, capLimit);
    const lender = base + cappedAllowed;
    const management = reported + totalAddBacks;

    return {
      reported: reported,
      management: management,
      lender: lender,
      totalAddBacks: totalAddBacks,
      accepted: lender - reported,
      disallowed: management - lender,
      capLimit: capLimit,
      capReduction: acceptedCapped - cappedAllowed,
      lines: lines,
      addBackShare: reported > 0 ? totalAddBacks / reported : null,        // add-backs as % of reported
      lenderHaircut: management > 0 ? (management - lender) / management : null, // how much the lender cut
    };
  }

  // ---------------------------------------------------------------------------
  // 2. Deal metrics
  // ---------------------------------------------------------------------------

  function last(arr) { return arr[arr.length - 1]; }

  /** The latest column of a financial line (the last twelve months, or latest year). */
  function ltm(b, key) { return last(b.financials[key]); }

  /**
   * Growth in reported EBITDA over the last full fiscal year. If the last column is
   * "LTM" (last twelve months), it overlaps the prior year, so compare the two fiscal years before it.
   */
  function ebitdaGrowth(b) {
    const e = b.financials.reportedEbitda;
    const hasLtm = /^\s*ltm/i.test(String(last(b.periods) || ''));
    const i = hasLtm ? e.length - 2 : e.length - 1;
    if (i < 1 || !(e[i - 1] > 0)) return null;
    return e[i] / e[i - 1] - 1;
  }

  /**
   * Key deal measures, from management's and the lender's point of view.
   * Assumes any other debt staying in place costs the same rate as the new loan.
   * FCCR (fixed charge coverage) = (EBITDA - capex - cash taxes) / (interest + scheduled principal).
   */
  function dealMetrics(b, adj, policy) {
    const L = b.loan;
    const rate = policy.sofr + L.spreadBps / 10000;
    const totalDebt = L.amount + L.otherDebt;
    const interest = totalDebt * rate;
    const amortization = L.amount * L.amortPct;
    const revenue = ltm(b, 'revenue');
    const capex = ltm(b, 'capex');
    const taxes = b.cashTaxes;

    function view(ebitda) {
      return {
        ebitda: ebitda,
        leverage: ebitda > 0 ? totalDebt / ebitda : Infinity,
        netLeverage: ebitda > 0 ? (totalDebt - b.cash) / ebitda : Infinity,
        coverage: interest > 0 ? ebitda / interest : Infinity,
        fccr: interest + amortization > 0 ? (ebitda - capex - taxes) / (interest + amortization) : Infinity,
        margin: revenue > 0 ? ebitda / revenue : null,
      };
    }

    // Debt capacity: the largest new loan that still meets each policy limit, on lender EBITDA.
    const cashForDebt = adj.lender - capex - taxes;
    const byLeverage = Math.max(0, policy.maxLeverage * adj.lender - L.otherDebt);
    const byFccr = Math.max(0, (cashForDebt / policy.minFccr - L.otherDebt * rate) / (rate + L.amortPct));

    return {
      rate: rate,
      totalDebt: totalDebt,
      interest: interest,
      amortization: amortization,
      revenue: revenue,
      capex: capex,
      taxes: taxes,
      ltv: L.enterpriseValue > 0 ? totalDebt / L.enterpriseValue : null,
      equityCushion: L.enterpriseValue > 0 ? 1 - totalDebt / L.enterpriseValue : null,
      growth: ebitdaGrowth(b),
      management: view(adj.management),
      lender: view(adj.lender),
      capacity: { byLeverage: byLeverage, byFccr: byFccr, supportable: Math.min(byLeverage, byFccr) },
    };
  }

  // ---------------------------------------------------------------------------
  // 3. Internal risk rating, probability of default and expected loss
  // ---------------------------------------------------------------------------

  // Financial factors: each scored in a tier from 1 (strong) to 5 (weak). 60% of the rating.
  const FIN_FACTORS = [
    { key: 'leverage', label: 'Lender-adjusted Debt / EBITDA', weight: 0.35, higherIsBetter: false, cuts: [2, 3, 4, 5], format: 'x' },
    { key: 'fccr', label: 'Fixed charge coverage (FCCR)', weight: 0.25, higherIsBetter: true, cuts: [2.5, 2.0, 1.5, 1.2], format: 'x' },
    { key: 'ltv', label: 'Loan-to-value', weight: 0.15, higherIsBetter: false, cuts: [0.25, 0.35, 0.45, 0.55], format: 'pct' },
    { key: 'size', label: 'Size (lender EBITDA)', weight: 0.10, higherIsBetter: true, cuts: [100, 50, 25, 10], format: 'money' },
    { key: 'trend', label: 'EBITDA growth, last fiscal year', weight: 0.15, higherIsBetter: true, cuts: [0.10, 0.03, -0.03, -0.10], format: 'pct', unknownTier: 3 },
  ];

  // Judgment factors: the analyst scores each from 1 (strong) to 5 (weak). 40% of the rating.
  const QUAL_FACTORS = [
    { key: 'concentration', label: 'Customer concentration', help: '1 = many small customers. 5 = one customer is a large share of sales.' },
    { key: 'cyclicality', label: 'Industry cyclicality', help: '1 = demand holds up in recessions. 5 = sales swing with the economy.' },
    { key: 'position', label: 'Market position', help: '1 = a leader with pricing power. 5 = a small player in a crowded market.' },
    { key: 'management', label: 'Management & track record', help: '1 = experienced team that has hit its plans. 5 = new or unproven team.' },
    { key: 'sponsor', label: 'Owner / sponsor support', help: '1 = well-funded owner likely to add money in trouble. 5 = no backstop.' },
  ];

  // 1–10 internal scale with a rough agency equivalent and an illustrative one-year
  // probability of default (PD), loosely based on long-run agency default studies.
  const RATING_SCALE = [
    { grade: 1, agency: 'AA', pd: 0.0002 },
    { grade: 2, agency: 'A', pd: 0.0006 },
    { grade: 3, agency: 'BBB+', pd: 0.0010 },
    { grade: 4, agency: 'BBB-', pd: 0.0025 },
    { grade: 5, agency: 'BB+', pd: 0.0050 },
    { grade: 6, agency: 'BB-', pd: 0.0125 },
    { grade: 7, agency: 'B+', pd: 0.0250 },
    { grade: 8, agency: 'B', pd: 0.0450 },
    { grade: 9, agency: 'B-', pd: 0.0800 },
    { grade: 10, agency: 'CCC', pd: 0.2000 },
  ];

  // Loss given default (LGD): share of the loan lost if the borrower defaults.
  // First-lien loans historically recover around two-thirds; second-lien loans much less.
  const SENIORITY = {
    'first-lien': { label: 'First lien / unitranche', lgd: 0.35 },
    'second-lien': { label: 'Second lien', lgd: 0.65 },
  };

  function tierFor(factor, value) {
    if (value === null || value === undefined || Number.isNaN(value)) return factor.unknownTier || 5;
    for (let i = 0; i < factor.cuts.length; i++) {
      const passes = factor.higherIsBetter ? value >= factor.cuts[i] : value < factor.cuts[i];
      if (passes) return i + 1;
    }
    return 5;
  }

  /** Combined score (1–5) -> grade (1–10). */
  function gradeFromScore(score) {
    return Math.min(10, Math.max(1, Math.round(1 + (score - 1) * 2.25)));
  }

  function riskRating(m, qualitative, seniority) {
    const values = { leverage: m.lender.leverage, fccr: m.lender.fccr, ltv: m.ltv, size: m.lender.ebitda, trend: m.growth };
    const fin = FIN_FACTORS.map(function (f) {
      return Object.assign({}, f, { value: values[f.key], tier: tierFor(f, values[f.key]) });
    });
    const qual = QUAL_FACTORS.map(function (f) {
      const s = Math.min(5, Math.max(1, Math.round(Number(qualitative[f.key]) || 3)));
      return Object.assign({}, f, { score: s });
    });
    const finScore = sum(fin.map(function (r) { return r.tier * r.weight; }));
    const qualScore = sum(qual.map(function (q) { return q.score; })) / qual.length;
    const score = 0.6 * finScore + 0.4 * qualScore;
    const grade = gradeFromScore(score);
    const scale = RATING_SCALE[grade - 1];
    const lgd = (SENIORITY[seniority] || SENIORITY['first-lien']).lgd;
    return {
      fin: fin, qual: qual,
      finScore: finScore, qualScore: qualScore, score: score,
      grade: grade, agency: scale.agency, pd: scale.pd, lgd: lgd,
      expectedLoss: scale.pd * lgd, // yearly expected loss as a share of the loan
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Lending policy tests and recommendation
  // ---------------------------------------------------------------------------

  function creditTests(m, adj, rating, policy, spreadBps) {
    const riskAdjustedSpread = spreadBps - rating.expectedLoss * 10000;
    function status(passIf, watchIf) { return passIf ? 'pass' : watchIf ? 'watch' : 'fail'; }
    const lev = m.lender.leverage, fccr = m.lender.fccr, cut = adj.lenderHaircut;

    return [
      {
        key: 'leverage', label: 'Lender-adjusted leverage', value: lev, format: 'x',
        policy: 'At most ' + policy.maxLeverage.toFixed(2) + 'x (watch up to ' + (policy.maxLeverage + 0.5).toFixed(2) + 'x)',
        status: status(lev <= policy.maxLeverage, lev <= policy.maxLeverage + 0.5),
      },
      {
        key: 'fccr', label: 'Fixed charge coverage', value: fccr, format: 'x',
        policy: 'At least ' + policy.minFccr.toFixed(2) + 'x (watch down to 1.00x)',
        status: status(fccr >= policy.minFccr, fccr >= 1.0),
      },
      {
        key: 'ltv', label: 'Loan-to-value', value: m.ltv, format: 'pct',
        policy: 'At most ' + Math.round(policy.maxLtv * 100) + '% (watch up to ' + Math.round((policy.maxLtv + 0.15) * 100) + '%)',
        status: m.ltv === null ? 'watch' : status(m.ltv <= policy.maxLtv, m.ltv <= policy.maxLtv + 0.15),
      },
      {
        key: 'quality', label: 'EBITDA quality (lender haircut)', value: cut, format: 'pct',
        policy: 'Lender cuts at most 10% of management EBITDA (watch up to 20%)',
        status: cut === null ? 'fail' : status(cut <= 0.10, cut <= 0.20),
      },
      {
        key: 'rating', label: 'Internal risk rating', value: rating.grade, format: 'grade',
        policy: '8 (B) or better (watch at 9)',
        status: status(rating.grade <= 8, rating.grade === 9),
      },
      {
        key: 'pricing', label: 'Spread after expected loss', value: riskAdjustedSpread, format: 'bps',
        policy: 'At least ' + policy.hurdleBps + ' bps (watch within 50 bps)',
        status: status(riskAdjustedSpread >= policy.hurdleBps, riskAdjustedSpread >= policy.hurdleBps - 50),
      },
    ];
  }

  function decide(tests) {
    const lowerFirst = function (s) { return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s; };
    const names = function (list) { return list.map(function (t) { return lowerFirst(t.label); }).join(', '); };
    const fails = tests.filter(function (t) { return t.status === 'fail'; });
    const watches = tests.filter(function (t) { return t.status === 'watch'; });
    if (fails.length) {
      return { decision: 'Decline or restructure', tone: 'bad', reason: 'Fails the lending policy on ' + names(fails) + '.' };
    }
    if (watches.length) {
      return { decision: 'Approve with conditions', tone: 'warn', reason: 'Passes the policy, with watch items on ' + names(watches) + '.' };
    }
    return { decision: 'Approve', tone: 'good', reason: 'Passes every test in the lending policy.' };
  }

  // ---------------------------------------------------------------------------
  // 5. Public peer benchmarking
  // ---------------------------------------------------------------------------

  // Suggested public peers by industry (US companies filing 10-Ks with the SEC).
  const INDUSTRIES = {
    business_services: { label: 'Business & facility services', peers: ['FIX', 'EME', 'ABM', 'ROL', 'LMB'] },
    healthcare_services: { label: 'Healthcare services', peers: ['DVA', 'EHC', 'USPH', 'ACHC', 'SGRY'] },
    software: { label: 'Software', peers: ['INTU', 'ADBE', 'PAYC', 'PCTY', 'MANH', 'TYL'] },
    chemicals: { label: 'Specialty chemicals', peers: ['RPM', 'FUL', 'ASH', 'IOSP', 'BCPC', 'HWKN'] },
    distribution: { label: 'Industrial distribution', peers: ['FAST', 'GWW', 'MSM', 'DXPE', 'WCC'] },
    consumer: { label: 'Consumer products', peers: ['CLX', 'CHD', 'EPC', 'SPB', 'HELE'] },
  };

  function median(values) {
    const v = values.filter(function (x) { return x !== null && x !== undefined && isFinite(x); })
      .sort(function (a, b) { return a - b; });
    if (!v.length) return null;
    const mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  }

  /** Ratios for one public company returned by lib/sec.js. Missing inputs give null. */
  function peerMetrics(c) {
    const missing = new Set(c.missing || []);
    const val = function (k) { return missing.has(k) ? null : c.financials[k]; };
    const revenue = val('revenue'), ebitda = val('ebitda'), debt = val('totalDebt');
    const interest = val('interestExpense'), capex = val('capex');
    return {
      ticker: c.ticker,
      name: c.name,
      revenue: revenue,
      ebitda: ebitda,
      margin: revenue > 0 && ebitda !== null ? ebitda / revenue : null,
      leverage: ebitda > 0 && debt !== null ? debt / ebitda : null,
      coverage: interest > 0 && ebitda !== null ? ebitda / interest : null,
      capexToRevenue: revenue > 0 && capex !== null ? capex / revenue : null,
    };
  }

  function peerSummary(peers) {
    const pick = function (k) { return median(peers.map(function (p) { return p[k]; })); };
    return { revenue: pick('revenue'), margin: pick('margin'), leverage: pick('leverage'), coverage: pick('coverage'), capexToRevenue: pick('capexToRevenue') };
  }

  // ---------------------------------------------------------------------------
  // 6. Excel template: build rows for download, and read them back after upload
  // ---------------------------------------------------------------------------

  // [label in the template, path in the borrower object, type]
  const TEMPLATE_FIELDS = [
    ['Borrower name', 'name', 'text'],
    ['Industry', 'industry', 'industry'],
    ['Owner / sponsor', 'sponsor', 'text'],
    ['Description', 'description', 'text'],
    ['Cash ($M)', 'cash', 'number'],
    ['Cash taxes, last 12 months ($M)', 'cashTaxes', 'number'],
    ['Loan amount ($M)', 'loan.amount', 'number'],
    ['Other debt staying in place ($M)', 'loan.otherDebt', 'number'],
    ['Enterprise value ($M)', 'loan.enterpriseValue', 'number'],
    ['Spread over SOFR (bps)', 'loan.spreadBps', 'number'],
    ['Annual amortization (% of loan)', 'loan.amortPct', 'percent'],
    ['Seniority (first lien or second lien)', 'loan.seniority', 'seniority'],
  ];
  const FIN_LINES = [['Revenue', 'revenue'], ['Reported EBITDA', 'reportedEbitda'], ['Capital expenditures', 'capex']];

  function norm(s) { return String(s === null || s === undefined ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function toNumber(v) {
    if (typeof v === 'number') return v;
    const n = parseFloat(String(v === null || v === undefined ? '' : v).replace(/[$,%\s]/g, ''));
    return isNaN(n) ? null : n;
  }
  function getPath(obj, path) { return path.split('.').reduce(function (o, k) { return o === null || o === undefined ? undefined : o[k]; }, obj); }
  function setPath(obj, path, value) {
    const keys = path.split('.'), lastKey = keys.pop();
    keys.reduce(function (o, k) { return o[k]; }, obj)[lastKey] = value;
  }

  /** Rows for each sheet of the Excel template, filled in with borrower `b`. */
  function buildTemplateRows(b) {
    const borrower = [['Field', 'Value']].concat(TEMPLATE_FIELDS.map(function (f) {
      let v = getPath(b, f[1]);
      if (f[2] === 'industry') v = (INDUSTRIES[v] || {}).label || v;
      if (f[2] === 'percent') v = Math.round(v * 10000) / 100;
      if (f[2] === 'seniority') v = v === 'second-lien' ? 'Second lien' : 'First lien';
      return [f[0], v === undefined ? '' : v];
    }));
    const financials = [['Line item ($M)'].concat(b.periods)].concat(FIN_LINES.map(function (l) {
      return [l[0]].concat(b.financials[l[1]]);
    }));
    const addBacks = [['Description', 'Category', 'Amount ($M)', 'Lender haircut % (optional)']].concat(b.addBacks.map(function (a) {
      return [a.description, (ADDBACK_CATEGORIES[a.category] || ADDBACK_CATEGORIES.other).label, a.amount,
        a.haircut === undefined || a.haircut === null ? '' : Math.round(a.haircut * 100)];
    }));
    return { Borrower: borrower, Financials: financials, 'Add-backs': addBacks };
  }

  function matchCategory(text) {
    const t = norm(text);
    if (!t) return null;
    for (const key of Object.keys(ADDBACK_CATEGORIES)) {
      if (t === norm(key) || t === norm(ADDBACK_CATEGORIES[key].label)) return key;
    }
    const rules = [
      [/synerg|saving|runrate|costreduction/, 'synergies'],
      [/proforma|acqui/, 'acquisition'],
      [/restruct|integrat|severance|closure/, 'restructuring'],
      [/transact|deal|advisory/, 'transaction'],
      [/stock|equitycomp|sharebased/, 'stockcomp'],
      [/owner|sponsor|managementfee/, 'owner'],
      [/onetime|nonrecurring|nonrecur/, 'nonrecurring'],
      [/other|unsupported/, 'other'],
    ];
    for (const r of rules) if (r[0].test(t)) return r[1];
    return null;
  }

  function matchIndustry(text) {
    const t = norm(text);
    for (const key of Object.keys(INDUSTRIES)) {
      if (t === norm(key) || t === norm(INDUSTRIES[key].label)) return key;
    }
    for (const key of Object.keys(INDUSTRIES)) {
      if (t && norm(INDUSTRIES[key].label).indexOf(t) !== -1) return key;
    }
    return null;
  }

  /** Find a sheet by name, ignoring case and spaces. */
  function sheet(sheets, name) {
    const key = Object.keys(sheets).find(function (k) { return norm(k) === norm(name); });
    return key ? sheets[key] : null;
  }

  /**
   * Read the three template sheets (each an array of rows) into a borrower object.
   * Returns { borrower, warnings }. Throws an Error with a readable message if the
   * file cannot be used.
   */
  function parseTemplate(sheets) {
    const warnings = [];
    const b = {
      id: 'uploaded', name: 'Uploaded borrower', industry: 'business_services', sponsor: '', description: '',
      cash: 0, cashTaxes: 0, periods: [], financials: {}, addBacks: [],
      loan: { amount: 0, otherDebt: 0, enterpriseValue: 0, spreadBps: 550, amortPct: 0.01, seniority: 'first-lien' },
      qualitative: { concentration: 3, cyclicality: 3, position: 3, management: 3, sponsor: 3 },
    };

    // Borrower sheet: [field, value] rows. Longer labels are matched first so
    // "Cash taxes…" is not mistaken for "Cash".
    const info = sheet(sheets, 'Borrower');
    if (info) {
      const fields = TEMPLATE_FIELDS.slice().sort(function (a, c) { return norm(c[0].split('(')[0]).length - norm(a[0].split('(')[0]).length; });
      info.forEach(function (row) {
        const label = norm(row[0]);
        if (!label || label === 'field') return;
        const f = fields.find(function (fld) { return label.indexOf(norm(fld[0].split('(')[0])) === 0; });
        if (!f) return;
        const raw = row[1];
        if (raw === '' || raw === null || raw === undefined) return;
        if (f[2] === 'text') setPath(b, f[1], String(raw).trim());
        else if (f[2] === 'industry') {
          const ind = matchIndustry(raw);
          if (ind) b.industry = ind; else warnings.push('Industry "' + raw + '" not recognized; using ' + INDUSTRIES[b.industry].label + '.');
        } else if (f[2] === 'seniority') {
          b.loan.seniority = /second/i.test(String(raw)) ? 'second-lien' : 'first-lien';
        } else {
          const n = toNumber(raw);
          if (n === null) { warnings.push(f[0] + ' is not a number; it was ignored.'); return; }
          setPath(b, f[1], f[2] === 'percent' ? n / 100 : n);
        }
      });
    } else {
      warnings.push('No "Borrower" sheet found; using default loan terms.');
    }

    // Financials sheet: a header row of periods, then one row per line item.
    const fin = sheet(sheets, 'Financials');
    if (!fin) throw new Error('The file needs a "Financials" sheet. Download the template to see the layout.');
    const header = fin.find(function (row) { return row.slice(1).filter(function (c) { return String(c).trim() !== ''; }).length >= 1; });
    if (!header) throw new Error('The Financials sheet needs a header row with period names (for example FY2024, FY2025, LTM).');
    const cols = [];
    header.forEach(function (c, i) { if (i > 0 && String(c).trim() !== '') cols.push(i); });
    b.periods = cols.map(function (i) { return String(header[i]).trim(); });

    FIN_LINES.forEach(function (line) {
      const row = fin.find(function (r) { return norm(r[0]).indexOf(norm(line[0])) === 0; }) ||
        (line[1] === 'reportedEbitda' ? fin.find(function (r) { return norm(r[0]).indexOf('ebitda') !== -1; }) : null) ||
        (line[1] === 'capex' ? fin.find(function (r) { return norm(r[0]).indexOf('capex') === 0; }) : null);
      if (!row) throw new Error('The Financials sheet is missing the "' + line[0] + '" row.');
      b.financials[line[1]] = cols.map(function (i) {
        const n = toNumber(row[i]);
        return n === null ? 0 : Math.abs(n) * (line[1] === 'capex' ? 1 : Math.sign(n) || 1);
      });
    });

    // Add-backs sheet (optional): description, category, amount, optional haircut %.
    const ab = sheet(sheets, 'Add-backs') || sheet(sheets, 'Addbacks');
    if (ab) {
      ab.forEach(function (row, i) {
        if (i === 0 && norm(row[0]) === 'description') return;
        const amount = toNumber(row[2]);
        if (!String(row[0] || '').trim() || amount === null) return;
        let category = matchCategory(row[1]);
        if (!category) {
          category = 'other';
          warnings.push('Add-back "' + row[0] + '": category "' + row[1] + '" not recognized, so it was treated as Other.');
        }
        const h = toNumber(row[3]);
        b.addBacks.push({
          description: String(row[0]).trim(), category: category, amount: amount,
          haircut: h === null ? defaultHaircut(category) : Math.min(1, Math.max(0, h / 100)),
        });
      });
    }

    if (!(b.loan.amount > 0)) {
      b.loan.amount = Math.round(last(b.financials.reportedEbitda) * 4.5);
      warnings.push('No loan amount given; assumed 4.5x the latest reported EBITDA.');
    }
    if (!(b.loan.enterpriseValue > 0)) warnings.push('No enterprise value given, so loan-to-value cannot be measured.');
    return { borrower: b, warnings: warnings };
  }

  // ---------------------------------------------------------------------------

  const PrivateCredit = {
    ADDBACK_CATEGORIES: ADDBACK_CATEGORIES,
    HAIRCUT_OPTIONS: HAIRCUT_OPTIONS,
    SYNERGY_CAP: SYNERGY_CAP,
    FIN_FACTORS: FIN_FACTORS,
    QUAL_FACTORS: QUAL_FACTORS,
    RATING_SCALE: RATING_SCALE,
    SENIORITY: SENIORITY,
    INDUSTRIES: INDUSTRIES,
    defaultHaircut: defaultHaircut,
    adjustEbitda: adjustEbitda,
    ltm: ltm,
    ebitdaGrowth: ebitdaGrowth,
    dealMetrics: dealMetrics,
    tierFor: tierFor,
    gradeFromScore: gradeFromScore,
    riskRating: riskRating,
    creditTests: creditTests,
    decide: decide,
    median: median,
    peerMetrics: peerMetrics,
    peerSummary: peerSummary,
    buildTemplateRows: buildTemplateRows,
    parseTemplate: parseTemplate,
    matchCategory: matchCategory,
  };

  global.PrivateCredit = PrivateCredit;
  if (typeof module !== 'undefined' && module.exports) module.exports = PrivateCredit;
})(typeof window !== 'undefined' ? window : globalThis);
