/* India and US fundamental screeners, read from the screener tabs of the Google Sheet.
   The sheet's metric tabs (ROCE Improving, ROE Improving, ... ALL IMPROVING) are presets here; column views keep the
   table readable (the sheet has 70 columns); a click opens one company's six-year history. */
"use strict";

const SC_MONEY = { in: c => /\(Cr\)$/.test(c) || /^(Sales|Profit) FY/.test(c), us: c => /^(Market Cap|Latest Rev|Latest Profit|Sales FY|Profit FY|Debt)$|^(Sales|Profit) FY/.test(c) };
// the ten measures asked for, side by side
const SC_KEY = {
  in: ["Market Cap (Cr)", "Market Cap Category", "P/E", "PEG", "ROE %", "ROCE %", "ROA %", "D/E", "Debt (Cr)", "Sales CAGR 3Y %", "Sales CAGR 5Y %", "Sales CAGR 10Y %",
       "Profit CAGR 3Y %", "Profit CAGR 5Y %", "Profit CAGR 10Y %", "Promoter Chg QoQ", "FII Chg QoQ", "DII Chg QoQ", "AASCANS Score", "Tests Met"],
  us: ["Market Cap", "Market Cap Category", "P/E", "PEG", "ROE %", "ROCE %", "D/E", "Debt", "Sales CAGR 3Y %", "Sales CAGR 5Y %", "Sales CAGR 10Y %",
       "Profit CAGR 3Y %", "Profit CAGR 5Y %", "Profit CAGR 10Y %", "Inst Own %", "Inst Chg QoQ", "AASCANS Score", "Tests Met"] };
const SC_CAPS = ["Large", "Mid", "Small", "Micro"];
const SC_CAP_RULE = { in: "SEBI / AMFI ranks by market cap: Large = top 100, Mid = 101-250, Small = 251-500, Micro = beyond 500",
                      us: "Large ≥ $10 bn, Mid $2-10 bn, Small $300 m-2 bn, Micro < $300 m" };
const SC_VIEWS = {
  key: { name: "Key metrics", cols: SC_KEY },
  overview: { name: "Overview", cols: { in: ["Market Cap (Cr)", "P/E", "P/B", "ROE %", "ROCE %", "D/E", "OPM %", "Rev Growth YoY %", "Profit Growth YoY %", "Promoter %", "Improve Score", "Latest Quarter"],
                                          us: ["Market Cap", "Price", "P/E", "P/B", "ROE %", "ROCE %", "D/E", "OPM %", "Rev Growth YoY %", "Profit Growth YoY %", "Inst Own %", "Improve Score", "Latest Quarter"] } },
  growth: { name: "Growth", cols: { in: ["Latest Rev (Cr)", "Rev Growth QoQ %", "Rev Growth YoY %", "Latest Profit (Cr)", "Profit Growth QoQ %", "Profit Growth YoY %", "Sales CAGR 3Y %", "Sales CAGR 5Y %", "Sales CAGR 10Y %", "Profit CAGR 3Y %", "Profit CAGR 5Y %", "Profit CAGR 10Y %"],
                                     us: ["Latest Rev", "Rev Growth QoQ %", "Rev Growth YoY %", "Latest Profit", "Profit Growth QoQ %", "Profit Growth YoY %", "Sales CAGR 3Y %", "Sales CAGR 5Y %", "Sales CAGR 10Y %", "Profit CAGR 3Y %", "Profit CAGR 5Y %", "Profit CAGR 10Y %"] } },
  trends: { name: "6-year trends", cols: { in: ["ROCE Trend", "ROCE Improving", "ROE Trend", "ROE Improving", "OPM Trend", "OPM Improving", "Sales Trend", "Sales Improving", "Profit Trend", "Profit Improving", "Improve Score", "ALL IMPROVING"],
                                           us: ["ROCE Trend", "ROCE Improving", "ROE Trend", "ROE Improving", "OPM Trend", "OPM Improving", "Sales Trend", "Sales Improving", "Profit Trend", "Profit Improving", "Improve Score", "ALL IMPROVING"] } },
  industries: { name: "By industry", cols: { in: [], us: [] } },
  owners: { name: "Ownership", cols: { in: ["Promoter %", "Promoter Chg QoQ", "Promoter Chg YoY", "FII Chg QoQ", "FII Chg YoY", "DII Chg QoQ", "DII Chg YoY", "FII Up QoQ", "FII Up YoY"],
                                       us: ["Inst Own %", "Inst Chg QoQ", "Inst Chg YoY", "Inst Improving"] } },
};
const SC_PRESETS = {
  in: [["", "All"], ["ALL IMPROVING", "All improving"], ["ROCE Improving", "ROCE ↑"], ["ROE Improving", "ROE ↑"], ["OPM Improving", "OPM ↑"], ["Sales Improving", "Sales ↑"], ["Profit Improving", "Profit ↑"], ["FII Up QoQ", "FII ↑ QoQ"], ["FII Up YoY", "FII ↑ YoY"]],
  us: [["", "All"], ["ALL IMPROVING", "All improving"], ["ROCE Improving", "ROCE ↑"], ["ROE Improving", "ROE ↑"], ["OPM Improving", "OPM ↑"], ["Sales Improving", "Sales ↑"], ["Profit Improving", "Profit ↑"], ["Inst Improving", "Institutions ↑"]],
};
// green / red cell shading, as in the sheet: [column test, good at or above, bad below]
const SC_HEAT = [[/^(ROE|ROCE) %$/, 15, 0], [/Growth (QoQ|YoY) %$/, 15, 0], [/^OPM %$/, 8, 0], [/CAGR/, 15, 0], [/(FII|DII|Inst|Promoter) Chg QoQ/, 1, 0], [/(FII|DII|Inst|Promoter) Chg YoY/, 5, 0], [/^PEG$/, 1e9, 0]];
const SCS = { in: null, us: null };

function scState(k) {
  return SCS[k] || (SCS[k] = { preset: "", view: "key", cap: "", theme: "", q: "", sort: k === "in" ? "Market Cap (Cr)" : "Market Cap", dir: -1, limit: 150, ind: null,
    indLevel: "Sub-industry", indSort: "roce",
    min: { "Market Cap": "", "ROE %": "", "ROCE %": "", "Improve Score": "" }, max: { "P/E": "", "D/E": "" } });
}
function scMoney(k, v) {
  if (v == null || v === "" || isNaN(v)) return "—";
  if (k === "in") return Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 });
  const a = Math.abs(v), s = v < 0 ? "-" : "";
  return a >= 1e12 ? `${s}$${(a / 1e12).toFixed(2)}T` : a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(1)}M` : `${s}$${a.toFixed(0)}`;
}
const scNA = v => v == null || v === "" || (typeof v === "string" && v.startsWith("n/a"));
const SC_FLAG = c => /Improving$|^ALL IMPROVING$|^FII Up|^Financial Co$/.test(c);
function scCell(k, c, v) {
  if (typeof v === "string" && v.startsWith("n/a")) return `<td class="r na" title="${esc(v.replace(/^n\/a:\s*/, ""))}">n/a</td>`;
  if (v === "YES" || v === true) return `<td class="yes">✓</td>`;
  if (SC_FLAG(c)) return `<td class="muted">no</td>`;
  if (v == null || v === "") return `<td class="muted">—</td>`;
  if (typeof v !== "number") return `<td>${esc(v)}</td>`;
  if (SC_MONEY[k](c)) return `<td class="r num">${scMoney(k, v)}</td>`;
  const h = SC_HEAT.find(([re]) => re.test(c));
  const cls = h ? (v >= h[1] ? "hot-g" : v < h[2] ? "hot-r" : "") : "";
  return `<td class="r num ${cls}">${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>`;
}

// columns the site works out from the sheet: market-cap category, theme, PEG; and placeholders for columns the
// screener scripts add from their next run (Debt, promoter change)
function scAugment(k, T, themes) {
  if (T._aug) return T; T._aug = true;
  let I = {}; const idx = () => (I = Object.fromEntries(T.cols.map((c, i) => [c, i]))); idx();
  const put = (c, f) => { if (I[c] == null) { T.cols.push(c); T.rows.forEach(r => r.push(f(r))); idx(); } };
  const later = "n/a: added from the next screener refresh";
  if (k === "in") { put("Debt (Cr)", () => later); put("Promoter Chg QoQ", () => later); put("Promoter Chg YoY", () => later); }
  else put("Debt", () => later);
  const mc = k === "in" ? "Market Cap (Cr)" : "Market Cap";
  const rank = new Map(T.rows.filter(r => typeof r[I[mc]] === "number").sort((a, b) => b[I[mc]] - a[I[mc]]).map((r, i) => [r, i + 1]));
  put("Market Cap Category", r => { const v = r[I[mc]]; if (typeof v !== "number") return "n/a: no market cap";
    if (k === "in") { const n = rank.get(r); return n <= 100 ? "Large" : n <= 250 ? "Mid" : n <= 500 ? "Small" : "Micro"; }
    return v >= 1e10 ? "Large" : v >= 2e9 ? "Mid" : v >= 3e8 ? "Small" : "Micro"; });
  put("Market Cap Rank", r => rank.get(r) || "n/a: no market cap");
  const th = {}; Object.entries((themes || {})[k] || {}).forEach(([name, syms]) => syms.forEach(s => (th[s] = th[s] ? th[s] + ", " + name : name)));
  put("Theme", r => th[r[0]] || "");
  // PEG = P/E / 3-year profit CAGR; when there is no 3-year figure (a loss 3 years ago, as Micron's 2023), the 5-year one
  put("PEG", r => { const pe = r[I["P/E"]], g3 = r[I["Profit CAGR 3Y %"]], g5 = r[I["Profit CAGR 5Y %"]];
    if (typeof pe !== "number" || pe <= 0) return "n/a: no P/E (loss-making or not reported)";
    const g = typeof g3 === "number" ? g3 : g5;
    if (typeof g !== "number") return "n/a: no 3- or 5-year profit growth figure";
    if (typeof g3 !== "number" && g <= 0) return "n/a: profit fell over 5 years (PEG needs growth)";
    if (g <= 0) return "n/a: profit fell over 3 years (PEG needs growth)";
    return Math.round(pe / g * 100) / 100; });
  // AASCANS score: 80 points for the 13 quality tests below (share of those that apply to the company), 20 for the
  // Improve Score. A test that cannot apply (a lender's margin, a recent listing's 3-year figures) is left out.
  // a test whose column no company has yet (US institutions year on year: history still building) is left out
  const tests = scTests(k).filter(([, , col]) => !col || T.rows.some(r => typeof r[I[col]] === "number"));
  const graded = new Map(T.rows.map(r => {
    const v = c => r[I[c]], lender = v("Financial Co") === "YES" || v("Financial Co") === true;
    const res = tests.map(([label, f, , lenderLabel]) => [lender && lenderLabel ? (typeof lenderLabel === "function" ? lenderLabel(v) : lenderLabel) : label, f(v)]);
    const app = res.filter(x => x[1] !== null), met = app.filter(x => x[1]);
    const imp = typeof v("Improve Score") === "number" ? v("Improve Score") : 0;
    const score = app.length ? Math.round((80 * met.length / app.length + 20 * Math.min(imp, SC_IMP_MAX[k]) / SC_IMP_MAX[k]) * 10) / 10 : 0;
    const yrs = scYears(v), young = yrs < 4 && /results only from|SEC figures start/.test(String(v("Sales FY-3")));
    return [r, { score, met: `${met.length} / ${app.length}`, missed: app.filter(x => !x[1]).map(x => x[0]).join("; ") || "none",
      track: young ? `Listed recently: ${yrs} year${yrs === 1 ? "" : "s"} of results, scored on ${app.length} tests` : "" }]; }));
  put("AASCANS Score", r => graded.get(r).score);
  put("Tests Met", r => graded.get(r).met);
  put("Tests Missed", r => graded.get(r).missed);
  put("Track Record", r => graded.get(r).track);
  return T;
}
const SC_IMP_MAX = { in: 7, us: 6 }, SC_MIN_TESTS = 7;
// the tests of the AASCANS score; each returns true / false, or null when it cannot apply to the company.
// Lenders (banks / NBFCs) are judged on ROA instead of ROCE, and on P/B instead of D/E and operating margin.
// A recently listed company is not failed on tests that need years it does not have yet.
function scTests(k) {
  const n = x => (typeof x === "number" ? x : null);
  const fin = v => v("Financial Co") === "YES" || v("Financial Co") === true;
  const isBank = v => /bank/i.test(String(v("Industry") || ""));
  // years of annual results the company has (a recent listing's older years say 'results only from' / 'SEC figures start')
  const young = s => /results only from|SEC figures start/.test(String(s));
  const years = v => { let y = 0; for (let i = 0; i < 6; i++) { const x = v(`Sales FY${i ? -i : 0}`); if (typeof x === "number") y++; else if (young(x)) break; } return y; };
  const recent = v => years(v) < 4 && young(v("Sales FY-3"));
  // rising over 3 years: up in at least 2 of the last 3 years and above 3 years ago. A recent listing: up in most of
  // the years it has and above its first year (2 years: simply up); under 2 years: cannot apply.
  const rising3 = m => v => { const s = [0, 1, 2, 3].map(i => n(v(`${m} FY${i ? -i : 0}`)));
    if (recent(v)) { const a = []; for (const x of s) { if (x === null) break; a.push(x); }
      if (a.length < 2) return null;
      const ups = a.slice(0, -1).filter((x, i) => x > a[i + 1]).length;
      return ups >= Math.ceil((a.length - 1) / 2) && a[0] > a[a.length - 1]; }
    if (s.some(x => x === null)) return false;
    const ups = [0, 1, 2].filter(i => s[i] > s[i + 1]).length;           // FY0 > FY-1, FY-1 > FY-2, FY-2 > FY-3
    return ups >= 2 && s[0] > s[3]; };
  const gt = (c, lim) => v => n(v(c)) !== null && v(c) > lim;
  const needYears = f => v => (recent(v) && n(v(f.col)) === null ? null : f(v));       // 3-year figure a recent listing lacks
  const withCol = (col, f) => Object.assign(f, { col });
  const own = k === "in" ? "FII Chg YoY" : "Inst Chg YoY";
  const roaMin = v => (isBank(v) ? 1.2 : 2.5);
  return [
    ["ROE rising over 3 years", rising3("ROE")],
    ["ROCE rising over 3 years", v => (fin(v) ? (n(v("ROA FY0")) === null && !v("ROA FY0") ? null : rising3("ROA")(v)) : rising3("ROCE")(v)), null, "ROA rising over 3 years"],
    ["ROE above 15%", gt("ROE %", 15)],
    ["ROCE above 15%", v => (fin(v) ? (v("ROA %") == null ? null : n(v("ROA %")) !== null && v("ROA %") > roaMin(v)) : gt("ROCE %", 15)(v)), null, v => `ROA above ${roaMin(v)}%`],
    ["P/E up to 40", v => n(v("P/E")) !== null && v("P/E") > 0 && v("P/E") <= 40],
    [k === "in" ? "FII stake up over 1 year" : "Institutions' stake up over 1 year",
      v => (/a year earlier/.test(String(v(own))) ? null : gt(own, 0)(v)), own],
    ["Sales CAGR TTM above 15%", gt("Sales CAGR TTM %", 15)],
    ["Sales CAGR 3Y above 15%", needYears(withCol("Sales CAGR 3Y %", gt("Sales CAGR 3Y %", 15)))],
    ["Profit CAGR TTM above 15%", gt("Profit CAGR TTM %", 15)],
    ["Profit CAGR 3Y above 15%", needYears(withCol("Profit CAGR 3Y %", gt("Profit CAGR 3Y %", 15)))],
    ["D/E under 0.5", v => (fin(v) ? (n(v("P/B")) !== null && v("P/B") > 0 && v("P/B") <= 2.5) : n(v("D/E")) !== null && v("D/E") < 0.5), null, "P/B up to 2.5"],
    ["PEG under 1", needYears(withCol("PEG", v => n(v("PEG")) !== null && v("PEG") > 0 && v("PEG") < 1))],
    ["OPM above 15%", v => (fin(v) || String(v("OPM %")).startsWith("n/a: bank") ? null : gt("OPM %", 15)(v))],
  ];
}
// years of annual results, for the 'listed recently' note
function scYears(v) { let y = 0; for (let i = 0; i < 6; i++) { const x = v(`Sales FY${i ? -i : 0}`); if (typeof x === "number") y++; else if (/results only from|SEC figures start/.test(String(x))) break; } return y; }
async function scLoad(k) {
  const [T, th] = await Promise.all([getJSON(`data/screener/${k}.json`), getJSON("themes.json").catch(() => ({}))]);
  return scAugment(k, T, th);
}
// medians (ratios) or totals (money) of a list of rows, per column
function scMedian(vals) { const a = vals.filter(x => typeof x === "number").sort((x, y) => x - y); if (!a.length) return null;
  const m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2 * 100) / 100; }
let _xlsx = null;
function loadXLSX() { if (window.XLSX) return Promise.resolve(); return _xlsx || (_xlsx = new Promise((ok, bad) => { const s = document.createElement("script");
  s.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"; s.onload = ok; s.onerror = () => bad(new Error("Excel library failed to load")); document.head.appendChild(s); })); }

async function screenerPage(k) {
  const T = await scLoad(k).catch(() => null);
  if (!T) { view.innerHTML = `<div class="note warn">The ${k === "in" ? "India" : "US"} screener has not been published yet: the next site build reads it from the Google Sheet.</div>`; return; }
  const ix = Object.fromEntries(T.cols.map((c, i) => [c, i]));
  const S = scState(k);
  const mcap = k === "in" ? "Market Cap (Cr)" : "Market Cap";
  const yes = v => v === "YES" || v === true;
  const val0 = (r, c) => (ix[c] == null ? null : r[ix[c]]);
  const themeNames = [...new Set(T.rows.flatMap(r => String(val0(r, "Theme") || "").split(", ").filter(Boolean)))].sort();
  view.innerHTML = `
  <div class="note">${k === "in" ? "India" : "US"} fundamentals screener: <b>${T.rows.length.toLocaleString()}</b> companies, read from the sheet's '${esc(T.tab)}' tab at ${esc(T.read)}.
    ${k === "in" ? "Money in ₹ crore." : "Money in US$."} "Improving" = rose in most of the last six years and ended higher (one dip allowed). <b>n/a</b> = the figure cannot exist for that company (hover for why: loss-making, too few years of results, bank, negative net worth…). <b>PEG</b> = P/E ÷ 3-year profit CAGR (5-year when there is no 3-year figure, e.g. a loss 3 years ago). <b>Market cap category</b>: ${SC_CAP_RULE[k]}. Click a company for its full page.</div>
  <div class="fbar" id="sc-presets">${SC_PRESETS[k].map(([c, t]) => `<button class="btn small" data-preset="${esc(c)}">${t} <span class="muted" data-n="${esc(c)}"></span></button>`).join("")}</div>
  <div class="fbar">
    <input id="sc-q" placeholder="Search name, symbol or industry…" value="${esc(S.q)}" autocomplete="off" style="width:240px">
    <select id="sc-cap"><option value="">Market cap: all</option>${SC_CAPS.map(c => `<option value="${c}" ${S.cap === c ? "selected" : ""}>${c} cap (${T.rows.filter(r => val0(r, "Market Cap Category") === c).length})</option>`).join("")}</select>
    ${["Sector", "Industry", "Sub-industry"].filter(c => ix[c] != null).map(c => `<select data-indsel="${c}" style="max-width:200px"><option value="">${c}: all</option></select>`).join("")}
    ${themeNames.length ? `<select id="sc-theme"><option value="">Theme: all</option>${themeNames.map(n => `<option ${S.theme === n ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>` : ""}
    <span class="small muted">Market cap ≥</span><input class="n" data-min="Market Cap" value="${esc(S.min["Market Cap"])}" placeholder="${k === "in" ? "₹ cr" : "US$ bn"}">
    <span class="small muted">ROE ≥</span><input class="n" data-min="ROE %" value="${esc(S.min["ROE %"])}" placeholder="%">
    <span class="small muted">ROCE ≥</span><input class="n" data-min="ROCE %" value="${esc(S.min["ROCE %"])}" placeholder="%">
    <span class="small muted">P/E ≤</span><input class="n" data-max="P/E" value="${esc(S.max["P/E"])}">
    <span class="small muted">D/E ≤</span><input class="n" data-max="D/E" value="${esc(S.max["D/E"])}">
    <span class="small muted">Score ≥</span><input class="n" data-min="Improve Score" value="${esc(S.min["Improve Score"])}" placeholder="0-7">
    <span style="margin-left:auto" class="seg" id="sc-views">${Object.entries(SC_VIEWS).map(([v, o]) => `<button data-view="${v}">${o.name}</button>`).join("")}</span>
    <button class="btn small" id="sc-csv">CSV</button><button class="btn small" id="sc-xlsx">Excel</button>
  </div>
  <div class="box"><div class="small muted" id="sc-count" style="margin-bottom:6px"></div><div class="tablewrap" style="max-height:70vh"><table><thead id="sc-head"></thead><tbody id="sc-body"></tbody></table></div>
    <div id="sc-more" style="margin-top:8px"></div></div>`;
  const val = (r, c) => { const i = ix[c]; return i == null ? null : r[i]; };
  const filtered = () => {
    const q = S.q.trim().toUpperCase();
    const mins = Object.entries(S.min).filter(([, v]) => v !== "" && !isNaN(v)).map(([c, v]) => [c === "Market Cap" ? mcap : c, Number(v) * (c === "Market Cap" && k === "us" ? 1e9 : 1)]);
    const maxs = Object.entries(S.max).filter(([, v]) => v !== "" && !isNaN(v)).map(([c, v]) => [c, Number(v)]);
    const list = T.rows.filter(r => {
      if (S.preset && !yes(val(r, S.preset))) return false;
      if (S.ind && val(r, S.ind.level) !== S.ind.value) return false;
      if (S.cap && val(r, "Market Cap Category") !== S.cap) return false;
      if (S.theme && !String(val(r, "Theme") || "").split(", ").includes(S.theme)) return false;
      if (q && !(String(val(r, "Symbol")) + " " + (val(r, "Name") || "") + " " + (val(r, "Sub-industry") || "") + " " + (val(r, "Industry") || "") + " " + (val(r, "Sector") || "") + " " + (val(r, "Theme") || "")).toUpperCase().includes(q)) return false;
      for (const [c, m] of mins) { const v = val(r, c); if (typeof v !== "number" || v < m) return false; }
      for (const [c, m] of maxs) { const v = val(r, c); if (typeof v !== "number" || v > m) return false; }
      return true;
    });
    const i = ix[S.sort];
    if (i != null) list.sort((a, b) => { const x = a[i], y = b[i]; const nx = scNA(x), ny = scNA(y);
      if (nx || ny) return nx - ny; return (x < y ? -1 : x > y ? 1 : 0) * S.dir; });      // n/a cells always last
    S.full = list.length;
    return isGuest() ? list.slice(0, PREVIEW.rows) : list;                                   // guests: a preview
  };
  const scFilterText = () => { const f = [S.cap && S.cap + " cap", S.theme, S.ind && S.ind.value, S.preset && SC_PRESETS[k].find(p => p[0] === S.preset)[1], S.q && `"${S.q}"`].filter(Boolean);
    return f.length ? ` in <b>${esc(f.join(" · "))}</b>` : ""; };
  const draw = () => {
    document.querySelectorAll("#sc-presets [data-preset]").forEach(b => b.classList.toggle("on", b.dataset.preset === S.preset));
    document.querySelectorAll("#sc-views [data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === S.view));
    // industry dropdowns: options from the rows left by the other filters, each level narrowed by the one above
    const levels = ["Sector", "Industry", "Sub-industry"].filter(c => ix[c] != null);
    levels.forEach((c, li) => {
      const sel = document.querySelector(`[data-indsel="${c}"]`); if (!sel) return;
      const above = S.ind && levels.indexOf(S.ind.level) < li ? S.ind : null;
      const vals = [...new Set(T.rows.filter(r => !above || val(r, above.level) === above.value).map(r => val(r, c)).filter(x => x && !String(x).startsWith("n/a")))].sort();
      sel.innerHTML = `<option value="">${c}: all</option>` + vals.map(x => `<option ${S.ind && S.ind.level === c && S.ind.value === x ? "selected" : ""}>${esc(x)}</option>`).join("");
    });
    if (S.view === "industries") {
      if (isGuest()) { $("#sc-count").innerHTML = ""; $("#sc-head").innerHTML = ""; $("#sc-body").innerHTML = `<tr><td>${lockCard("The industry view is for members. Sign in to get full access (free).", true)}</td></tr>`; return; }
      return drawIndustries();
    }
    const cols = ["Symbol", ...SC_VIEWS[S.view].cols[k].filter(c => ix[c] != null)];
    const list = filtered();
    const money = c => SC_MONEY[k](c), tot = c => list.reduce((s, r) => s + (typeof val(r, c) === "number" ? val(r, c) : 0), 0);
    const debtC = k === "in" ? "Debt (Cr)" : "Debt";
    $("#sc-count").innerHTML = (isGuest() ? `Free preview: the first <b>${list.length}</b> of ${S.full.toLocaleString()} matching companies. <a href="#/login"><b>Sign in to get full access</b></a> · ` : "") +
      `<b>${list.length.toLocaleString()}</b> of ${T.rows.length.toLocaleString()} companies${scFilterText()} · total market cap ${scMoney(k, tot(mcap))}${list.some(r => typeof val(r, debtC) === "number") ? ` · total debt ${scMoney(k, tot(debtC))}` : ""} · sorted by ${esc(S.sort)} ${S.dir < 0 ? "high to low" : "low to high"}`;
    const sumRow = list.length > 1 ? `<tr class="sumrow"><td class="symc"><b>Median of these ${list.length.toLocaleString()}</b><div class="tiny muted">money columns: total</div></td>${cols.slice(1).map(c => {
      if (money(c)) return list.some(r => typeof val(r, c) === "number") ? `<td class="r num">${scMoney(k, tot(c))}</td>` : `<td></td>`;
      const m = scMedian(list.map(r => val(r, c))); return m == null ? `<td></td>` : scCell(k, c, m); }).join("")}</tr>` : "";
    $("#sc-head").innerHTML = `<tr>${cols.map(c => `<th class="${c === "Symbol" ? "" : "r"}" data-sort="${esc(c)}" style="cursor:pointer">${esc(c)}${S.sort === c ? (S.dir < 0 ? " ▼" : " ▲") : ""}</th>`).join("")}</tr>`;
    const sub = r => { const s = val(r, "Sub-industry"), n = val(r, "Name"); return [n && !String(n).startsWith("n/a") ? n : "", s && !String(s).startsWith("n/a") ? s : ""].filter(Boolean).join(" · "); };
    $("#sc-body").innerHTML = sumRow + list.slice(0, S.limit).map((r, n) => `<tr class="click" data-row="${T.rows.indexOf(r)}">${cols.map(c => c === "Symbol"
      ? `<td class="symc"><b>${esc(val(r, c))}</b><div class="tiny muted">${esc(sub(r))}</div></td>` : scCell(k, c, val(r, c))).join("")}</tr>`).join("");
    $("#sc-more").innerHTML = list.length > S.limit ? `<button class="btn small" id="sc-morebtn">Show ${Math.min(500, list.length - S.limit)} more</button>` : "";
    const mb = $("#sc-morebtn"); if (mb) mb.onclick = () => { S.limit += 500; draw(); };
    document.querySelectorAll("#sc-head [data-sort]").forEach(h => h.onclick = () => { S.dir = S.sort === h.dataset.sort ? -S.dir : (h.dataset.sort === "Symbol" ? 1 : -1); S.sort = h.dataset.sort; draw(); });
    document.querySelectorAll("#sc-body [data-row]").forEach(tr => tr.onclick = () => location.hash = `#/co/${k.toUpperCase()}/${encodeURIComponent(T.rows[+tr.dataset.row][0])}`);
    window._scList = () => ({ cols, list });
  };
  // which industry (or cap band, or theme) is best: one row per group with the key measures' medians and its best company
  const GROUPS = ["Sector", "Industry", "Sub-industry", "Market Cap Category", "Theme"].filter(c => ix[c] != null && (c !== "Theme" || themeNames.length));
  const GM = () => [["n", "Companies"], ["mcap", "Total market cap", mcap, "sum"], ["pe", "P/E", "P/E"], ["peg", "PEG", "PEG"], ["roe", "ROE %", "ROE %"], ["roce", "ROCE %", "ROCE %"],
    ["de", "D/E", "D/E"], ["s3", "Sales CAGR 3Y %", "Sales CAGR 3Y %"], ["s5", "Sales CAGR 5Y %", "Sales CAGR 5Y %"], ["s10", "Sales CAGR 10Y %", "Sales CAGR 10Y %"],
    ["p3", "Profit CAGR 3Y %", "Profit CAGR 3Y %"], ["p5", "Profit CAGR 5Y %", "Profit CAGR 5Y %"], ["p10", "Profit CAGR 10Y %", "Profit CAGR 10Y %"],
    ...(k === "in" ? [["pr", "Promoter Chg QoQ", "Promoter Chg QoQ"], ["fii", "FII Chg QoQ", "FII Chg QoQ"]] : [["inst", "Inst Chg QoQ", "Inst Chg QoQ"]]),
    ["score", "Improve Score", "Improve Score"]];
  const groupRows = (rows, L) => {
    const groups = {};
    rows.forEach(r => { const gs = L === "Theme" ? String(val(r, L) || "").split(", ").filter(Boolean) : [val(r, L)];
      gs.forEach(g => { if (!g || String(g).startsWith("n/a")) return; (groups[g] = groups[g] || []).push(r); }); });
    const num = (r, c) => (typeof val(r, c) === "number" ? val(r, c) : -1e9);
    return Object.entries(groups).map(([g, rs]) => {
      // top 3 by AASCANS score; ties: more tests met, then higher Improve Score, then higher ROCE
      const met = r => parseInt(val(r, "Tests Met")) || 0;
      const enough = r => (parseInt(String(val(r, "Tests Met")).split("/")[1]) || 0) >= SC_MIN_TESTS;   // a top-3 place needs 7+ tests
      const top = rs.filter(enough).sort((a, b) => num(b, "AASCANS Score") - num(a, "AASCANS Score") || met(b) - met(a)
        || num(b, "Improve Score") - num(a, "Improve Score") || num(b, "ROCE %") - num(a, "ROCE %"))
        .filter((r, i, a) => !a.slice(0, i).some(x => val(x, "Name") && val(x, "Name") === val(r, "Name"))).slice(0, 3);   // one share class per company
      const o = { g, rs, n: rs.length, top, best: top[0] };
      GM().slice(1).forEach(([key, , c, how]) => (o[key] = how === "sum" ? rs.reduce((s, r) => s + (typeof val(r, c) === "number" ? val(r, c) : 0), 0) : scMedian(rs.map(r => val(r, c)))));
      return o; });
  };
  const drawIndustries = () => {
    const L = GROUPS.includes(S.indLevel) ? S.indLevel : (GROUPS.includes("Sub-industry") ? "Sub-industry" : GROUPS[0]), rows = filtered();
    const order = L === "Market Cap Category" ? g => SC_CAPS.indexOf(g.g) : null;
    const G = groupRows(rows, L).sort((a, b) => order ? order(a) - order(b) : ((b[S.indSort] ?? -1e9) - (a[S.indSort] ?? -1e9)) || b.n - a.n);
    $("#sc-count").innerHTML = `${G.length} groups from <b>${rows.length.toLocaleString()}</b> companies${scFilterText()} · medians (market cap: total) · group by
      <select id="sc-lvl">${GROUPS.map(x => `<option ${x === L ? "selected" : ""}>${x}</option>`).join("")}</select> · click a column to rank, a row to list its companies`;
    $("#sc-head").innerHTML = `<tr><th>${esc(L)}</th>${GM().map(([key, t]) => `<th class="r" data-isort="${key}" style="cursor:pointer">${t}${S.indSort === key ? " ▼" : ""}</th>`).join("")}<th>Top 3 by AASCANS score (1 = most preferred)</th></tr>`;
    $("#sc-body").innerHTML = G.map(x => `<tr class="click" data-g="${esc(x.g)}"><td><b>${esc(x.g)}</b></td>${GM().map(([key, , c]) =>
      key === "n" ? `<td class="r num">${x.n}</td>` : key === "mcap" ? `<td class="r num">${scMoney(k, x.mcap)}</td>` : x[key] == null ? `<td class="r muted">—</td>` : scCell(k, c, x[key])).join("")}
      <td class="top3">${x.top.map((r, i) => `<a data-best="${esc(r[0])}" title="${esc(`#${i + 1} ${r[0]}: score ${val(r, "AASCANS Score")} / 100, tests met ${val(r, "Tests Met")}, Improve Score ${val(r, "Improve Score")}. Missed: ${val(r, "Tests Missed")}${val(r, "Track Record") ? ". " + val(r, "Track Record") : ""}`)}">${i + 1}. ${esc(r[0])}${val(r, "Track Record") ? "*" : ""} <span class="muted">${esc(val(r, "AASCANS Score"))}</span></a>`).join(" ")}</td></tr>`).join("");
    $("#sc-more").innerHTML = "";
    $("#sc-lvl").onchange = e => { S.indLevel = e.target.value; draw(); };
    document.querySelectorAll("[data-isort]").forEach(h => h.onclick = () => { S.indSort = h.dataset.isort; draw(); });
    document.querySelectorAll("#sc-body [data-g]").forEach(tr => tr.onclick = e => {
      if (e.target.dataset.best) { location.hash = `#/co/${k.toUpperCase()}/${encodeURIComponent(e.target.dataset.best)}`; return; }
      const g = tr.dataset.g;
      if (L === "Market Cap Category") S.cap = g; else if (L === "Theme") S.theme = g; else S.ind = { level: L, value: g };
      S.view = "key"; S.limit = 150; scSyncSelects(); draw(); });
    window._scGroups = () => ({ L, G });
  };
  const scSyncSelects = () => { const c = $("#sc-cap"); if (c) c.value = S.cap; const th = $("#sc-theme"); if (th) th.value = S.theme; };
  document.querySelectorAll("[data-indsel]").forEach(sel => sel.onchange = () => {
    const c = sel.dataset.indsel; S.ind = sel.value ? { level: c, value: sel.value } : null; S.limit = 150; draw(); });
  const counts = () => SC_PRESETS[k].forEach(([c]) => { const el = document.querySelector(`[data-n="${CSS.escape(c)}"]`);
    if (el) el.textContent = c ? `(${T.rows.filter(r => yes(val(r, c))).length})` : `(${T.rows.length})`; });
  document.querySelectorAll("#sc-presets [data-preset]").forEach(b => b.onclick = () => { S.preset = b.dataset.preset; S.limit = 150; draw(); });
  document.querySelectorAll("#sc-views [data-view]").forEach(b => b.onclick = () => { S.view = b.dataset.view; draw(); });
  $("#sc-q").oninput = debounce(e => { S.q = e.target.value; S.limit = 150; draw(); }, 120);
  document.querySelectorAll("[data-min],[data-max]").forEach(inp => inp.oninput = debounce(e => {
    const t = e.target; if (t.dataset.min) S.min[t.dataset.min] = t.value.trim(); else S.max[t.dataset.max] = t.value.trim(); S.limit = 150; draw(); }, 200));
  $("#sc-cap").onchange = e => { S.cap = e.target.value; S.limit = 150; draw(); };
  if ($("#sc-theme")) $("#sc-theme").onchange = e => { S.theme = e.target.value; S.limit = 150; draw(); };
  // downloads: the companies in view (key measures and tags first, then every other column); Excel adds the list's
  // medians and the same list grouped by industry / cap / theme
  const exportCols = () => { const front = ["Symbol", "Name", "Macro Sector", "Sector", "Industry", "Sub-industry", "Theme", "Market Cap Rank", ...SC_KEY[k]].filter(c => ix[c] != null);
    return [...new Set(front.concat(T.cols))]; };
  // AASCANS_SMALLCAP_STUDY.xlsx, AASCANS_US_MIDCAP_STUDY.csv, AASCANS_PRECISION_ENGINEERING_STUDY.xlsx ...
  const fname = ext => { const f = [S.cap && S.cap + "cap", S.theme, S.ind && S.ind.value, S.preset && SC_PRESETS[k].find(p => p[0] === S.preset)[1], S.q]
      .filter(Boolean).join("_").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return `AASCANS_${k === "us" ? "US_" : ""}${f ? f + "_" : ""}STUDY.${ext}`; };
  const listRows = () => { const cols = exportCols(); return [cols, ...filtered().map(r => cols.map(c => val(r, c) ?? ""))]; };
  const groupTable = L => { const G = groupRows(filtered(), L); const gm = GM();
    // best company = highest Improve Score (0-7), ties broken by the higher ROCE %
    const rk = [1, 2, 3].flatMap(i => [`#${i} company`, `#${i} AASCANS score`, `#${i} tests met`, `#${i} tests missed`, `#${i} track record`]);
    return [[L, ...gm.map(x => x[1]), ...rk],
      ...G.map(x => [x.g, ...gm.map(([key]) => x[key] ?? ""), ...[0, 1, 2].flatMap(i => { const r = x.top[i];
        return r ? [r[0], val(r, "AASCANS Score"), val(r, "Tests Met"), val(r, "Tests Missed"), val(r, "Track Record") || "full"] : ["", "", "", "", ""]; })])]; };
  const needSignIn = () => { if (isMember()) return false;
    $("#modal").classList.add("on"); $("#sheet").innerHTML = `<button class="btn close" onclick="closeModal()">✕ close</button>` +
      lockCard("Downloading the screener as CSV or Excel is for members."); return true; };
  $("#sc-csv").onclick = () => {
    if (needSignIn()) return; track("download", "screener-" + k, "csv");
    const rows = S.view === "industries" ? groupTable(GROUPS.includes(S.indLevel) ? S.indLevel : "Sub-industry") : listRows();
    const q = v => v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    const blob = new Blob(["\ufeff" + rows.map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = fname("csv"); a.click();
  };
  $("#sc-xlsx").onclick = async () => {
    if (needSignIn()) return; track("download", "screener-" + k, "excel");
    const btn = $("#sc-xlsx"); btn.textContent = "Preparing…";
    try {
      await loadXLSX();
      const wb = XLSX.utils.book_new(), list = filtered(), cols = SC_KEY[k].filter(c => ix[c] != null);
      const company = XLSX.utils.aoa_to_sheet(listRows()); company["!freeze"] = { xSplit: 2, ySplit: 1 };
      const summary = [["Measure", "Median", "Total (money)", "Companies with a value"], ...cols.filter(c => c !== "Market Cap Category").map(c => {
        const nums = list.map(r => val(r, c)).filter(x => typeof x === "number");
        return [c, SC_MONEY[k](c) ? "" : scMedian(nums) ?? "", SC_MONEY[k](c) ? nums.reduce((s, x) => s + x, 0) : "", nums.length]; }),
        [], ["Companies", list.length], ["Filter", scFilterText().replace(/<[^>]+>/g, "").replace(/^ in /, "") || "all"], ["Market cap category", SC_CAP_RULE[k]],
        ["PEG", "P/E ÷ 3-year profit CAGR (5-year when there is no 3-year figure)"], ["Money", k === "in" ? "₹ crore" : "US$"], ["Data", `sheet '${T.tab}' read ${T.read}`]];
      XLSX.utils.book_append_sheet(wb, company, "Companies");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), "Summary");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["How the AASCANS score ranks companies"],
        ["Score out of 100 = 80 x (tests met / tests that apply) + 20 x (Improve Score / " + SC_IMP_MAX[k] + ")."],
        ["Top 3 in each group: highest score first; ties go to more tests met, then a higher Improve Score, then a higher ROCE. A company with two share classes (e.g. GOOGL / GOOG) takes one place."],
        ["Banks / NBFCs: ROA replaces ROCE (rising over 3 years; above 1.2% for banks, 2.5% for NBFCs), P/B up to 2.5 replaces D/E, and operating margin is left out."],
        ["Listed recently (under 4 years of results): tests needing years it does not have are left out; 'rising' uses the years it has. Marked * and 'Listed recently' in the sheets."],
        ["A company needs at least " + SC_MIN_TESTS + " tests that apply to take a top-3 place. Otherwise a missing figure counts as not met."],
        [], ["#", "Test", "For banks / NBFCs"], ...scTests(k).map(([label, , , ll], i) => [i + 1, label,
          ll ? (typeof ll === "function" ? "ROA above 1.2% (banks) / 2.5% (NBFCs)" : ll) : (/OPM/.test(label) ? "left out" : "same")]),
        ...(k === "us" ? [[], ["US: the institutions year-on-year test is left out until a year of ownership history exists."]] : []),
        [], ["'Rising over 3 years' = higher in at least 2 of the last 3 years, and the latest year above 3 years ago."]]), "How the score works");
      GROUPS.forEach(L => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(groupTable(L)), ("By " + L.replace("Market Cap Category", "market cap")).slice(0, 31)));
      XLSX.writeFile(wb, fname("xlsx"));
    } catch (e) { alert(e.message); }
    btn.textContent = "Excel";
  };
  counts(); draw();
}

function scDrawer(k, T, ix, r) {
  const v = c => (ix[c] == null ? null : r[ix[c]]);
  const fy = m => [0, 1, 2, 3, 4, 5].map(i => v(`${m} FY${i ? "-" + i : "0"}`));
  const metrics = ["ROCE", "ROE", "OPM", "Sales", "Profit"];
  const fmt = (m, x) => typeof x === "string" && x.startsWith("n/a") ? `<span class="na" title="${esc(x.replace(/^n\/a:\s*/, ""))}">n/a</span>`
    : x == null || x === "" ? "—" : (m === "Sales" || m === "Profit") ? scMoney(k, x) : Number(x).toFixed(1) + "%";
  const other = T.cols.filter(c => !/ FY(0|-\d)$/.test(c) && c !== "Symbol");
  const d = $("#drawer");
  d.innerHTML = `<button class="btn small close" onclick="closeDrawer()">✕</button><h2 style="margin:0 0 4px">${esc(v("Symbol"))}</h2>
    <div class="small muted" style="margin-bottom:12px">${k === "in" ? "₹ crore" : "US$"} · newest year first</div>
    <div class="tablewrap"><table><thead><tr><th></th>${["FY0", "FY-1", "FY-2", "FY-3", "FY-4", "FY-5"].map(h => `<th class="r">${h}</th>`).join("")}<th>Trend</th></tr></thead><tbody>
      ${metrics.map(m => `<tr><td><b>${m}</b></td>${fy(m).map(x => `<td class="r num">${fmt(m, x)}</td>`).join("")}<td>${esc(v(m + " Trend") || "")} ${v(m + " Improving") === "YES" ? '<span class="yes">✓ improving</span>' : ""}</td></tr>`).join("")}
    </tbody></table></div>
    <div class="section-title">Every field</div>
    <table><tbody>${other.map(c => { const x = v(c); return `<tr><td class="muted">${esc(c)}</td>${typeof x === "string" && x.startsWith("n/a")
      ? `<td class="na wrap">${esc(x)}</td>` : scCell(k, c, x)}</tr>`; }).join("")}</tbody></table>`;
  d.classList.add("on");
}
