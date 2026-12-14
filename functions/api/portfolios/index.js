// GET /api/portfolios: your portfolios and their holdings. POST /api/portfolios: make one
//   {name, market: "in"|"us", capital, source: "custom" | model id, holdings: [{symbol, name, amount}]}.
// Each holding is bought at the close of the day it is made (the site's next update fills in the price and shares).
import { json, fail, readBody, now } from "../../../fnlib/auth.js";

const TZ = { in: "Asia/Kolkata", us: "America/New_York" };
const SYM = /^[A-Z0-9][A-Z0-9&.\-]{0,19}$/;

export async function onRequestGet({ env, data }) {
  if (!data.user) return fail("Log in first", 401);
  const pf = (await env.DB.prepare("SELECT * FROM portfolios WHERE user_id = ? ORDER BY id DESC").bind(data.user.id).all()).results;
  const ids = pf.map(p => p.id);
  const hs = ids.length ? (await env.DB.prepare(`SELECT * FROM holdings WHERE portfolio_id IN (${ids.map(() => "?").join(",")}) ORDER BY id`)
    .bind(...ids).all()).results : [];
  pf.forEach(p => (p.holdings = hs.filter(h => h.portfolio_id === p.id)));
  return json({ portfolios: pf });
}

export async function onRequestPost({ request, env, data }) {
  if (!data.user) return fail("Log in first", 401);
  const b = await readBody(request);
  const market = b.market === "us" ? "us" : b.market === "in" ? "in" : null;
  if (!market) return fail("Pick India or US");
  const name = String(b.name || "").trim().slice(0, 60);
  if (!name) return fail("Give the portfolio a name");
  const capital = Number(b.capital);
  if (!(capital >= 1000 && capital <= 1e10)) return fail("Capital must be between 1,000 and 10,000,000,000");
  const hs = Array.isArray(b.holdings) ? b.holdings : [];
  if (!hs.length || hs.length > 30) return fail("Add between 1 and 30 stocks");
  const seen = new Set(); let total = 0;
  for (const h of hs) {
    h.symbol = String(h.symbol || "").trim().toUpperCase(); h.amount = Number(h.amount);
    if (!SYM.test(h.symbol)) return fail(`Not a valid symbol: ${h.symbol.slice(0, 20)}`);
    if (seen.has(h.symbol)) return fail(`${h.symbol} is in the list twice`);
    if (!(h.amount > 0)) return fail(`Give ${h.symbol} an amount above 0`);
    seen.add(h.symbol); total += h.amount;
  }
  if (total > capital * 1.0001) return fail("The amounts add up to more than the capital");
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM portfolios WHERE user_id = ?").bind(data.user.id).first();
  if (n.n >= 50) return fail("You have 50 portfolios, the most allowed. Delete one first.");
  const day = new Date().toLocaleDateString("en-CA", { timeZone: TZ[market] });
  const source = String(b.source || "custom").slice(0, 60);
  const p = await env.DB.prepare("INSERT INTO portfolios (user_id, name, market, capital, source, created_at, start_date) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(data.user.id, name, market, capital, source, now(), day).first();
  await env.DB.batch(hs.map(h => env.DB.prepare("INSERT INTO holdings (portfolio_id, symbol, name, amount, entry_date) VALUES (?, ?, ?, ?, ?)")
    .bind(p.id, h.symbol, String(h.name || "").slice(0, 80), h.amount, day)));
  return json({ ok: true, id: p.id });
}
