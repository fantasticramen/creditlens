# CreditLens: Private Credit Underwriting

An interactive web tool that works through the steps a direct lender takes before lending to a private company.
It tests management's adjusted EBITDA, measures leverage and cash-flow coverage, sizes the largest loan the
lending policy allows, assigns an internal risk rating with expected loss, benchmarks the borrower against public
peers using SEC EDGAR data and writes a credit memo with a recommendation.

**Live demo:** [creditlens-one.vercel.app](https://creditlens-one.vercel.app)

## Why private credit is different

Public companies publish audited financials with the SEC. Private companies publish nothing, so lenders work from
the numbers the borrower sends them. Those numbers usually come with "add-backs", costs management asks the
lender to ignore, and there is no market price or agency rating to lean on. This tool models how a lender tests
the numbers and builds its own view of the risk.

## Features

| Section | What it does |
|---|---|
| **EBITDA add-backs** | Lists management's adjustments to EBITDA (deal fees, synergies, pro forma acquisitions…). Each category has a default lender haircut that can be overridden, and projected savings are capped at 20% of EBITDA. A waterfall chart bridges reported → lender → management EBITDA. |
| **Leverage & debt capacity** | Shows leverage, interest coverage and fixed charge coverage (FCCR) on both management's and the lender's EBITDA, plus loan-to-value. Sizes the largest loan that meets the leverage and FCCR limits. |
| **Internal risk rating** | 1–10 scale: 60% financial factors (leverage, FCCR, LTV, size, growth) and 40% analyst judgment (customer concentration, cyclicality, market position, management, sponsor). Maps to a probability of default; PD × loss given default = expected loss. |
| **Pricing check** | Spread over SOFR minus expected loss, compared with a hurdle. |
| **Public peer benchmark** | Pulls the latest 10-K of public peers from SEC EDGAR and compares margins, leverage, coverage and capex. |
| **Credit tests & memo** | Six policy tests give approve / approve with conditions / decline, with suggested conditions and covenant levels. Printable as a PDF. |
| **Excel template** | Download a template, fill in a real borrower and upload it. The file is read in the browser with SheetJS and never sent to a server. |

Four fictional borrowers show different lessons: aggressive add-backs (Summit), a clean deal (Brightpath),
a synergy cap that binds (Northstar) and a declining cyclical business that should be declined (Cascade).

## Methodology

- **Lender EBITDA** = reported EBITDA + each add-back × (1 − haircut). Projected savings (after haircut) are capped at
  20% of EBITDA before savings.
- **FCCR** = (EBITDA − capex − cash taxes) ÷ (interest + scheduled principal). Other debt is assumed to cost the
  same rate as the new loan.
- **Debt capacity** = the lower of (max leverage × lender EBITDA − other debt) and the loan at which FCCR equals
  the policy minimum.
- **Rating:** factor tiers 1–5 → combined score → grade 1–10. Default probabilities are illustrative, loosely based
  on long-run agency default studies. Loss given default: 35% first lien, 65% second lien.
- **Policy tests:** leverage, FCCR, loan-to-value, EBITDA quality (share of management EBITDA the lender cut),
  rating and spread after expected loss. Any fail → decline or restructure; any watch → approve with conditions.

## How the SEC peer data is mapped

Companies tag each number in their filings with standard XBRL labels, but different companies use different
labels for the same item. `lib/sec.js` tries several labels per input in order of preference:

- **Fiscal year:** the latest balance-sheet date in a 10-K. Quarterly figures and prior-year comparatives are ignored.
- **EBITDA** = operating income + depreciation & amortization.
- **Total debt** = long-term debt (including the current portion) + short-term borrowings. Leases are excluded.
- **Not supported:** banks, insurers and REITs, and foreign companies that file under IFRS.

Some companies report items under their own custom labels, which the SEC data feed leaves out; those show as n/a.

## Tech

- **Front end:** plain HTML, CSS and JavaScript with no build step, plus [Chart.js](https://www.chartjs.org/) and
  [SheetJS](https://sheetjs.com/) for Excel.
- **API:** two serverless functions on Vercel (Node.js) that call SEC EDGAR, with responses cached for a day.
- **Tests:** 32 unit tests for the credit model, the Excel template and the SEC data mapping. Open `tests.html` to run them.

```
index.html              the underwriting tool
private.html            redirect to index.html (keeps old links working)
css/styles.css          styling (responsive, with a print layout for the memo)
js/private-credit.js    the credit math: add-backs, leverage, capacity, rating, tests, Excel template
js/private-app.js       the page: inputs, tables, charts, peers, upload/download
js/private-borrowers.js sample borrowers (fictional)
js/sec-client.js        calls the SEC API (or lib/sec.js directly when previewing locally)
lib/sec.js              SEC EDGAR lookup and XBRL mapping
api/company.js          serverless function: GET /api/company?ticker=FAST
api/search.js           serverless function: GET /api/search?q=fastenal
tests.html              test runner (js/tests.js, js/private-tests.js, js/sec-tests.js)
```

## Deploy (free)

1. Put this folder in a GitHub repository (upload the files on github.com, or use Git).
2. Sign in to [vercel.com](https://vercel.com) with GitHub, click **Add New → Project** and import the repository.
   Leave the framework preset as **Other** and the build settings empty.
3. Before deploying, open **Environment Variables** and add:
   `SEC_USER_AGENT` = `CreditLens your-email@example.com`
   (The SEC requires a contact email on every request. It is kept private in Vercel, not in the code.)
4. Click **Deploy**. Every later change pushed to GitHub redeploys automatically.

## Disclaimer

Educational project. The sample borrowers are fictional, the rating, default probabilities and policy limits are
illustrative rather than any lender's methodology, and nothing here is investment advice. Peer data comes from SEC
EDGAR and may contain mapping errors, so check figures against the filing.
