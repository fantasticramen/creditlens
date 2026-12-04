/*
 * Serverless function on Vercel: GET /api/search?q=ford
 * Returns up to 8 matching companies: { results: [{ ticker, name, cik }] }.
 */
import { searchCompanies } from '../lib/sec.js';

export default async function handler(req, res) {
  const userAgent = process.env.SEC_USER_AGENT;
  if (!userAgent) {
    return res.status(500).json({ error: 'The server is missing its SEC_USER_AGENT setting.' });
  }
  try {
    const data = await searchCompanies(req.query.q, { userAgent: userAgent });
    res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json(data);
  } catch (e) {
    if (!e.status) console.error(e);
    return res.status(e.status || 500).json({ error: e.status ? e.message : 'Unexpected server error.' });
  }
}
