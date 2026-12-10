/* India and US fundamental screeners, read from the screener tabs of the Google Sheet.
   The sheet's metric tabs (ROCE Improving, ROE Improving, ... ALL IMPROVING) are presets here; column views keep the
   table readable (the sheet has 70 columns); a click opens one company's six-year history. */
"use strict";

const SC_MONEY = { in: c => /\(Cr\)$/.test(c) || /^(Sales|Profit) FY/.test(c), us: c => /^(Market Cap|Latest Rev|Latest Profit|Sales FY|Profit FY)/.test(c) };
const SC_VIEWS = {
  overview: { name: "Overview", cols: { in: ["Market Cap (Cr)", "P/E", "P/B", "ROE %", "ROCE %", "D/E", "OPM %", "Rev Growth YoY %", "Profit Growth YoY %", "Promoter %", "Improve Score", "Latest Quarter"],
                                          us: ["Market Cap", "Price", "P/E", "P/B", "ROE %", "ROCE %", "D/E", "OPM %", "Rev Growth YoY %", "Profit Growth YoY %", "Inst Own %", "Improve Score", "Latest Quarter"] } },
  growth: { name: "Growth", cols: { in: ["Latest Rev (Cr)", "Rev Growth QoQ %", "Rev Growth YoY %", "Latest Profit (Cr)", "Profit Growth QoQ %", "Profit Growth YoY %", "Sales CAGR 3Y %", "Sales CAGR 5Y %", "Sales CAGR 10Y %", "Profit CAGR 3Y %", "Profit CAGR 5Y %", "Profit CAGR 10Y %"],
                                     us: ["Latest Rev", "Rev Growth QoQ %", "Rev Growth YoY %", "Latest Profit", "Profit Growth QoQ %", "Profit Growth YoY %", "Sales CAGR 3Y %", "Sales CAGR 5Y %", "Sales CAGR 10Y %", "Profit CAGR 3Y %", "Profit CAGR 5Y %", "Profit CAGR 10Y %"] } },
  trends: { name: "6-year trends", cols: { in: ["ROCE Trend", "ROCE Improving", "ROE Trend", "ROE Improving", "OPM Trend", "OPM Improving", "Sales Trend", "Sales Improving", "Profit Trend", "Profit Improving", "Improve Score", "ALL IMPROVING"],
                                           us: ["ROCE Trend", "ROCE Improving", "ROE Trend", "ROE Improving", "OPM Trend", "OPM Improving", "Sales Trend", "Sales Improving", "Profit Trend", "Profit Improving", "Improve Score", "ALL IMPROVING"] } },
  industries: { name: "By industry", cols: { in: [], us: [] } },
  owners: { name: "Ownership", cols: { in: ["Promoter %", "FII Chg QoQ", "FII Chg YoY", "DII Chg QoQ", "DII Chg YoY", "FII Up QoQ", "FII Up YoY"],
                                       us: ["Inst Own %", "Inst Chg QoQ", "Inst Chg YoY", "Inst Improving"] } },
};
const SC_PRESETS = {
  in: [["", "All"], ["ALL IMPROVING", "All improving"], ["ROCE Improving", "ROCE ↑"], ["ROE Improving", "ROE ↑"], ["OPM Improving", "OPM ↑"], ["Sales Improving", "Sales ↑"], ["Profit Improving", "Profit ↑"], ["FII Up QoQ", "FII ↑ QoQ"], ["FII Up YoY", "FII ↑ YoY"]],
  us: [["", "All"], ["ALL IMPROVING", "All improving"], ["ROCE Improving", "ROCE ↑"], ["ROE Improving", "ROE ↑"], ["OPM Improving", "OPM ↑"], ["Sales Improving", "Sales ↑"], ["Profit Improving", "Profit ↑"], ["Inst Improving", "Institutions ↑"]],
};
// green / red cell shading, as in the sheet: [column test, good at or above, bad below]
const SC_HEAT = [[/^(ROE|ROCE) %$/, 15, 0], [/Growth (QoQ|YoY) %$/, 15, 0], [/^OPM %$/, 8, 0], [/CAGR/, 15, 0], [/(FII|DII|Inst) Chg QoQ/, 1, 0], [/(FII|DII|Inst) Chg YoY/, 5, 0]];
const SCS = { in: null, us: null };

function scState(k) {
  return SCS[k] || (SCS[k] = { preset: "", view: "overview", q: "", sort: k === "in" ? "Market Cap (Cr)" : "Market Cap", dir: -1, limit: 150, ind: null,
    indLevel: "Sub-industry", indSort: "score",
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

async function screenerPage(k) {
  const T = await getJSON(`data/screener/${k}.json`).catch(() => null);
  if (!T) { view.innerHTML = `<div class="note warn">The ${k === "in" ? "India" : "US"} screener has not been published yet: the next site build reads it from the Google Sheet.</div>`; return; }
  const ix = Object.fromEntries(T.cols.map((c, i) => [c, i]));
  const S = scState(k);
  const mcap = k === "in" ? "Market Cap (Cr)" : "Market Cap";
  const yes = v => v === "YES" || v === true;
  view.innerHTML = `
  <div class="note">${k === "in" ? "India" : "US"} fundamentals screener: <b>${T.rows.length.toLocaleString()}</b> companies, read from the sheet's '${esc(T.tab)}' tab at ${esc(T.read)}.
    ${k === "in" ? "Money in ₹ crore." : "Money in US$."} "Improving" = rose in most of the last six years and ended higher (one dip allowed). <b>n/a</b> = the figure cannot exist for that company (hover for why: loss-making, too few years of results, bank, negative net worth…). Click a company for its history.</div>
  <div class="fbar" id="sc-presets">${SC_PRESETS[k].map(([c, t]) => `<button class="btn small" data-preset="${esc(c)}">${t} <span class="muted" data-n="${esc(c)}"></span></button>`).join("")}</div>
  <div class="fbar">
    <input id="sc-q" placeholder="Search name, symbol or industry…" value="${esc(S.q)}" autocomplete="off" style="width:240px">
    ${["Sector", "Industry", "Sub-industry"].filter(c => ix[c] != null).map(c => `<select data-indsel="${c}" style="max-width:200px"><option value="">${c}: all</option></select>`).join("")}
    <span class="small muted">Market cap ≥</span><input class="n" data-min="Market Cap" value="${esc(S.min["Market Cap"])}" placeholder="${k === "in" ? "₹ cr" : "US$ bn"}">
    <span class="small muted">ROE ≥</span><input class="n" data-min="ROE %" value="${esc(S.min["ROE %"])}" placeholder="%">
    <span class="small muted">ROCE ≥</span><input class="n" data-min="ROCE %" value="${esc(S.min["ROCE %"])}" placeholder="%">
    <span class="small muted">P/E ≤</span><input class="n" data-max="P/E" value="${esc(S.max["P/E"])}">
    <span class="small muted">D/E ≤</span><input class="n" data-max="D/E" value="${esc(S.max["D/E"])}">
    <span class="small muted">Score ≥</span><input class="n" data-min="Improve Score" value="${esc(S.min["Improve Score"])}" placeholder="0-7">
    <span style="margin-left:auto" class="seg" id="sc-views">${Object.entries(SC_VIEWS).map(([v, o]) => `<button data-view="${v}">${o.name}</button>`).join("")}</span>
    <button class="btn small" id="sc-csv">Download CSV</button>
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
      if (q && !(String(val(r, "Symbol")) + " " + (val(r, "Name") || "") + " " + (val(r, "Sub-industry") || "") + " " + (val(r, "Industry") || "") + " " + (val(r, "Sector") || "")).toUpperCase().includes(q)) return false;
      for (const [c, m] of mins) { const v = val(r, c); if (typeof v !== "number" || v < m) return false; }
      for (const [c, m] of maxs) { const v = val(r, c); if (typeof v !== "number" || v > m) return false; }
      return true;
    });
    const i = ix[S.sort];
    if (i != null) list.sort((a, b) => { const x = a[i], y = b[i]; const nx = scNA(x), ny = scNA(y);
      if (nx || ny) return nx - ny; return (x < y ? -1 : x > y ? 1 : 0) * S.dir; });      // n/a cells always last
    return list;
  };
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
    if (S.view === "industries") return drawIndustries();
    const cols = ["Symbol", ...SC_VIEWS[S.view].cols[k].filter(c => ix[c] != null)];
    const list = filtered();
    $("#sc-count").textContent = `${list.length.toLocaleString()} of ${T.rows.length.toLocaleString()} companies · sorted by ${S.sort} ${S.dir < 0 ? "high to low" : "low to high"}`;
    $("#sc-head").innerHTML = `<tr>${cols.map(c => `<th class="${c === "Symbol" ? "" : "r"}" data-sort="${esc(c)}" style="cursor:pointer">${esc(c)}${S.sort === c ? (S.dir < 0 ? " ▼" : " ▲") : ""}</th>`).join("")}</tr>`;
    const sub = r => { const s = val(r, "Sub-industry"), n = val(r, "Name"); return [n && !String(n).startsWith("n/a") ? n : "", s && !String(s).startsWith("n/a") ? s : ""].filter(Boolean).join(" · "); };
    $("#sc-body").innerHTML = list.slice(0, S.limit).map((r, n) => `<tr class="click" data-row="${T.rows.indexOf(r)}">${cols.map(c => c === "Symbol"
      ? `<td class="symc"><b>${esc(val(r, c))}</b><div class="tiny muted">${esc(sub(r))}</div></td>` : scCell(k, c, val(r, c))).join("")}</tr>`).join("");
    $("#sc-more").innerHTML = list.length > S.limit ? `<button class="btn small" id="sc-morebtn">Show ${Math.min(500, list.length - S.limit)} more</button>` : "";
    const mb = $("#sc-morebtn"); if (mb) mb.onclick = () => { S.limit += 500; draw(); };
    document.querySelectorAll("#sc-head [data-sort]").forEach(h => h.onclick = () => { S.dir = S.sort === h.dataset.sort ? -S.dir : (h.dataset.sort === "Symbol" ? 1 : -1); S.sort = h.dataset.sort; draw(); });
    document.querySelectorAll("#sc-body [data-row]").forEach(tr => tr.onclick = () => location.hash = `#/co/${k.toUpperCase()}/${encodeURIComponent(T.rows[+tr.dataset.row][0])}`);
    window._scList = () => ({ cols, list });
  };
  // which industry is best: one row per industry with medians and its best company
  const drawIndustries = () => {
    const L = S.indLevel, rows = filtered(), groups = {};
    rows.forEach(r => { const g = val(r, L); if (!g || String(g).startsWith("n/a")) return; (groups[g] = groups[g] || []).push(r); });
    const med = (rs, c) => { const a = rs.map(r => val(r, c)).filter(x => typeof x === "number").sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
    const metric = { score: "Improve Score", roce: "ROCE %", roe: "ROE %", sales: "Sales CAGR 3Y %", profit: "Profit CAGR 3Y %", opm: "OPM %" };
    const G = Object.entries(groups).map(([g, rs]) => {
      const best = rs.slice().sort((a, b) => (val(b, "Improve Score") || 0) - (val(a, "Improve Score") || 0) || ((typeof val(b, "ROCE %") === "number" ? val(b, "ROCE %") : -1e9) - (typeof val(a, "ROCE %") === "number" ? val(a, "ROCE %") : -1e9)))[0];
      return { g, n: rs.length, score: med(rs, "Improve Score"), roce: med(rs, "ROCE %"), roe: med(rs, "ROE %"), opm: med(rs, "OPM %"), sales: med(rs, "Sales CAGR 3Y %"), profit: med(rs, "Profit CAGR 3Y %"),
        imp: rs.filter(r => (val(r, "Improve Score") || 0) >= 4).length, all: rs.filter(r => yes(val(r, "ALL IMPROVING"))).length, best };
    }).filter(x => x.n >= 1).sort((a, b) => ((b[S.indSort] ?? -1e9) - (a[S.indSort] ?? -1e9)) || b.n - a.n);
    $("#sc-count").innerHTML = `${G.length} ${L.toLowerCase()} groups from ${rows.length.toLocaleString()} companies · medians · group by
      <select id="sc-lvl">${["Sector", "Industry", "Sub-industry"].map(x => `<option ${x === L ? "selected" : ""}>${x}</option>`).join("")}</select> · click a column to rank, a row to see its companies`;
    const head = [["g", L, ""], ["n", "Companies", "r"], ["score", "Median improve score", "r"], ["roce", "Median ROCE %", "r"], ["roe", "Median ROE %", "r"], ["opm", "Median OPM %", "r"],
      ["sales", "Median sales CAGR 3Y %", "r"], ["profit", "Median profit CAGR 3Y %", "r"], ["imp", "Score ≥ 4", "r"], ["all", "All improving", "r"], ["best", "Best company", ""]];
    $("#sc-head").innerHTML = `<tr>${head.map(([key, t, cl]) => `<th class="${cl}" ${metric[key] || key === "n" || key === "imp" || key === "all" ? `data-isort="${key}" style="cursor:pointer"` : ""}>${t}${S.indSort === key ? " ▼" : ""}</th>`).join("")}</tr>`;
    const f = x => x == null ? `<span class="muted">—</span>` : Number(x).toLocaleString("en-IN", { maximumFractionDigits: 1 });
    $("#sc-body").innerHTML = G.map(x => `<tr class="click" data-g="${esc(x.g)}"><td><b>${esc(x.g)}</b></td><td class="r num">${x.n}</td><td class="r num">${f(x.score)}</td>
      <td class="r num ${x.roce >= 15 ? "hot-g" : x.roce < 0 ? "hot-r" : ""}">${f(x.roce)}</td><td class="r num ${x.roe >= 15 ? "hot-g" : x.roe < 0 ? "hot-r" : ""}">${f(x.roe)}</td><td class="r num">${f(x.opm)}</td>
      <td class="r num ${x.sales >= 15 ? "hot-g" : x.sales < 0 ? "hot-r" : ""}">${f(x.sales)}</td><td class="r num ${x.profit >= 15 ? "hot-g" : x.profit < 0 ? "hot-r" : ""}">${f(x.profit)}</td>
      <td class="r num">${x.imp}</td><td class="r num">${x.all || ""}</td><td><a data-best="${esc(x.best[0])}">${esc(x.best[0])}</a></td></tr>`).join("");
    $("#sc-more").innerHTML = "";
    $("#sc-lvl").onchange = e => { S.indLevel = e.target.value; draw(); };
    document.querySelectorAll("[data-isort]").forEach(h => h.onclick = () => { S.indSort = h.dataset.isort; draw(); });
    document.querySelectorAll("#sc-body [data-g]").forEach(tr => tr.onclick = e => {
      if (e.target.dataset.best) { location.hash = `#/co/${k.toUpperCase()}/${encodeURIComponent(e.target.dataset.best)}`; return; }
      S.ind = { level: L, value: tr.dataset.g }; S.view = "overview"; S.limit = 150; draw(); });
  };
  document.querySelectorAll("[data-indsel]").forEach(sel => sel.onchange = () => {
    const c = sel.dataset.indsel; S.ind = sel.value ? { level: c, value: sel.value } : null; S.limit = 150; draw(); });
  const counts = () => SC_PRESETS[k].forEach(([c]) => { const el = document.querySelector(`[data-n="${CSS.escape(c)}"]`);
    if (el) el.textContent = c ? `(${T.rows.filter(r => yes(val(r, c))).length})` : `(${T.rows.length})`; });
  document.querySelectorAll("#sc-presets [data-preset]").forEach(b => b.onclick = () => { S.preset = b.dataset.preset; S.limit = 150; draw(); });
  document.querySelectorAll("#sc-views [data-view]").forEach(b => b.onclick = () => { S.view = b.dataset.view; draw(); });
  $("#sc-q").oninput = debounce(e => { S.q = e.target.value; S.limit = 150; draw(); }, 120);
  document.querySelectorAll("[data-min],[data-max]").forEach(inp => inp.oninput = debounce(e => {
    const t = e.target; if (t.dataset.min) S.min[t.dataset.min] = t.value.trim(); else S.max[t.dataset.max] = t.value.trim(); S.limit = 150; draw(); }, 200));
  $("#sc-csv").onclick = () => {
    const { list } = window._scList(), q = v => v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    const blob = new Blob([[T.cols.map(q).join(","), ...list.map(r => r.map(q).join(","))].join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `screener_${k}${S.preset ? "_" + S.preset.replace(/\W+/g, "_") : ""}.csv`; a.click();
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
