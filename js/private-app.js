/*
 * private-app.js: connects the CreditLens Private page to the math in private-credit.js.
 * Editable tables are built once per borrower; render() recalculates and redraws the outputs.
 */
(function () {
  'use strict';

  const PC = window.PrivateCredit;
  const $ = function (id) { return document.getElementById(id); };

  const DEFAULT_POLICY = { sofr: 0.0375, maxLeverage: 5.5, minFccr: 1.25, maxLtv: 0.5, hurdleBps: 350 };
  const state = { b: null, policy: Object.assign({}, DEFAULT_POLICY), uploaded: null, peers: [] };
  const charts = {};
  const peerCache = {};

  // ---------------------------------------------------------------------------
  // Formatting helpers
  // ---------------------------------------------------------------------------
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function ok(v) { return v !== null && v !== undefined && isFinite(v); }
  function money(v, d) { return ok(v) ? (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(d === undefined ? 1 : d) + 'M' : 'n/a'; }
  function times(v) { return v === Infinity ? 'n/m' : ok(v) ? v.toFixed(2) + 'x' : 'n/a'; }
  function pct(v, d) { return ok(v) ? (v * 100).toFixed(d === undefined ? 1 : d) + '%' : 'n/a'; }
  function bps(v) { return ok(v) ? Math.round(v) + ' bps' : 'n/a'; }
  function fmt(v, format) {
    if (format === 'x') return times(v);
    if (format === 'pct') return pct(v);
    if (format === 'money') return money(v);
    if (format === 'bps') return bps(v);
    return String(v);
  }
  function round(v, d) { const f = Math.pow(10, d); return Math.round(v * f) / f; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function industryLabel(key) { return (PC.INDUSTRIES[key] || {}).label || key; }
  const STATUS_TONE = { pass: 'good', watch: 'warn', fail: 'bad' };
  const STATUS_TEXT = { pass: 'Pass', watch: 'Watch', fail: 'Fail' };

  // ---------------------------------------------------------------------------
  // Loading a borrower and building the editable parts of the page
  // ---------------------------------------------------------------------------
  function borrowerOptions() {
    const list = window.PRIVATE_BORROWERS.slice();
    if (state.uploaded) list.push(state.uploaded);
    return list;
  }

  function fillBorrowerSelect(selectedId) {
    $('borrower-select').innerHTML = borrowerOptions().map(function (b) {
      const label = b.id === 'uploaded' ? 'Your upload: ' + b.name : b.name;
      return '<option value="' + esc(b.id) + '">' + esc(label) + '</option>';
    }).join('');
    $('borrower-select').value = selectedId;
  }

  function loadBorrower(source) {
    const b = clone(source);
    b.addBacks.forEach(function (a) {
      if (a.haircut === undefined || a.haircut === null) a.haircut = PC.defaultHaircut(a.category);
    });
    state.b = b;
    state.peers = [];
    $('borrower-description').textContent = b.description || '';

    document.querySelectorAll('[data-path]').forEach(function (el) {
      const v = b[el.dataset.path] !== undefined ? b[el.dataset.path] : getPath(b, el.dataset.path);
      el.value = el.dataset.scale ? round(v * Number(el.dataset.scale), 4) : v;
    });
    $('peer-tickers').value = (PC.INDUSTRIES[b.industry] || { peers: [] }).peers.join(', ');
    $('peer-status').textContent = 'Click "Load peers" to pull these companies from SEC EDGAR, or type other tickers.';

    buildFinTable();
    buildAddBackTable();
    buildQualTable();
    render();
  }

  function getPath(obj, path) { return path.split('.').reduce(function (o, k) { return o ? o[k] : undefined; }, obj); }
  function setPath(obj, path, value) {
    const keys = path.split('.'), last = keys.pop();
    keys.reduce(function (o, k) { return o[k]; }, obj)[last] = value;
  }

  function numInput(attrs, value, step) {
    return '<input class="cell-input" type="number" step="' + (step || '0.1') + '" ' + attrs + ' value="' + esc(value) + '">';
  }

  function buildFinTable() {
    const b = state.b;
    const head = '<thead><tr><th>$ millions</th>' + b.periods.map(function (p) { return '<th class="num">' + esc(p) + '</th>'; }).join('') + '</tr></thead>';
    function inputRow(label, key) {
      return '<tr><td>' + label + '</td>' + b.financials[key].map(function (v, i) {
        return '<td class="num">' + numInput('data-fin="' + key + '" data-i="' + i + '" aria-label="' + esc(label + ' ' + b.periods[i]) + '"', v) + '</td>';
      }).join('') + '</tr>';
    }
    function calcRow(label, id) {
      return '<tr class="calc"><td>' + label + '</td>' + b.periods.map(function (p, i) { return '<td class="num" id="' + id + '-' + i + '"></td>'; }).join('') + '</tr>';
    }
    $('fin-table').innerHTML = head + '<tbody>' +
      inputRow('Revenue', 'revenue') + calcRow('Revenue growth', 'fin-growth') +
      inputRow('Reported EBITDA', 'reportedEbitda') + calcRow('EBITDA margin', 'fin-margin') +
      inputRow('Capital expenditures', 'capex') + calcRow('EBITDA − capex', 'fin-fcf') +
      '</tbody>';
  }

  function buildAddBackTable() {
    const cats = Object.keys(PC.ADDBACK_CATEGORIES);
    $('ab-table').querySelector('tbody').innerHTML = state.b.addBacks.map(function (a, i) {
      const catOptions = cats.map(function (k) {
        return '<option value="' + k + '"' + (k === a.category ? ' selected' : '') + '>' + esc(PC.ADDBACK_CATEGORIES[k].label) + '</option>';
      }).join('');
      const cutOptions = PC.HAIRCUT_OPTIONS.map(function (h) {
        const label = h === 0 ? '0% (accept)' : h === 1 ? '100% (reject)' : Math.round(h * 100) + '%';
        return '<option value="' + h + '"' + (Math.abs(h - a.haircut) < 1e-9 ? ' selected' : '') + '>' + label + '</option>';
      }).join('');
      const custom = PC.HAIRCUT_OPTIONS.some(function (h) { return Math.abs(h - a.haircut) < 1e-9; })
        ? '' : '<option value="' + a.haircut + '" selected>' + Math.round(a.haircut * 100) + '%</option>';
      return '<tr>' +
        '<td><input class="cell-input wide" type="text" maxlength="80" data-ab="description" data-i="' + i + '" value="' + esc(a.description) + '" aria-label="Add-back description"></td>' +
        '<td><select class="cell-input" data-ab="category" data-i="' + i + '" aria-label="Category">' + catOptions + '</select></td>' +
        '<td class="num">' + numInput('data-ab="amount" data-i="' + i + '" aria-label="Amount"', a.amount) + '</td>' +
        '<td><select class="cell-input" data-ab="haircut" data-i="' + i + '" aria-label="Lender haircut">' + custom + cutOptions + '</select></td>' +
        '<td class="num" id="ab-acc-' + i + '"></td>' +
        '<td><button type="button" class="icon-btn" data-remove="' + i + '" aria-label="Remove this add-back" title="Remove">×</button></td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="6" class="hint">No add-backs. Click "Add an add-back" to enter one.</td></tr>';
  }

  function buildQualTable() {
    $('qual-factors').querySelector('tbody').innerHTML = PC.QUAL_FACTORS.map(function (f) {
      const v = state.b.qualitative[f.key] || 3;
      const opts = [1, 2, 3, 4, 5].map(function (s) { return '<option value="' + s + '"' + (s === v ? ' selected' : '') + '>' + s + '</option>'; }).join('');
      return '<tr><td>' + esc(f.label) + '</td><td><select class="cell-input" data-qual="' + f.key + '" aria-label="' + esc(f.label) + '">' + opts + '</select></td><td class="explain">' + esc(f.help) + '</td></tr>';
    }).join('');
  }

  // ---------------------------------------------------------------------------
  // Calculate everything and draw the outputs
  // ---------------------------------------------------------------------------
  function analyze() {
    const b = state.b, p = state.policy;
    const adj = PC.adjustEbitda(PC.ltm(b, 'reportedEbitda'), b.addBacks);
    const m = PC.dealMetrics(b, adj, p);
    const rating = PC.riskRating(m, b.qualitative, b.loan.seniority);
    const tests = PC.creditTests(m, adj, rating, p, b.loan.spreadBps);
    return { b: b, p: p, adj: adj, m: m, rating: rating, tests: tests, decision: PC.decide(tests) };
  }

  function render() {
    const a = analyze();
    renderSummary(a);
    renderFinancials(a);
    renderAddBacks(a);
    renderLeverage(a);
    renderRating(a);
    renderPeers(a);
    renderMemo(a);
  }

  function card(title, body) { return '<div class="card"><h3>' + title + '</h3>' + body + '</div>'; }
  function dl(rows) {
    return '<dl>' + rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd' + (r[2] ? ' class="tone-' + r[2] + '"' : '') + '>' + r[1] + '</dd>'; }).join('') + '</dl>';
  }

  function renderSummary(a) {
    const d = a.decision, m = a.m, adj = a.adj, cap = m.capacity;
    const el = $('decision');
    el.className = 'decision ' + d.tone;
    el.innerHTML = '<strong>' + esc(d.decision) + '</strong>' + esc(d.reason);
    const levTone = m.lender.leverage <= a.p.maxLeverage ? 'good' : m.lender.leverage <= a.p.maxLeverage + 0.5 ? 'warn' : 'bad';
    $('summary-cards').innerHTML =
      card('EBITDA (last 12 months)', dl([
        ['Reported', money(adj.reported)],
        ['Management adjusted', money(adj.management)],
        ['Lender adjusted', money(adj.lender), 'good'],
        ['Cut by lender', pct(adj.lenderHaircut)],
      ])) +
      card('Leverage (debt / EBITDA)', dl([
        ['On management EBITDA', times(m.management.leverage)],
        ['On lender EBITDA', times(m.lender.leverage), levTone],
        ['Policy maximum', times(a.p.maxLeverage)],
        ['Lender FCCR', times(m.lender.fccr)],
      ])) +
      card('Internal risk rating', '<div class="big">' + a.rating.grade + '<small> / 10</small></div><div class="sub">About ' + a.rating.agency +
        ' · PD ' + pct(a.rating.pd, 2) + ' · expected loss ' + pct(a.rating.expectedLoss, 2) + ' a year</div>') +
      card('Debt capacity', dl([
        ['Requested loan', money(a.b.loan.amount)],
        ['Supportable loan', money(cap.supportable), cap.supportable >= a.b.loan.amount ? 'good' : 'bad'],
        [cap.supportable >= a.b.loan.amount ? 'Room to spare' : 'Shortfall', money(Math.abs(cap.supportable - a.b.loan.amount))],
      ]));
  }

  function renderFinancials(a) {
    const f = a.b.financials;
    a.b.periods.forEach(function (p, i) {
      const g = i > 0 && f.revenue[i - 1] > 0 ? f.revenue[i] / f.revenue[i - 1] - 1 : null;
      const cell = function (id) { return $(id + '-' + i); };
      if (cell('fin-growth')) cell('fin-growth').textContent = i === 0 ? '' : /^\s*ltm/i.test(p) ? 'n/m' : pct(g);
      if (cell('fin-margin')) cell('fin-margin').textContent = f.revenue[i] > 0 ? pct(f.reportedEbitda[i] / f.revenue[i]) : 'n/a';
      if (cell('fin-fcf')) cell('fin-fcf').textContent = money(f.reportedEbitda[i] - f.capex[i]);
    });
    drawChart('fin', 'fin-chart', {
      type: 'bar',
      data: {
        labels: a.b.periods,
        datasets: [
          { label: 'Revenue', data: f.revenue, backgroundColor: 'rgba(31,78,140,0.25)', borderColor: '#1f4e8c', borderWidth: 1, yAxisID: 'y' },
          { label: 'Reported EBITDA', data: f.reportedEbitda, type: 'line', borderColor: '#1d7a4c', backgroundColor: '#1d7a4c', yAxisID: 'y1', tension: 0.2 },
        ],
      },
      options: {
        maintainAspectRatio: false,
        scales: {
          y: { beginAtZero: true, title: { display: true, text: 'Revenue ($M)' } },
          y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'EBITDA ($M)' } },
        },
      },
    });
  }

  function renderAddBacks(a) {
    const adj = a.adj;
    adj.lines.forEach(function (l, i) {
      const cell = $('ab-acc-' + i);
      if (cell) cell.textContent = l.accepted.toFixed(1);
    });
    $('ab-table').querySelector('tfoot').innerHTML =
      '<tr><td colspan="2">Total add-backs (management)</td><td class="num">' + adj.totalAddBacks.toFixed(1) + '</td><td></td><td class="num">' + adj.accepted.toFixed(1) + '</td><td></td></tr>' +
      '<tr class="sub-total"><td colspan="2">Reported EBITDA + add-backs</td><td class="num">' + adj.management.toFixed(1) + '</td><td>Lender EBITDA →</td><td class="num">' + adj.lender.toFixed(1) + '</td><td></td></tr>';

    const capNote = 'Add-backs equal ' + pct(adj.addBackShare, 0) + ' of reported EBITDA. Projected savings are capped at ' +
      pct(PC.SYNERGY_CAP, 0) + ' of EBITDA before savings (' + money(adj.capLimit) + ').' +
      (adj.capReduction > 0.0001 ? ' <strong>The cap cut a further ' + money(adj.capReduction) + '.</strong>' : '');
    $('ab-cap-note').innerHTML = capNote;

    // Waterfall: reported EBITDA, then each accepted add-back stacked on top, then lender EBITDA.
    const labels = ['Reported'], data = [[0, adj.reported]], colors = ['#1f4e8c'];
    let level = adj.reported;
    adj.lines.forEach(function (l) {
      if (l.accepted <= 0) return;
      labels.push(shorten(l.description));
      data.push([level, level + l.accepted]);
      colors.push('#1d7a4c');
      level += l.accepted;
    });
    if (adj.capReduction > 0.0001) {
      labels.push('Savings cap');
      data.push([level - adj.capReduction, level]);
      colors.push('#b3261e');
    }
    labels.push('Lender EBITDA', 'Management EBITDA');
    data.push([0, adj.lender], [0, adj.management]);
    colors.push('#123a6b', '#9aa5b5');
    drawChart('ab', 'ab-chart', {
      type: 'bar',
      data: { labels: labels, datasets: [{ label: '$M', data: data, backgroundColor: colors }] },
      options: {
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: function (c) { const v = c.raw; return '$' + (v[1] - v[0]).toFixed(1) + 'M'; } } },
        },
        scales: { y: { beginAtZero: true, title: { display: true, text: '$ millions' } } },
      },
    });
  }

  function shorten(s) { s = String(s || 'Add-back'); return s.length > 22 ? s.slice(0, 21) + '…' : s; }

  function renderLeverage(a) {
    const m = a.m, M = m.management, L = m.lender;
    const rows = [
      ['EBITDA', money(M.ebitda), money(L.ebitda), 'Management counts every add-back; the lender counts only what it accepts.'],
      ['Total debt / EBITDA', times(M.leverage), times(L.leverage), 'Years of EBITDA needed to repay all debt. Policy max: ' + times(a.p.maxLeverage) + '.'],
      ['Net debt / EBITDA', times(M.netLeverage), times(L.netLeverage), 'The same, after subtracting cash on hand.'],
      ['EBITDA / interest', times(M.coverage), times(L.coverage), 'How many times EBITDA covers a year of interest.'],
      ['Fixed charge coverage (FCCR)', times(M.fccr), times(L.fccr), '(EBITDA − capex − cash taxes) ÷ (interest + required principal). Below 1.0x the company cannot pay from its own cash flow. Policy min: ' + times(a.p.minFccr) + '.'],
      ['EBITDA margin', pct(M.margin), pct(L.margin), 'Adjusted EBITDA as a share of LTM revenue.'],
    ];
    $('lev-table').querySelector('tbody').innerHTML = rows.map(function (r) {
      return '<tr><td>' + r[0] + '</td><td class="num">' + r[1] + '</td><td class="num"><strong>' + r[2] + '</strong></td><td class="explain">' + r[3] + '</td></tr>';
    }).join('');

    $('lev-cards').innerHTML =
      card('Cost of the debt', dl([
        ['All-in rate (SOFR + spread)', pct(m.rate, 2)],
        ['Total debt', money(m.totalDebt)],
        ['Annual interest', money(m.interest)],
        ['Required principal a year', money(m.amortization)],
      ])) +
      card('Collateral cushion', dl([
        ['Enterprise value', money(a.b.loan.enterpriseValue, 0)],
        ['Loan-to-value', pct(m.ltv), m.ltv === null ? null : m.ltv <= a.p.maxLtv ? 'good' : 'bad'],
        ['Owner\'s equity cushion', pct(m.equityCushion)],
      ]) + '<div class="sub">The business could lose ' + pct(m.equityCushion, 0) + ' of its value before the lenders lose money.</div>');

    const cap = m.capacity;
    $('cap-table').querySelector('tbody').innerHTML =
      '<tr><td>By leverage limit (' + times(a.p.maxLeverage) + ' × lender EBITDA, less other debt)</td><td class="num">' + money(cap.byLeverage) + '</td></tr>' +
      '<tr><td>By FCCR limit (' + times(a.p.minFccr) + ' minimum)</td><td class="num">' + money(cap.byFccr) + '</td></tr>' +
      '<tr class="sub-total"><td>Supportable loan (the lower of the two)</td><td class="num"><strong>' + money(cap.supportable) + '</strong></td></tr>' +
      '<tr><td>Requested loan</td><td class="num">' + money(a.b.loan.amount) + '</td></tr>';

    drawChart('cap', 'cap-chart', {
      type: 'bar',
      data: {
        labels: ['Requested', 'Max by leverage', 'Max by FCCR'],
        datasets: [{
          data: [a.b.loan.amount, cap.byLeverage, cap.byFccr],
          backgroundColor: ['#9aa5b5', cap.byLeverage >= a.b.loan.amount ? '#1d7a4c' : '#b3261e', cap.byFccr >= a.b.loan.amount ? '#1d7a4c' : '#b3261e'],
        }],
      },
      options: {
        indexAxis: 'y', maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return money(c.raw); } } } },
        scales: { x: { beginAtZero: true, title: { display: true, text: '$ millions' } } },
      },
    });
  }

  function renderRating(a) {
    const r = a.rating, m = a.m;
    const spreadAfterEl = a.b.loan.spreadBps - r.expectedLoss * 10000;
    const breakeven = a.p.hurdleBps + r.expectedLoss * 10000;
    $('rating-cards').innerHTML =
      card('Rating', '<div class="big">' + r.grade + '<small> / 10</small></div><div class="sub">About ' + r.agency + ' on the agency scale. Score ' + r.score.toFixed(2) + ' (financial ' + r.finScore.toFixed(2) + ', judgment ' + r.qualScore.toFixed(2) + ').</div>') +
      card('Expected loss', dl([
        ['Probability of default (1 yr)', pct(r.pd, 2)],
        ['Loss given default', pct(r.lgd, 0)],
        ['Expected loss a year', pct(r.expectedLoss, 2)],
        ['In dollars', money(r.expectedLoss * a.b.loan.amount, 2)],
      ])) +
      card('Pricing check', dl([
        ['Spread over SOFR', bps(a.b.loan.spreadBps)],
        ['Less expected loss', bps(r.expectedLoss * 10000)],
        ['Spread after expected loss', bps(spreadAfterEl), spreadAfterEl >= a.p.hurdleBps ? 'good' : 'bad'],
        ['Minimum spread to clear hurdle', bps(breakeven)],
      ]));

    $('fin-factors').querySelector('tbody').innerHTML = r.fin.map(function (f) {
      return '<tr><td>' + esc(f.label) + '</td><td class="num">' + fmt(f.value, f.format) + '</td><td><span class="tier tier-' + f.tier + '">' + f.tier + '</span></td><td class="num">' + pct(f.weight, 0) + '</td></tr>';
    }).join('');
    $('fin-factors').querySelector('tfoot').innerHTML = '<tr><td colspan="3">Weighted financial score</td><td class="num">' + r.finScore.toFixed(2) + '</td></tr>';
    $('qual-factors').querySelector('tfoot').innerHTML = '<tr><td colspan="2">Average judgment score</td><td>' + r.qualScore.toFixed(2) + '</td></tr>';

    $('rating-scale').querySelector('tbody').innerHTML = PC.RATING_SCALE.map(function (s) {
      return '<tr' + (s.grade === r.grade ? ' class="current"' : '') + '><td>' + s.grade + '</td><td>' + s.agency + '</td><td class="num">' + pct(s.pd, 2) + '</td></tr>';
    }).join('');
  }

  // ---------------------------------------------------------------------------
  // Peers (SEC data)
  // ---------------------------------------------------------------------------
  function borrowerPeerRow(a) {
    return {
      revenue: a.m.revenue,
      margin: a.m.lender.margin,
      leverage: a.m.lender.leverage,
      coverage: a.m.lender.coverage,
      capexToRevenue: a.m.revenue > 0 ? a.m.capex / a.m.revenue : null,
    };
  }

  function renderPeers(a) {
    const tbody = $('peer-table').querySelector('tbody');
    const tfoot = $('peer-table').querySelector('tfoot');
    const me = borrowerPeerRow(a);
    const row = function (name, p, cls) {
      return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + name + '</td><td class="num">' + (ok(p.revenue) ? Math.round(p.revenue).toLocaleString() : 'n/a') + '</td><td class="num">' + pct(p.margin) + '</td><td class="num">' + times(p.leverage) + '</td><td class="num">' + times(p.coverage) + '</td><td class="num">' + pct(p.capexToRevenue) + '</td></tr>';
    };
    if (!state.peers.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="hint">No peers loaded yet.</td></tr>';
      tfoot.innerHTML = row(esc(a.b.name) + ' (lender view)', me, 'borrower-row');
      $('peer-commentary').textContent = '';
      $('peer-chart-box').hidden = true;
      return;
    }
    const med = PC.peerSummary(state.peers);
    tbody.innerHTML = state.peers.map(function (p) {
      return row('<strong>' + esc(p.ticker) + '</strong> <span class="muted">' + esc(p.name) + '</span>', p);
    }).join('');
    tfoot.innerHTML = row('Peer median', med) + row(esc(a.b.name) + ' (lender view)', me, 'borrower-row');

    const notes = [];
    if (ok(med.leverage) && ok(me.leverage)) {
      const diff = me.leverage - med.leverage;
      notes.push('Leverage of ' + times(me.leverage) + ' is ' + (Math.abs(diff) < 0.5 ? 'close to' : diff > 0 ? times(diff) + ' above' : times(-diff) + ' below') +
        ' the public peer median of ' + times(med.leverage) + '. Private borrowers usually carry more debt than public peers, which is why private loans pay higher spreads.');
    }
    if (ok(med.margin) && ok(me.margin)) {
      const gap = me.margin - med.margin;
      notes.push('The lender-adjusted EBITDA margin of ' + pct(me.margin) + (Math.abs(gap) < 0.03 ? ' is in line with' : gap > 0.05 ? ' is well above' : gap > 0 ? ' is above' : ' is below') +
        ' peers (' + pct(med.margin) + ')' + (gap > 0.05 ? '. A margin far above peers is a reason to question the add-backs.' : '.'));
    }
    $('peer-commentary').textContent = notes.join(' ');

    $('peer-chart-box').hidden = false;
    const withLev = state.peers.filter(function (p) { return ok(p.leverage); });
    drawChart('peer', 'peer-chart', {
      type: 'bar',
      data: {
        labels: withLev.map(function (p) { return p.ticker; }).concat(['Peer median', 'Borrower']),
        datasets: [{
          label: 'Debt / EBITDA',
          data: withLev.map(function (p) { return round(p.leverage, 2); }).concat([round(med.leverage, 2), ok(me.leverage) ? round(me.leverage, 2) : null]),
          backgroundColor: withLev.map(function () { return '#9aa5b5'; }).concat(['#1f4e8c', '#a15c00']),
        }],
      },
      options: {
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return times(c.raw); } } } },
        scales: { y: { beginAtZero: true, title: { display: true, text: 'Debt / EBITDA (x)' } } },
      },
    });
  }

  async function loadPeers(ev) {
    ev.preventDefault();
    const tickers = $('peer-tickers').value.toUpperCase().split(/[\s,;]+/).filter(Boolean)
      .filter(function (t, i, arr) { return arr.indexOf(t) === i; }).slice(0, 8);
    if (!tickers.length) { $('peer-status').textContent = 'Type at least one ticker.'; return; }
    $('peer-load').disabled = true;
    $('peer-status').className = 'hint';
    $('peer-status').textContent = 'Loading ' + tickers.join(', ') + ' from SEC EDGAR…';

    const results = {}, errors = [];
    let next = 0;
    async function worker() {
      while (next < tickers.length) {
        const t = tickers[next++];
        try {
          if (!peerCache[t]) peerCache[t] = await window.SecClient.call('company', { ticker: t });
          results[t] = PC.peerMetrics(peerCache[t]);
        } catch (e) {
          errors.push(t + ': ' + e.message);
        }
      }
    }
    await Promise.all([worker(), worker(), worker()]); // at most 3 requests at a time
    state.peers = tickers.filter(function (t) { return results[t]; }).map(function (t) { return results[t]; });
    $('peer-load').disabled = false;
    $('peer-status').className = 'hint ' + (errors.length ? 'error' : 'ok');
    $('peer-status').textContent = 'Loaded ' + state.peers.length + ' of ' + tickers.length + ' peers (latest 10-K).' +
      (errors.length ? ' Skipped: ' + errors.join(' · ') : '');
    render();
  }

  // ---------------------------------------------------------------------------
  // Credit tests and memo
  // ---------------------------------------------------------------------------
  function renderMemo(a) {
    const b = a.b, m = a.m, adj = a.adj, r = a.rating, p = a.p;
    $('test-table').querySelector('tbody').innerHTML = a.tests.map(function (t) {
      const v = t.format === 'grade' ? t.value + ' (' + r.agency + ')' : fmt(t.value, t.format);
      return '<tr' + (t.status === 'fail' ? ' class="fail"' : '') + '><td>' + t.label + '</td><td class="num">' + v + '</td><td class="explain">' + t.policy + '</td><td><span class="badge ' + STATUS_TONE[t.status] + '">' + STATUS_TEXT[t.status] + '</span></td></tr>';
    }).join('');

    const seniority = (PC.SENIORITY[b.loan.seniority] || PC.SENIORITY['first-lien']).label.toLowerCase();
    const cuts = adj.lines.map(function (l) { return { d: l.description, cut: l.amount - l.accepted }; })
      .filter(function (c) { return c.cut > 0.05; }).sort(function (x, y) { return y.cut - x.cut; }).slice(0, 2);
    const cap = m.capacity;
    const status = {};
    a.tests.forEach(function (t) { status[t.key] = t.status; });

    const conditions = [];
    if (status.leverage !== 'pass' || status.fccr !== 'pass') {
      conditions.push('Reduce the loan to about ' + money(Math.floor(cap.supportable), 0) + ', the most the policy supports, or ask the owner to put in more equity.');
    }
    if (status.ltv !== 'pass') conditions.push('Require more equity: loan-to-value of ' + pct(m.ltv, 0) + ' is above the ' + pct(p.maxLtv, 0) + ' limit.');
    if (status.quality !== 'pass') conditions.push('Require a third-party quality of earnings (QoE) report to support the add-backs before closing.');
    if (status.rating !== 'pass') conditions.push('Add tighter covenants and monthly financial reporting given the weak rating.');
    if (status.pricing !== 'pass') conditions.push('Raise the spread to at least ' + bps(p.hurdleBps + r.expectedLoss * 10000) + ' to clear the hurdle after expected loss.');
    if (ok(m.lender.leverage)) {
      conditions.push('Set a maximum leverage covenant of about ' + times(m.lender.leverage / 0.75) + ' (lets EBITDA fall 25% before a breach) and a minimum FCCR of 1.10x, tested quarterly.');
    }

    const html = [
      '<h3>Request</h3>',
      '<p>' + esc(b.name) + ' (' + esc(industryLabel(b.industry)) + (b.sponsor ? ', owned by ' + esc(b.sponsor) : '') + ') requests a ' +
        money(b.loan.amount, 0) + ' ' + esc(seniority) + ' loan at SOFR + ' + b.loan.spreadBps + ' bps (' + pct(m.rate, 2) + ' all-in)' +
        (b.loan.otherDebt > 0 ? ', alongside ' + money(b.loan.otherDebt, 0) + ' of existing debt' : '') + '. ' +
        (m.ltv !== null ? 'The business is valued at ' + money(b.loan.enterpriseValue, 0) + ', so loan-to-value is ' + pct(m.ltv, 0) + '.' : 'No enterprise value was given.') + '</p>',
      '<h3>Earnings quality</h3>',
      '<p>Management presents adjusted EBITDA of ' + money(adj.management) + ', ' + pct(adj.addBackShare, 0) + ' above reported EBITDA of ' + money(adj.reported) +
        '. The lender accepts ' + money(adj.lender) + ', cutting ' + money(adj.disallowed) + ' (' + pct(adj.lenderHaircut, 0) + ' of management\'s figure)' +
        (adj.capReduction > 0.0001 ? ', including ' + money(adj.capReduction) + ' of projected savings above the ' + pct(PC.SYNERGY_CAP, 0) + ' cap' : '') + '.' +
        (cuts.length ? ' Largest cuts: ' + cuts.map(function (c) { return esc(c.d) + ' (' + money(c.cut) + ')'; }).join('; ') + '.' : '') + '</p>',
      '<h3>Leverage and cash flow</h3>',
      '<p>On the lender\'s EBITDA, debt is ' + times(m.lender.leverage) + ' EBITDA (management shows ' + times(m.management.leverage) + '). Fixed charge coverage is ' +
        times(m.lender.fccr) + ' against a ' + times(p.minFccr) + ' minimum. The policy supports a loan of up to ' + money(cap.supportable) + ' versus ' + money(b.loan.amount) + ' requested.' +
        (ok(m.growth) ? ' Reported EBITDA ' + (m.growth >= 0 ? 'grew ' : 'fell ') + pct(Math.abs(m.growth), 0) + ' in the last fiscal year.' : '') + '</p>',
      '<h3>Risk rating and pricing</h3>',
      '<p>Internal rating ' + r.grade + ' of 10 (about ' + r.agency + '), with a ' + pct(r.pd, 2) + ' probability of default and ' + pct(r.lgd, 0) +
        ' loss given default, for expected loss of ' + pct(r.expectedLoss, 2) + ' a year. After expected loss the spread is ' +
        bps(b.loan.spreadBps - r.expectedLoss * 10000) + ' versus a ' + p.hurdleBps + ' bps hurdle.</p>',
    ];
    if (state.peers.length) {
      html.push('<h3>Peer comparison</h3><p>' + esc($('peer-commentary').textContent) + '</p>');
    }
    html.push('<h3>Recommendation</h3>',
      '<div class="decision ' + a.decision.tone + '"><strong>' + esc(a.decision.decision) + '</strong>' + esc(a.decision.reason) + '</div>',
      '<p>' + (a.decision.tone === 'good' ? 'Suggested terms:' : 'Conditions to approve:') + '</p>',
      '<ul>' + conditions.map(function (c) { return '<li>' + c + '</li>'; }).join('') + '</ul>');
    $('pmemo-body').innerHTML = html.join('');
  }

  // ---------------------------------------------------------------------------
  // Charts
  // ---------------------------------------------------------------------------
  function drawChart(key, canvasId, config) {
    if (typeof Chart === 'undefined') return;
    if (charts[key]) charts[key].destroy();
    config.options = Object.assign({ animation: false, responsive: true }, config.options);
    charts[key] = new Chart($(canvasId), config);
  }

  // ---------------------------------------------------------------------------
  // Excel template
  // ---------------------------------------------------------------------------
  function slug(s) { return String(s || 'borrower').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'borrower'; }

  function downloadTemplate() {
    if (typeof XLSX === 'undefined') { setUpload('The Excel library did not load. Check your connection and refresh.', 'error'); return; }
    const rows = PC.buildTemplateRows(state.b);
    const wb = XLSX.utils.book_new();
    const instructions = [
      ['CreditLens Private: borrower template'],
      [''],
      ['1. Fill in the Borrower, Financials and Add-backs sheets. Figures are in $ millions.'],
      ['2. Financials: one column per period, oldest first. Name the last column "LTM ..." if it is the last twelve months.'],
      ['3. Add-backs: pick a category from this list: ' + Object.keys(PC.ADDBACK_CATEGORIES).map(function (k) { return PC.ADDBACK_CATEGORIES[k].label; }).join('; ') + '.'],
      ['   Leave the haircut blank to use the default for the category.'],
      ['4. Industry options: ' + Object.keys(PC.INDUSTRIES).map(function (k) { return PC.INDUSTRIES[k].label; }).join('; ') + '.'],
      ['5. Save, then click "Upload Excel" on the CreditLens Private page. The file is read in your browser and never uploaded to a server.'],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(instructions), 'Instructions');
    const widths = { Borrower: [38, 40], Financials: [24, 14, 14, 14, 14, 14], 'Add-backs': [50, 38, 14, 26] };
    Object.keys(rows).forEach(function (name) {
      const ws = XLSX.utils.aoa_to_sheet(rows[name]);
      ws['!cols'] = (widths[name] || []).map(function (w) { return { wch: w }; });
      XLSX.utils.book_append_sheet(wb, ws, name);
    });
    XLSX.writeFile(wb, slug(state.b.name) + '-creditlens-template.xlsx');
  }

  function setUpload(html, tone) {
    const el = $('upload-status');
    el.className = 'hint' + (tone ? ' ' + tone : '');
    el.innerHTML = html;
  }

  function handleUpload(ev) {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = ''; // let the same file be chosen again
    if (!file) return;
    if (typeof XLSX === 'undefined') { setUpload('The Excel library did not load. Check your connection and refresh.', 'error'); return; }
    if (file.size > 5 * 1024 * 1024) { setUpload('That file is over 5 MB. Use the CreditLens template.', 'error'); return; }
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const wb = XLSX.read(new Uint8Array(reader.result), { type: 'array' });
        const sheets = {};
        wb.SheetNames.forEach(function (n) { sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: true }); });
        const parsed = PC.parseTemplate(sheets);
        parsed.borrower.description = 'Uploaded from ' + file.name + '. Stays in this browser tab only.';
        state.uploaded = parsed.borrower;
        fillBorrowerSelect('uploaded');
        loadBorrower(state.uploaded);
        setUpload('Loaded <strong>' + esc(parsed.borrower.name) + '</strong>.' +
          (parsed.warnings.length ? '<ul>' + parsed.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>' : ''),
          parsed.warnings.length ? 'warn' : 'ok');
      } catch (e) {
        setUpload('Could not read that file: ' + esc(e.message), 'error');
      }
    };
    reader.onerror = function () { setUpload('Could not read that file.', 'error'); };
    reader.readAsArrayBuffer(file);
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  function num(v) { const n = parseFloat(v); return isNaN(n) ? 0 : n; }

  function wireEvents() {
    $('borrower-select').addEventListener('change', function (e) {
      const src = borrowerOptions().find(function (b) { return b.id === e.target.value; });
      if (src) loadBorrower(src);
    });

    // Profile and loan fields (data-path) and policy fields (data-policy).
    document.querySelector('.inputs-panel').addEventListener('input', function (e) {
      const el = e.target, scale = Number(el.dataset.scale || 1);
      if (el.dataset.path) {
        const isNum = el.type === 'number';
        setPath(state.b, el.dataset.path, isNum ? num(el.value) / scale : el.value);
        if (el.dataset.path === 'industry') {
          $('peer-tickers').value = (PC.INDUSTRIES[el.value] || { peers: [] }).peers.join(', ');
          state.peers = [];
          $('peer-status').textContent = 'Industry changed. Click "Load peers" to load the new peer group.';
        }
        render();
      } else if (el.dataset.policy) {
        state.policy[el.dataset.policy] = num(el.value) / scale;
        render();
      }
    });

    $('fin-table').addEventListener('input', function (e) {
      const el = e.target;
      if (!el.dataset.fin) return;
      state.b.financials[el.dataset.fin][Number(el.dataset.i)] = num(el.value);
      render();
    });

    const abTable = $('ab-table');
    abTable.addEventListener('input', function (e) {
      const el = e.target, i = Number(el.dataset.i), field = el.dataset.ab;
      if (!field) return;
      const line = state.b.addBacks[i];
      if (field === 'description') line.description = el.value;
      else if (field === 'amount') line.amount = num(el.value);
      else if (field === 'haircut') line.haircut = num(el.value);
      else if (field === 'category') {
        line.category = el.value;
        line.haircut = PC.defaultHaircut(el.value);
        buildAddBackTable(); // refresh the haircut menu to the new default
      }
      render();
    });
    abTable.addEventListener('click', function (e) {
      const btn = e.target.closest('[data-remove]');
      if (!btn) return;
      state.b.addBacks.splice(Number(btn.dataset.remove), 1);
      buildAddBackTable();
      render();
    });
    $('ab-add').addEventListener('click', function () {
      state.b.addBacks.push({ description: 'New add-back', category: 'nonrecurring', amount: 0, haircut: 0 });
      buildAddBackTable();
      render();
      const inputs = abTable.querySelectorAll('input[data-ab="description"]');
      if (inputs.length) { inputs[inputs.length - 1].focus(); inputs[inputs.length - 1].select(); }
    });

    $('qual-factors').addEventListener('change', function (e) {
      const key = e.target.dataset.qual;
      if (!key) return;
      state.b.qualitative[key] = Number(e.target.value);
      render();
    });

    $('peer-form').addEventListener('submit', loadPeers);
    $('download-template').addEventListener('click', downloadTemplate);
    $('upload-file').addEventListener('change', handleUpload);
    $('print-memo').addEventListener('click', function () { window.print(); });
  }

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------
  function init() {
    $('industry-select').innerHTML = Object.keys(PC.INDUSTRIES).map(function (k) {
      return '<option value="' + k + '">' + esc(PC.INDUSTRIES[k].label) + '</option>';
    }).join('');
    $('ab-legend').innerHTML = Object.keys(PC.ADDBACK_CATEGORIES).map(function (k) {
      const c = PC.ADDBACK_CATEGORIES[k];
      return '<dt>' + esc(c.label) + ' <span class="badge ' + (c.haircut === 0 ? 'good' : c.haircut >= 1 ? 'bad' : 'warn') + '">default haircut ' + Math.round(c.haircut * 100) + '%' + (c.capped ? ', capped' : '') + '</span></dt><dd>' + esc(c.help) + '</dd>';
    }).join('');
    document.querySelectorAll('[data-policy]').forEach(function (el) {
      const v = state.policy[el.dataset.policy];
      el.value = el.dataset.scale ? round(v * Number(el.dataset.scale), 4) : v;
    });
    wireEvents();
    fillBorrowerSelect(window.PRIVATE_BORROWERS[0].id);
    loadBorrower(window.PRIVATE_BORROWERS[0]);
  }

  init();
})();
