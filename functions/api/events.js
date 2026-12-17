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
  const res = await env.DB.prepare(`SELECT t.tag, t.symbol, t.filed_at, n.headline, n.title, substr(n.summary, 1, 400) AS sm, n.url, n.id FROM news_tags t JOIN news n ON n.id = t.id
      WHERE t.market = ? AND t.filed_at > ? ORDER BY t.filed_at DESC LIMIT 6000`).bind(market, since).all();
  const out = new Response(JSON.stringify({ items: res.results.map(r => [r.tag, r.symbol, r.filed_at, label(r), r.url, r.id]), days }),
    { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=600", "X-Rows-Read": String(res.meta?.rows_read || 0) } });
  waitUntil(cache.put(request, out.clone()));
  return out;
}

// a filing titled only "Updates" / "Press Release" / "Others by Listed Entity": the opening of its summary says what it is
const GENERIC = /^(general )?updates?$|^press release|media release|^others by |^bagging\/receiving|xbrl|^announcement|^disclosure|^intimation|material agreement/i;
const BOILER = /^(please find (enclosed|attached)|we (are )?(enclos(e|ing)|attach(ing)?|submit(ting)?)|(a |the )?(press|media) release|this is to inform|pursuant to|further to)[^.:]*?(titled|captioned|regarding|:)\s*/i;
function label(r) {
  const head = (r.headline || r.title || "").trim();
  if (head.length >= 25 && !GENERIC.test(head)) return head;
  let sm = (r.sm || "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 2; i++) sm = sm.replace(BOILER, "").replace(/^["'“”‘’ ]+/, "");
  const first = sm.split(/(?<=[.!?])\s/)[0].replace(/["”’]\s*\.?$/, "");
  return first.length >= 20 ? first.slice(0, 200) : head;
}
