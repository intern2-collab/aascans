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
  return SCS[k] || (SCS[k] = { preset: "", view: "overview", q: "", sort: k === "in" ? "Market Cap (Cr)" : "Market Cap", dir: -1, limit: 150,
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
    <input id="sc-q" placeholder="Search symbol…" value="${esc(S.q)}" autocomplete="off" style="width:170px">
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
      if (q && !String(val(r, "Symbol")).toUpperCase().includes(q)) return false;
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
    const cols = ["Symbol", ...SC_VIEWS[S.view].cols[k].filter(c => ix[c] != null)];
    const list = filtered();
    $("#sc-count").textContent = `${list.length.toLocaleString()} of ${T.rows.length.toLocaleString()} companies · sorted by ${S.sort} ${S.dir < 0 ? "high to low" : "low to high"}`;
    $("#sc-head").innerHTML = `<tr>${cols.map(c => `<th class="${c === "Symbol" ? "" : "r"}" data-sort="${esc(c)}" style="cursor:pointer">${esc(c)}${S.sort === c ? (S.dir < 0 ? " ▼" : " ▲") : ""}</th>`).join("")}</tr>`;
    $("#sc-body").innerHTML = list.slice(0, S.limit).map((r, n) => `<tr class="click" data-row="${T.rows.indexOf(r)}">${cols.map(c => c === "Symbol"
      ? `<td><b>${esc(val(r, c))}</b></td>` : scCell(k, c, val(r, c))).join("")}</tr>`).join("");
    $("#sc-more").innerHTML = list.length > S.limit ? `<button class="btn small" id="sc-morebtn">Show ${Math.min(500, list.length - S.limit)} more</button>` : "";
    const mb = $("#sc-morebtn"); if (mb) mb.onclick = () => { S.limit += 500; draw(); };
    document.querySelectorAll("#sc-head [data-sort]").forEach(h => h.onclick = () => { S.dir = S.sort === h.dataset.sort ? -S.dir : (h.dataset.sort === "Symbol" ? 1 : -1); S.sort = h.dataset.sort; draw(); });
    document.querySelectorAll("#sc-body [data-row]").forEach(tr => tr.onclick = () => scDrawer(k, T, ix, T.rows[+tr.dataset.row]));
    window._scList = () => ({ cols, list });
  };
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
