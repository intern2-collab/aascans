// GET /api/news?section=orders&market=IN&symbol=HAL&q=text&before=ISO&limit=60 - latest news and filings, newest first.
// Public (no login). Sections: orders, concalls, results, actions, mna, updates, global, macro; or "all".
import { json, fail } from "../../fnlib/auth.js";

const SECTIONS = ["orders", "concalls", "results", "actions", "mna", "updates", "global", "macro"];

export async function onRequestGet({ request, env }) {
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
  const rows = (await env.DB.prepare(`SELECT id, section, market, symbol, company, title, headline, summary, importance, url, source, filed_at, seen_at,
      CASE WHEN section = 'concalls' THEN detail ELSE NULL END AS links FROM news
      ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY filed_at DESC LIMIT ${limit}`).bind(...args).all()).results;
  const last = await env.DB.prepare("SELECT MAX(seen_at) AS t FROM news").first();
  return new Response(JSON.stringify({ items: rows, polled: last && last.t }),
    { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=30" } });
}
