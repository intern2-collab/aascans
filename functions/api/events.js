// GET /api/events?market=IN&days=180 - company events for the sector pages: order wins, M&A, product launches, new markets /
// exports, capacity / new plants, regulatory approvals (tagged by rules in tools/news_summarize.py event_tags). Public.
// Same answer for 10 minutes per URL from Cloudflare's edge cache, so the database is read a few times an hour at most.
import { fail } from "../../fnlib/auth.js";

export async function onRequestGet({ request, env, waitUntil }) {
  const cache = caches.default, hit = await cache.match(request);
  if (hit) return hit;
  const p = new URL(request.url).searchParams;
  const market = (p.get("market") || "IN").toUpperCase();
  if (!["IN", "US"].includes(market)) return fail("market must be IN or US");
  const days = Math.min(200, Math.max(7, Number(p.get("days")) || 180));
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 19) + "Z";
  const res = await env.DB.prepare(`SELECT t.tag, t.symbol, t.filed_at, n.headline, n.title, n.url, n.id FROM news_tags t JOIN news n ON n.id = t.id
      WHERE t.market = ? AND t.filed_at > ? ORDER BY t.filed_at DESC LIMIT 6000`).bind(market, since).all();
  const out = new Response(JSON.stringify({ items: res.results.map(r => [r.tag, r.symbol, r.filed_at, r.headline || r.title, r.url, r.id]), days }),
    { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=600", "X-Rows-Read": String(res.meta?.rows_read || 0) } });
  waitUntil(cache.put(request, out.clone()));
  return out;
}
