/*
 * tests.js: a tiny test kit shared by private-tests.js and sec-tests.js.
 * Open tests.html in a browser to run the tests. Every test should show PASS.
 */
(function () {
  'use strict';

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
  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }

  function renderResults() {
    const passed = results.filter(function (r) { return r.ok; }).length;
    const summary = document.getElementById('summary');
    summary.textContent = passed + ' of ' + results.length + ' tests passed';
    summary.className = passed === results.length ? 'ok' : 'fail';
    document.getElementById('results').innerHTML = results.map(function (r) {
      return '<li class="' + (r.ok ? 'ok' : 'fail') + '"><strong>' + (r.ok ? 'PASS' : 'FAIL') + '</strong> ' + escapeHtml(r.name) +
        (r.ok ? '' : '<br><code>' + escapeHtml(r.error) + '</code>') + '</li>';
    }).join('');
    window.TEST_RESULTS = { passed: passed, total: results.length, results: results };
  }

  window.TestKit = { test: test, assertEqual: assertEqual, assertClose: assertClose, render: renderResults };
})();
