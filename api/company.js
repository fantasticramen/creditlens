/*
 * Serverless function on Vercel: GET /api/company?ticker=F
 * Returns the company's latest 10-K financials in CreditLens format.
 * Requires the SEC_USER_AGENT environment variable (set in Vercel project settings).
 */
import { getCompany } from '../lib/sec.js';

export default async function handler(req, res) {
  const userAgent = process.env.SEC_USER_AGENT;
  if (!userAgent) {
    return res.status(500).json({ error: 'The server is missing its SEC_USER_AGENT setting.' });
  }
  try {
    const data = await getCompany(req.query.ticker, { userAgent: userAgent });
    // Let Vercel's CDN reuse the answer for a day, so the SEC isn't asked twice.
    res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json(data);
  } catch (e) {
    if (!e.status) console.error(e);
    return res.status(e.status || 500).json({ error: e.status ? e.message : 'Unexpected server error.' });
  }
}
