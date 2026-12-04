/*
 * sec-client.js: one way for every page to ask for SEC data.
 *
 * On the live site the browser calls our own API (api/company.js and api/search.js on Vercel).
 * When previewing locally there is no API, so the same code in lib/sec.js runs in the
 * browser and reaches the SEC through the local server (serve.ps1).
 *
 * Usage: await SecClient.call('company', { ticker: 'KO' })  or  SecClient.call('search', { q: 'coca' })
 */
(function () {
  'use strict';

  const IS_LOCAL = location.hostname === 'localhost' || location.hostname === '127.0.0.1';

  async function call(name, params) {
    if (IS_LOCAL) {
      const sec = await import('../lib/sec.js');
      const fetchFn = function (url) {
        return fetch(url.replace('https://www.sec.gov/', '/sec-www/').replace('https://data.sec.gov/', '/sec-data/'));
      };
      return name === 'company'
        ? sec.getCompany(params.ticker, { fetchFn: fetchFn })
        : sec.searchCompanies(params.q, { fetchFn: fetchFn });
    }
    let res;
    try {
      res = await fetch('api/' + name + '?' + new URLSearchParams(params));
    } catch (e) {
      throw new Error('Could not reach the CreditLens API. Check your connection.');
    }
    const isJson = (res.headers.get('content-type') || '').indexOf('application/json') !== -1;
    if (!isJson) {
      throw new Error('SEC lookup needs the CreditLens API, which runs when the site is deployed on Vercel. The sample companies still work.');
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed.');
    return data;
  }

  window.SecClient = { call: call };
})();
