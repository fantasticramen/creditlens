# CreditLens: Corporate Credit Analyzer

An interactive web tool that does the core work of a corporate credit analyst. Look up any US public company and
it pulls the latest 10-K financials from SEC EDGAR. It then scores the company's financial strength, estimates an
implied credit rating, stress-tests the result, sizes a new term loan against covenants and writes a credit memo
with a lending recommendation.

**Live demo:** [creditlens-one.vercel.app](https://creditlens-one.vercel.app) · try looking up `KO`, `DAL` or `MSFT`

## Features

| Section | What it does |
|---|---|
| **SEC company lookup** | Search by ticker or name. A serverless API fetches the company's latest 10-K data from SEC EDGAR (XBRL) and maps it to the model's inputs. Missing or estimated figures are flagged, and the analysis is marked as a draft until missing values are entered. |
| **Credit overview** | Calculates leverage (Debt/EBITDA), interest coverage, FCF/Debt, Debt/Capital and EBITDA margin. Scores each metric in a tier and maps the weighted score to an implied rating from AAA to CCC. |
| **Altman Z-score** | Bankruptcy-risk model with both the original Z (manufacturers) and Z'' (non-manufacturers). The model is chosen automatically from the company's SEC industry code. A distress-zone score lowers the rating one category. |
| **Stress test** | Sliders for an EBITDA decline, an interest-rate shock and the floating-rate share of debt. Shows base vs. stressed ratios and rating, plus a sensitivity chart against covenant levels. |
| **Loan & covenants** | Sizes a new term loan, builds the amortization schedule with a balloon payment and tests maximum-leverage and minimum-coverage covenants every year. Calculates DSCR and EBITDA cushion (covenant headroom), with a CSV export. |
| **Credit memo** | Auto-generated committee-style memo covering borrower and data source, request, credit profile, strengths, risks, downside case and recommendation. It can be printed or saved as a PDF. |

Four fictional sample companies (from AA to CCC) are included for demos, and every input can be edited.

## CreditLens Private: underwriting private companies

Private companies don't file with the SEC, so lenders work from the numbers the borrower sends them. The
[private credit page](https://creditlens-one.vercel.app/private.html) follows a direct lender's underwriting steps:

| Section | What it does |
|---|---|
| **EBITDA add-backs** | Lists management's adjustments to EBITDA (deal fees, synergies, pro forma acquisitions…). Each category has a default lender haircut that can be overridden, and projected savings are capped at 20% of EBITDA. A waterfall chart bridges reported → lender → management EBITDA. |
| **Leverage & debt capacity** | Shows leverage, coverage and fixed charge coverage (FCCR) on both management's and the lender's EBITDA, plus loan-to-value. Sizes the largest loan that meets the leverage and FCCR limits. |
| **Internal risk rating** | 1–10 scale: 60% financial factors (leverage, FCCR, LTV, size, growth) and 40% analyst judgment (customer concentration, cyclicality, market position, management, sponsor). Maps to a probability of default; PD × loss given default = expected loss. |
| **Pricing check** | Spread over SOFR minus expected loss, compared with a hurdle. |
| **Public peer benchmark** | Pulls the latest 10-K of public peers from SEC EDGAR (reusing `lib/sec.js`) and compares margins and leverage. |
| **Credit tests & memo** | Six policy tests give approve / approve with conditions / decline, with suggested conditions and covenant levels. |
| **Excel template** | Download a template, fill in a real borrower and upload it. The file is read in the browser with SheetJS and never sent to a server. |

Four fictional borrowers show different lessons: aggressive add-backs (Summit), a clean deal (Brightpath),
a synergy cap that binds (Northstar) and a declining cyclical business that should be declined (Cascade).

## How the SEC data is mapped

Companies tag each number in their filings with standard XBRL labels, but different companies use different
labels for the same item. `lib/sec.js` tries several labels per input in order of preference:

- **Fiscal year:** the latest balance-sheet date in a 10-K. Values are taken from that 10-K, and quarterly
  figures and prior-year comparatives are ignored.
- **EBITDA** = operating income + depreciation & amortization (EBITDA is not a reported figure).
- **Total debt** = long-term debt (including the current portion) + short-term borrowings. Leases are excluded.
- **Interest expense:** falls back to cash interest paid if expense isn't tagged (flagged as an estimate).
- **Market value:** the SEC has no share prices, so the public float from the 10-K cover page is used and flagged
  as an estimate.
- **Not supported:** banks, insurers and REITs (SIC 6000–6799), which need different credit metrics, and foreign
  companies that file under IFRS.

**Known limitation:** some companies report items under their own custom labels, which the SEC data feed
doesn't include (for example, Ford's debt). Those inputs are marked "missing" for the user to fill in from the 10-K.
Companies with captive finance arms (Ford, Caterpillar) also show consolidated debt, while credit analysts usually
look at the industrial business on its own.

## Methodology

- **Scorecard weights:** leverage 30%, coverage 25%, FCF/Debt 20%, Debt/Capital 10%, EBITDA margin 15%.
  The leverage tiers loosely follow published rating-agency financial-risk tables; the rest are illustrative.
- **Altman Z (1968):** `1.2·X1 + 1.4·X2 + 3.3·X3 + 0.6·X4 + 1.0·X5` (safe > 2.99, distress < 1.81)
- **Altman Z'' (1995):** `6.56·X1 + 3.26·X2 + 6.72·X3 + 1.05·X4` (safe > 2.6, distress < 1.1)
- **Stress test:** D&A held constant; extra interest = debt × floating share × rate shock.
- **Loan:** proceeds fund an investment and no EBITDA is credited from it (conservative). Existing debt is held flat.
  DSCR = (EBITDA − capex) ÷ (interest + scheduled principal), excluding the balloon.
  EBITDA cushion = how far EBITDA can fall before the tighter covenant breaks.

## Tech

- **Front end:** plain HTML, CSS and JavaScript with no build step, plus [Chart.js](https://www.chartjs.org/).
- **API:** two serverless functions on Vercel (Node.js) that call SEC EDGAR, with responses cached for a day.
- **Excel:** [SheetJS](https://sheetjs.com/) reads and writes the private credit template in the browser.
- **Tests:** 51 unit tests for the financial math, the private credit model and the SEC data mapping. Open `tests.html` to run them.

```
index.html             public company analyzer
private.html           private credit underwriting
css/styles.css         styling (responsive, with a print layout for the memos)
js/credit.js           public company math: ratios, scorecard, Altman, stress, loan schedule
js/app.js              public company page: inputs, tables and charts
js/companies.js        sample public company data
js/private-credit.js   private credit math: add-backs, leverage, capacity, rating, tests, Excel template
js/private-app.js      private credit page: inputs, tables, charts, peers, upload/download
js/private-borrowers.js  sample private borrowers (fictional)
js/sec-client.js       calls the SEC API (or lib/sec.js directly when previewing locally)
lib/sec.js          SEC EDGAR lookup and XBRL-to-model mapping
api/company.js      serverless function: GET /api/company?ticker=F
api/search.js       serverless function: GET /api/search?q=ford
tests.html          test runner (js/tests.js, js/private-tests.js, js/sec-tests.js)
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

Educational project. The sample companies are fictional, the rating is an illustrative scorecard rather than an
agency methodology, and nothing here is investment advice. Financial data comes from SEC EDGAR and may contain
mapping errors, so check figures against the filing.
