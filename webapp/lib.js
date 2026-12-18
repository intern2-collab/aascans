/* Shared helpers for every page (the rotation code from the SGC site uses the same names). */
"use strict";
const $ = s => document.querySelector(s);
const view = document.getElementById("view");
const isNA = v => v && typeof v === "object" && "na" in v;
function na(v) { return `<span class="muted" title="${esc(isNA(v) ? v.na : "not available")}">—</span>`; }
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function pctF(v, d = 1) { if (v == null || isNA(v)) return na(v); return (v * 100).toFixed(d) + "%"; }
function pctP(v, d = 2) { if (v == null || isNA(v)) return na(v); return (v > 0 ? "+" : "") + Number(v).toFixed(d) + "%"; }
function num(v, d = 2) { if (v == null || isNA(v) || v === "") return na(v); return Number(v).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d }); }
function sign(v) { return v == null || isNA(v) ? "" : v > 0 ? "pos" : v < 0 ? "neg" : ""; }
const label = s => String(s ?? "").replace(/_/g, " ").replace(/\bS1toS2\b/, "S1→S2");
function pill(v, extra = "") { if (v == null || isNA(v)) return na(v); return `<span class="pill ${esc(String(v))} ${extra}">${esc(label(v))}</span>`; }
const css = k => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
function card(title, body, sub = "", cls = "") { return `<section class="box ${cls}"><h3>${title}</h3>${sub ? `<div class="sub">${sub}</div>` : ""}${body}</section>`; }
function chartBox(id, cls = "") { return `<div class="chart ${cls}" id="${id}"></div>`; }
const debounce = (fn, ms = 120) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ---- data: every file is fetched once per visit and kept in memory
const _cache = new Map(), LOCKED_TOTAL = {};
function getJSON(path) {
  if (!_cache.has(path)) _cache.set(path, fetch(path).then(async r => {
      if (r.status === 401) {                      // a members-only file (the server's lock): the page shows a sign-in card
        let j = {}; try { j = await r.json(); } catch (e) {}
        throw Object.assign(new Error(j.detail || "Sign in to see this"), { locked: true });
      }
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      const t = r.headers.get("X-Locked-Total"); if (t) LOCKED_TOTAL[path] = +t;
      return r.json(); })
    .catch(e => { _cache.delete(path); throw e; }));
  return _cache.get(path);
}
// ---- locks for guests (the server decides; this only explains)
function lockCard(msg, small) {
  return `<section class="box lockbox${small ? " small" : ""}"><h3>🔒 Sign in to continue</h3><p>${esc(msg || "This part of the site is for members.")}</p>
    <a class="btn" href="#/login">Sign in or create a free account</a></section>`;
}
const isMember = () => typeof PF !== "undefined" && PF.me && !PF.me.off;
const isGuest = () => typeof PF !== "undefined" && PF.me === null && PF.locks;      // not signed in, and the site's locks are on
// guests: at most PREVIEW.n different items of a kind (sector pages, model portfolios), counted in this browser for 30 days.
// (Their data also feeds other pages, so these limits are on the page; charts, companies, ETFs, rotation and news are
// limited by the server.)
const PREVIEW = { n: 2, rows: 15, sectors: 5 };
function previewOk(kind, id, n = PREVIEW.n) {
  if (!isGuest()) return true;
  const key = "aas_prev_" + kind, now = Date.now();
  let seen = {}; try { seen = JSON.parse(localStorage.getItem(key) || "{}"); } catch (e) {}
  for (const [k, t] of Object.entries(seen)) if (now - t > 30 * 864e5) delete seen[k];
  if (!(id in seen)) { if (Object.keys(seen).length >= n) return false; seen[id] = now; }
  localStorage.setItem(key, JSON.stringify(seen));
  return true;
}
// ---- what a signed-in member uses (sent in small batches; the admin sees it). Guests are not tracked.
const TRK = { q: [], t: null };
function track(k, p, i) {
  if (typeof PF !== "undefined" && PF.me !== undefined && !isMember()) return;    // a known guest; before sign-in is checked, keep it
  if (TRK.q.length > 200) return;
  TRK.q.push({ k, p: p || "", i: i || "" });
  if (TRK.q.length >= 20) trackFlush(); else if (!TRK.t) TRK.t = setTimeout(trackFlush, 15000);
}
function trackFlush() {
  clearTimeout(TRK.t); TRK.t = null;
  if (!TRK.q.length) return;
  const events = TRK.q.splice(0);
  if (!isMember()) return;                          // a guest: nothing is sent
  fetch("api/track", { method: "POST", keepalive: true, credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ events }) }).catch(() => {});
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") trackFlush(); });
// the SGC rotation code asks for /api/rrg/<key>; here that is a static file
function api(path) {
  const m = path.match(/^\/api\/rrg\/(\w+)/);
  return getJSON(m ? `data/sgc/rrg_${m[1]}.json` : path);
}

// ---- charts (ECharts is loaded only by the pages that draw with it)
let _ec = null;
const charts = [];
function loadECharts() {
  if (window.echarts) return Promise.resolve();
  if (!_ec) _ec = new Promise((ok, bad) => { const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.min.js"; s.onload = ok; s.onerror = () => bad(new Error("chart library failed to load"));
    document.head.appendChild(s); });
  return _ec;
}
function mount(id, option) {
  const el = document.getElementById(id); if (!el || !window.echarts) return;
  const c = echarts.init(el, null, { renderer: "canvas" });
  const base = { textStyle: { fontFamily: "Inter", color: css("--muted") }, grid: { left: 52, right: 22, top: 34, bottom: 34 },
    tooltip: { trigger: "axis", backgroundColor: css("--panel"), borderColor: css("--line"), textStyle: { color: css("--ink") } },
    legend: { top: 0, textStyle: { color: css("--muted") } } };
  c.setOption(Object.assign(base, option)); charts.push(c); return c;
}
function axisStyle(extra = {}) { return Object.assign({ axisLine: { lineStyle: { color: css("--line") } }, splitLine: { lineStyle: { color: css("--line") } },
  axisLabel: { color: css("--muted") } }, extra); }
function disposeCharts() { while (charts.length) { const c = charts.pop(); try { c.dispose(); } catch (e) {} } }
window.addEventListener("resize", debounce(() => charts.forEach(c => { try { c.resize(); } catch (e) {} }), 150));

// ---- near-live prices: /live/quote (Yahoo, seconds behind the exchange; kept 30 s on the server).
// A page asks once a minute while it is open and visible; route changes and closing a popup stop it.
async function liveQuotes(syms) {
  syms = [...new Set(syms.filter(Boolean))];
  const out = {};
  for (let i = 0; i < syms.length; i += 40) {
    try { const r = await fetch(`live/quote?s=${encodeURIComponent(syms.slice(i, i + 40).join(","))}`);
      if (r.ok) Object.assign(out, (await r.json()).q || {}); } catch (e) {}
  }
  return out;
}
let _liveT = null;
function liveEvery(fn, ms = 60000) { liveStop(); fn(true); _liveT = setInterval(() => { if (!document.hidden) fn(false); }, ms); }
function liveStop() { if (_liveT) clearInterval(_liveT); _liveT = null; }
const liveTime = t => new Date(t * 1000).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
// one line: "Live ₹918.80 +7.5% today · 14:18"
function liveLine(q, cur = "₹") {
  if (!q) return "";
  const ch = q.pc ? q.p / q.pc - 1 : null;
  return `<span class="live" title="Near-live price (seconds to a minute behind the exchange), refreshed every minute; the scan itself uses the scheduled update">Live <b>${esc(cur)}${num(q.p)}</b>${ch != null ? ` <span class="${sign(ch)}">${(ch > 0 ? "+" : "") + (ch * 100).toFixed(2)}% today</span>` : ""} · ${liveTime(q.t)}</span>`;
}
// prices.json with today's near-live price added as the latest point of each series (only when it is a newer day
// than the last close the site has), so portfolio values and returns move during the day
function withLive(P, quotes) {
  const S = Object.assign({}, P.series || {}); let at = 0, day = "";
  for (const [s, q] of Object.entries(quotes)) {
    const ser = S[s]; if (!q || !ser || !ser.length || q.d <= ser[ser.length - 1][0]) continue;
    S[s] = ser.concat([[q.d, q.p]]); if (q.t > at) { at = q.t; day = q.d; }
  }
  return Object.assign({}, P, { series: S, liveAt: at, liveDay: day });
}
