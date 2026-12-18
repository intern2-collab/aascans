// GET /api/news?section=orders&market=IN&symbol=HAL&q=text&before=ISO&limit=60 - latest news and filings, newest first.
// Public (no login). Sections: orders, concalls, results, actions, mna, updates, global, macro; or "all".
import { json, fail } from "../../fnlib/auth.js";

const SECTIONS = ["orders", "concalls", "results", "actions", "mna", "updates", "global", "macro"];

import { guestNow, GUEST } from "../../fnlib/gate.js";
export async function onRequestGet({ request, env, waitUntil, data }) {
  // guests (not signed in): the latest 10 items, no older pages; cached apart from members' answers
  const guest = guestNow(env, data && data.user);
  if (guest) { const u = new URL(request.url); u.searchParams.delete("before"); u.searchParams.set("limit", String(GUEST.news)); u.searchParams.set("_g", "1");
    request = new Request(u.toString(), request); }
  // the same answer for 30 s per URL from Cloudflare's edge cache: every open page asks once a minute, and the
  // database (free plan: 5M rows read a day) is read once per URL per 30 s instead of once per visitor
  const cache = caches.default, hit = await cache.match(request);
  if (hit) return hit;
  const p = new URL(request.url).searchParams;
  const where = [], args = [];
  const section = p.get("section") || "all";
  if (section !== "all") { if (!SECTIONS.includes(section)) return fail("unknown section"); where.push("section = ?"); args.push(section); }
  const market = p.get("market");
  if (market && ["IN", "US", "GLOBAL"].includes(market)) { where.push("market = ?"); args.push(market); }
  const sym = (p.get("symbol") || "").toUpperCase().slice(0, 20);
  if (sym) { where.push("symbol = ?"); args.push(sym); }
  const q = (p.get("q") || "").trim().slice(0, 60);
  if (q) { where.push("(title LIKE ? OR headline LIKE ? OR summary LIKE ? OR company LIKE ? OR symbol = ?)"); args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, q.toUpperCase()); }
  const imp = Number(p.get("min_importance")) || 0;
  if (imp >= 2 && imp <= 5) { where.push("importance >= ?"); args.push(imp); }
  const before = p.get("before");
  if (before && /^\d{4}-\d\d-\d\dT[\d:]+Z$/.test(before)) { where.push("filed_at < ?"); args.push(before); }
  const limit = Math.min(200, Math.max(1, Number(p.get("limit")) || 60));
  const res = (await env.DB.prepare(`SELECT id, section, market, symbol, company, title, headline, summary, importance, url, source, filed_at, seen_at,
      CASE WHEN section = 'concalls' THEN detail ELSE NULL END AS links FROM news
      ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY filed_at DESC LIMIT ${limit}`).bind(...args).all());
  const last = await env.DB.prepare("SELECT v AS t FROM news_meta WHERE k = 'polled'").all();   // 1 row
  const reads = (res.meta?.rows_read || 0) + (last.meta?.rows_read || 0);
  const out = new Response(JSON.stringify({ items: res.results, polled: last.results[0]?.t || null }),
    { headers: { "Content-Type": "application/json", "Cache-Control": guest ? "private, max-age=30" : "public, max-age=30", "X-Rows-Read": String(reads),
      ...(guest ? { "X-Locked-Total": "1" } : {}) } });
  waitUntil(cache.put(request, out.clone()));
  return out;
}
