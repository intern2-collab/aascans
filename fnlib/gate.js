// Server-side locks: what a visitor who has not signed in (a guest) may load. Signed-in members get everything.
//   pattern scans  the first 7 setups of each list, and their charts (the full-size chart window is for members)
//   companies      2 companies' fundamentals in 30 days (per internet address), and those companies' charts
//   ETF scan       members only
//   rotation       India and US: every stock's numbers WITHOUT its name, so the sector view is complete and exact;
//                  the companies in a sector are for members
//   news           the latest 5 items (functions/api/news.js)
//   portfolios     model portfolios members only (My portfolios needs an account anyway)
// (screener rows and sector pages are limited on the page itself: their data feeds other pages)
// A guest is known only by a hash of their internet address. If the database is missing or fails, the data stays open,
// so the site never goes dark; and until the Gmail secrets are set (nobody could sign up), everything stays open.
import { currentUser, sha256, now } from "./auth.js";
import { mailReady } from "./mail.js";

export const GUEST = { setups: 7, companies: 2, news: 5, days: 30 };
export const FULL = "Sign in to get full access (free).";

export const locked = msg => new Response(JSON.stringify({ detail: msg, locked: true }),
  { status: 401, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

// members' copies: not kept by shared caches, and the browser asks again each time (a copy must not outlive the session)
export function mine(res, extra = {}) {
  const h = new Headers(res.headers);
  h.set("Cache-Control", "private, no-cache"); h.set("Vary", "Cookie");      // re-checked on every use: never reused after signing out
  for (const [k, v] of Object.entries(extra)) h.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export const guestNow = (env, user) => !!env.DB && mailReady(env) && !user;     // for /api endpoints (user from the middleware)
export async function who({ request, env }) {
  if (!env.DB || !mailReady(env)) return { open: true };      // no locks until sign-up codes can be emailed (Gmail secrets set)
  try {
    const u = await currentUser(request, env);
    if (u) return { user: u };
    return { gid: await sha256("guest:" + (request.headers.get("CF-Connecting-IP") || "")) };
  } catch (e) { return { open: true }; }
}

// the setups a guest sees: the first 10 of the weekly and daily lists (kept 5 minutes per server)
let TOP = { at: 0, ids: null };
export async function topIds({ request, env }) {
  if (TOP.ids && Date.now() - TOP.at < 300e3) return TOP.ids;
  const ids = new Set();
  for (const tf of ["weekly", "daily", "etf_weekly", "etf_daily"]) {
    try { (await (await env.ASSETS.fetch(new URL(`/data/scans/${tf}.json`, request.url))).json()).slice(0, GUEST.setups).forEach(r => ids.add(r.f)); }
    catch (e) { /* no list yet */ }
  }
  TOP = { at: Date.now(), ids };
  return ids;
}

const since = () => new Date(Date.now() - GUEST.days * 864e5).toISOString();
export async function guestHas(env, gid, kind, item) {
  return !!(await env.DB.prepare("SELECT 1 AS y FROM guest_use WHERE gid = ? AND kind = ? AND item = ? AND at > ?").bind(gid, kind, item, since()).first());
}
// true if the guest may open this item: already opened, or under the limit (then it is counted)
export async function guestUse(env, gid, kind, item, limit) {
  if (await guestHas(env, gid, kind, item)) return true;
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM guest_use WHERE gid = ? AND kind = ? AND at > ?").bind(gid, kind, since()).first()).n;
  if (n >= limit) return false;
  await env.DB.prepare("INSERT OR REPLACE INTO guest_use (gid, kind, item, at) VALUES (?, ?, ?, ?)").bind(gid, kind, item, now()).run();
  if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM guest_use WHERE at < ?").bind(since()).run();
  return true;
}
export const fileId = url => decodeURIComponent(new URL(url).pathname.split("/").pop() || "").replace(/\.json$/, "");
