/* One page per company: fundamentals (screener), technicals (rotation position, chart patterns, interactive chart)
   and industry peers, so nobody has to switch between tabs. #/co/IN/RELIANCE, #/co/US/AAPL */
"use strict";

const CO_KEY = { IN: "in", US: "us" };
async function companyPage(mkt, sym) {
  mkt = (mkt || "IN").toUpperCase(); sym = (sym || "").toUpperCase();
  const k = CO_KEY[mkt] || "in";
  const fid = `${mkt}_${sym.replace(/[^A-Za-z0-9]+/g, "-")}`;
  const [T, co, idx] = await Promise.all([
    scLoad(k).catch(() => null),
    getJSON(`data/co/${fid}.json`).catch(e => { if (e.locked) throw e; return null; }),   // a guest past 5 companies: the sign-in card
    getJSON("data/index.json").catch(() => null),
    loadECharts().catch(() => null)]);
  const ix = T ? Object.fromEntries(T.cols.map((c, i) => [c, i])) : {};
  const row = T ? T.rows.find(r => String(r[0]).toUpperCase() === sym) : null;
  const v = c => (row && ix[c] != null ? row[ix[c]] : null);
  const meta = idx && idx.rows.find(r => r[2] === mkt && r[0] === sym);
  if (!row && !co && !meta) { view.innerHTML = `<div class="note warn">No company ${esc(sym)} in the ${mkt === "IN" ? "India" : "US"} data.</div>`; return; }
  const ok = x => x != null && x !== "" && !(typeof x === "string" && x.startsWith("n/a"));
  const name = (ok(v("Name")) ? v("Name") : (meta && meta[1])) || sym;
  const tags = ["Sector", "Industry", "Sub-industry"].map(c => [c, ok(v(c)) ? v(c) : (c === "Sector" && meta ? meta[3] : "")]).filter(x => x[1]);
  const naSpan = x => `<span class="na" title="${esc(String(x).replace(/^n\/a:\s*/, ""))}">n/a</span>`;
  const show = (c) => { const x = v(c); if ((x == null || x === "") && SC_FLAG(c)) return `<span class="muted">no</span>`;
    if (x === "YES") return `<span class="yes">✓ yes</span>`;
    if (x == null || x === "") return `<span class="muted">—</span>`;
    if (typeof x === "string" && x.startsWith("n/a")) return naSpan(x);
    if (typeof x !== "number") return esc(x);
    return SC_MONEY[k](c) ? scMoney(k, x) : Number(x).toLocaleString("en-IN", { maximumFractionDigits: 2 }); };
  const rr = co && co.rrg, sc = (co && co.scans) || {};
  const brk = (sc.weekly ? sc.weekly.brk : 0) + (sc.daily ? sc.daily.brk : 0);
  const flags = ["ROCE", "ROE", "OPM", "Sales", "Profit"].filter(m => v(`${m} Improving`) === "YES");
  if (mkt === "IN" && v("FII Up QoQ") === "YES") flags.push("FII (QoQ)");
  if (mkt === "US" && v("Inst Improving") === "YES") flags.push("Institutions");
  const own = mkt === "IN" ? [["Promoter %", "Promoter %"], ["Promoter Chg QoQ", "Promoter Δ QoQ"], ["Promoter Chg YoY", "Promoter Δ YoY"], ["FII Chg QoQ", "FII Δ QoQ"], ["FII Chg YoY", "FII Δ YoY"],
    ["DII Chg QoQ", "DII Δ QoQ"], ["DII Chg YoY", "DII Δ YoY"]] : [["Inst Own %", "Institutions %"], ["Inst Chg QoQ", "Inst Δ QoQ"], ["Inst Chg YoY", "Inst Δ YoY"]];
  const tv = (mkt === "IN" ? "NSE:" : "") + sym.replace(/-/g, ".");
  const scTfs = ["weekly", "daily"].filter(tf => sc[tf]), chartTfs = ["daily", "weekly"].filter(tf => co && co.chart && co.chart[tf]);
  const inScan = scTfs.length > 0;
  const allTfs = ["weekly", "daily"].filter(tf => sc[tf] || (co && co.chart && co.chart[tf]));   // every timeframe with a chart
  const RRG_WORD = { LEAD: "strong and still gaining against the index", WEAK: "strong but losing pace", LAG: "weak and still losing", IMPR: "weak but gaining pace" };

  view.innerHTML = `
  <div class="co-head">
    <div><h1 class="co-name">${esc(name)}</h1>
      <div class="small muted">${esc(sym)} · ${mkt === "IN" ? "NSE" : "US"}${ok(v("Results Basis")) ? " · " + esc(v("Results Basis")) + " results" : ""}${ok(v("Latest Quarter")) ? " · latest quarter " + esc(v("Latest Quarter")) : ""}${ok(v("Latest FY")) ? " · FY " + esc(v("Latest FY")) : ""}</div>
      <div class="tags">${tags.map(([c, t]) => `<a class="tag" data-ind="${esc(c)}" data-val="${esc(t)}" title="All companies in this ${c.toLowerCase()}">${esc(t)}</a>`).join('<span class="muted">›</span>')}
        ${ok(v("Market Cap Category")) ? `<a class="tag cap" data-cap="${esc(v("Market Cap Category"))}" title="${esc(SC_CAP_RULE[k])}${typeof v("Market Cap Rank") === "number" ? " · rank " + v("Market Cap Rank") : ""}">${esc(v("Market Cap Category"))} cap</a>` : ""}
        ${ok(v(SEC_KEY[k])) ? `<a class="tag sec" href="#/sectors/${mkt}/${encodeURIComponent(v(SEC_KEY[k]))}" title="Market share, leaders and events in its ${k === "in" ? "sub-industry" : "industry"}">Sector view: ${esc(v(SEC_KEY[k]))} →</a>` : ""}
        ${String(v("Theme") || "").split(", ").filter(Boolean).map(th => `<a class="tag theme" data-theme="${esc(th)}">${esc(th)}</a>`).join("")}</div></div>
    <div class="co-badges">
      <div class="badge" id="co-live" hidden></div>
      ${rr ? `<div class="badge">Rotation ${pill(rr.q)} <span class="num ${sign(rr.sc)}">${num(rr.sc)}</span></div>` : ""}
      ${brk ? `<div class="badge hot">▲ ${brk} breakout${brk > 1 ? "s" : ""}</div>` : ""}
      ${row ? `<div class="badge">Improve score <b>${esc(v("Improve Score") ?? "—")}</b>/${mkt === "IN" ? 7 : 6}</div>` : ""}
      ${flags.length ? `<div class="badge ok">↑ ${flags.join(" · ")}</div>` : ""}
    </div>
  </div>
  <div class="grid g2 co-snap">
    ${card(inScan ? `Pattern scanner · ${brk ? `<span class="pos">▲ ${brk} breakout${brk > 1 ? "s" : ""}: in momentum</span>` : `<span class="muted">pattern forming, no breakout yet</span>`}` : `Pattern scanner · <span class="muted">not flagged today</span>`,
      (scTfs.length || chartTfs.length) ? `<div class="seg" id="co-tf">${allTfs.map(tf => `<button data-tf="${tf}">${tf === "daily" ? "Daily" : "Weekly"}${sc[tf] ? ` · ${sc[tf].p.length} pattern${sc[tf].p.length > 1 ? "s" : ""}` : " · no pattern"}</button>`).join("")}</div>
        <div class="chips" id="co-chips" style="margin-top:8px"></div><canvas class="cv co-main" style="margin-top:6px"></canvas>
        <details id="co-pdet" ${inScan ? "" : "hidden"}><summary class="small muted" style="cursor:pointer;margin-top:6px">What the scanner found</summary><ul class="plist" id="co-plist"></ul></details>`
      : `<div class="muted small" style="margin-bottom:6px">Our price source keeps no history for ${esc(sym)} (most NSE SME-board stocks): TradingView's chart instead.</div>
         <iframe class="tv" loading="lazy" src="https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(tv)}&interval=D&theme=dark&style=1&hidesidetoolbar=1&symboledit=0&saveimage=0&locale=en"></iframe>`,
      `<span id="co-psub">${inScan ? "The same chart as on Pattern scans" : "Price chart; the scanner found no pattern"}</span> · 50 / 200 EMA, volume · <a href="https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tv)}" target="_blank" rel="noopener">TradingView ↗</a>`)}
    ${card(rr ? `RRG now · ${pill(rr.q)} <span class="muted small">${esc(RRG_WORD[rr.q] || "")}</span>` : "RRG now",
      rr ? chartBox("co-rrg") + `<div class="small" style="margin-top:6px">${esc(sym)} is <b>${esc(label(rr.q))}</b>${rr.pq && rr.pq !== rr.q ? `, moved from ${esc(label(rr.pq))} last week` : ", same quadrant as last week"} · RS-Ratio ${num(rr.x)} · RS-Momentum ${num(rr.y)} · score <span class="num ${sign(rr.sc)}">${num(rr.sc)}</span> · 1 month ${pctP(rr.r1m, 1)} · 1 year ${pctP(rr.r1y, 1)}</div><div class="tiny muted">Line = its last 6 weeks, big dot = this week; grey dots = other companies in its industry (those off the scale sit on the edge).</div>`
         : `<div class="muted small">Not in the rotation table (needs 6 months of prices; funds are left out).</div>`,
      rr && idx && idx.rrg[mkt] ? `Against the ${esc(idx.rrg[mkt].bench)}, weekly close ${esc(idx.rrg[mkt].as_of)}` : "")}
  </div>
  ${row ? `<div class="grid kpis">${[["Market Cap (Cr)", "Market cap (₹ cr)"], ["Market Cap", "Market cap"], ["Price", "Price"], ["P/E", "P/E"], ["PEG", "PEG"], ["P/B", "P/B"], ["ROE %", "ROE %"], ["ROCE %", "ROCE %"],
      ["D/E", "Debt / equity"], ["Debt (Cr)", "Debt (₹ cr)"], ["Debt", "Debt"], ["OPM %", "Op. margin %"], ...own].filter(([c]) => ix[c] != null).map(([c, t]) => `<div class="kpi"><div class="tiny muted">${t}</div><div class="mid num">${show(c)}</div></div>`).join("")}</div>`
    : `<div class="note">No fundamentals for ${esc(sym)} in the screener (fund, recent listing or outside its list).</div>`}
  <div id="co-bank"></div>
  <div class="section-title">Business notes <span class="tiny muted">from the company's own filings</span></div><div class="box" id="co-notes"><span class="muted small">Loading…</span></div>
  <div class="section-title">Filings & news <a class="tiny" href="#/news">all news ↗</a></div><div class="box" id="co-news"><span class="muted small">Loading…</span></div>


  ${row ? `<div class="section-title">Fundamentals</div>
  <div class="grid g2">
    ${card("Six years", `<div class="tablewrap"><table><thead><tr><th></th>${["FY0", "FY-1", "FY-2", "FY-3", "FY-4", "FY-5"].map(h => `<th class="r">${h}</th>`).join("")}<th>Trend</th></tr></thead><tbody>
      ${["ROCE", "ROE", "OPM", "Sales", "Profit"].map(m => `<tr><td><b>${m}</b></td>${[0, 1, 2, 3, 4, 5].map(i => `<td class="r num">${show(`${m} FY${i ? "-" + i : "0"}`)}</td>`).join("")}
        <td class="small">${esc(ok(v(m + " Trend")) ? v(m + " Trend") : "")} ${v(m + " Improving") === "YES" ? '<span class="yes">✓</span>' : ""}</td></tr>`).join("")}</tbody></table></div>`,
      `${mkt === "IN" ? "₹ crore; ROCE / ROE / OPM in %" : "US$; ROCE / ROE / OPM in %"} · newest year first · ✓ = improving`)}
    ${card("Growth", `<table><tbody>
      ${[["Latest quarter revenue", mkt === "IN" ? "Latest Rev (Cr)" : "Latest Rev"], ["Revenue vs previous quarter %", "Rev Growth QoQ %"], ["Revenue vs a year earlier %", "Rev Growth YoY %"],
         ["Latest quarter profit", mkt === "IN" ? "Latest Profit (Cr)" : "Latest Profit"], ["Profit vs previous quarter %", "Profit Growth QoQ %"], ["Profit vs a year earlier %", "Profit Growth YoY %"]]
        .map(([t, c]) => `<tr><td class="muted">${t}</td><td class="r num">${show(c)}</td></tr>`).join("")}
      </tbody></table>
      <table style="margin-top:10px"><thead><tr><th>Compounded</th><th class="r">10 years</th><th class="r">5 years</th><th class="r">3 years</th><th class="r">TTM</th></tr></thead><tbody>
      ${["Sales", "Profit"].map(m => `<tr><td><b>${m}</b></td>${["10Y", "5Y", "3Y", "TTM"].map(p => `<td class="r num">${show(`${m} CAGR ${p} %`)}</td>`).join("")}</tr>`).join("")}</tbody></table>`)}
  </div>
  <div class="section-title" id="peers-title">Industry peers</div><div class="box tablewrap" id="peers"></div>
  <details class="box" style="margin-top:14px"><summary class="small muted" style="cursor:pointer">Every field from the sheet</summary>
    <table style="margin-top:8px"><tbody>${T.cols.map(c => `<tr><td class="muted">${esc(c)}</td><td class="wrap">${show(c)}</td></tr>`).join("")}</tbody></table></details>` : ""}`;

  document.querySelectorAll(".tag[data-cap]").forEach(a => a.onclick = () => { const S = scState(k); S.cap = a.dataset.cap; S.ind = null; S.preset = ""; S.view = "key"; location.hash = `#/screener-${k}`; });
  document.querySelectorAll(".tag[data-theme]").forEach(a => a.onclick = () => { const S = scState(k); S.theme = a.dataset.theme; S.ind = null; S.preset = ""; S.view = "key"; location.hash = `#/screener-${k}`; });
  document.querySelectorAll(".tag[data-ind]").forEach(a => a.onclick = () => {
    const S = scState(k); S.ind = { level: a.dataset.ind, value: a.dataset.val }; S.preset = ""; S.view = "key"; location.hash = `#/screener-${k}`; });

  coNotes(mkt, sym);
  const newsEl = document.getElementById("co-news");
  if (newsEl) newsForCompany(newsEl, mkt, sym);

  // snapshot chart: the scanner's chart (patterns, breakout level) when the stock is flagged, else the plain price chart
  const mainCv = document.querySelector(".co-main");
  if (mainCv) {
    const pick = async tf => {
      document.querySelectorAll("#co-tf button").forEach(b => b.classList.toggle("on", b.dataset.tf === tf));
      const r = sc[tf] || (co.chart && co.chart[tf]); if (!r) return;
      $("#co-chips").innerHTML = sc[tf] ? sc[tf].p.map(p => `<span class="chip${p[1] ? " brk" : ""}">${p[1] ? "▲ " : ""}${esc(p[0])}</span>`).join("")
        + `<span class="tiny muted" style="margin-left:6px">confidence ${sc[tf].conf.toFixed(2)}${sc[tf].level ? ` · breakout level ${sc[tf].level}` : ""}</span>` : `<span class="tiny muted">No ${tf} pattern: plain price chart</span>`;
      $("#co-pdet").hidden = !sc[tf];
      const ch = await chartFile(tf, r.f).catch(() => null); if (!ch) return;
      drawCandles(mainCv, { level: sc[tf] ? r.level : null, hi52: r.hi52 }, ch);
      if (sc[tf]) { const det = Object.fromEntries(ch.d || []);
        $("#co-plist").innerHTML = r.p.map(p => `<li><span class="pn">${p[1] ? "▲ " : ""}${esc(p[0])}</span> <span class="conf">(${p[2].toFixed(2)})</span><br><span class="muted small">${esc(det[p[0]] || "")}</span></li>`).join(""); }
    };
    document.querySelectorAll("#co-tf button").forEach(b => b.onclick = () => pick(b.dataset.tf));
    const first = scTfs[0] || allTfs[0]; if (first) pick(first);      // open on a timeframe with a pattern
  }

  // industry peers: same sub-industry (else industry), ranked
  if (row) {
    const level = ok(v("Sub-industry")) ? "Sub-industry" : ok(v("Industry")) ? "Industry" : null;
    const peerCols = mkt === "IN" ? ["Market Cap (Cr)", "P/E", "ROE %", "ROCE %", "OPM %", "Sales CAGR 3Y %", "Profit CAGR 3Y %", "Improve Score"]
                                  : ["Market Cap", "P/E", "ROE %", "ROCE %", "OPM %", "Sales CAGR 3Y %", "Profit CAGR 3Y %", "Improve Score"];
    if (level) {
      const peers = T.rows.filter(r => r[ix[level]] === v(level));
      const num0 = x => typeof x === "number" ? x : -Infinity;
      peers.sort((a, b) => num0(b[ix["Improve Score"]]) - num0(a[ix["Improve Score"]]) || num0(b[ix["ROCE %"]]) - num0(a[ix["ROCE %"]]));
      const rank = c => { const vals = peers.map(r => r[ix[c]]).filter(x => typeof x === "number").sort((a, b) => b - a); const me = v(c);
        return typeof me === "number" ? `${vals.indexOf(me) + 1} of ${vals.length}` : "—"; };
      $("#peers-title").innerHTML = `Industry peers · ${esc(v(level))} <span class="small muted">(${peers.length} companies; ${esc(sym)} ranks ${rank("ROCE %")} on ROCE, ${rank("ROE %")} on ROE, ${rank("Sales CAGR 3Y %")} on 3-year sales growth)</span>`;
      $("#peers").innerHTML = `<table><thead><tr><th>Company</th>${peerCols.filter(c => ix[c] != null).map(c => `<th class="r">${esc(c)}</th>`).join("")}</tr></thead><tbody>
        ${peers.slice(0, 40).map(r => `<tr class="click${String(r[0]) === sym ? " me" : ""}" data-go="${esc(r[0])}"><td><b>${esc(r[0])}</b> <span class="tiny muted">${esc(ok(r[ix.Name]) ? r[ix.Name] : "")}</span></td>
          ${peerCols.filter(c => ix[c] != null).map(c => scCell(k, c, r[ix[c]])).join("")}</tr>`).join("")}</tbody></table>
        ${peers.length > 40 ? `<div class="small muted" style="margin-top:6px">Top 40 of ${peers.length} by improve score, then ROCE. <a data-ind="${level}" data-val="${esc(v(level))}" class="allpeers">See all in the screener →</a></div>` : ""}`;
      document.querySelectorAll("#peers [data-go]").forEach(tr => tr.onclick = () => location.hash = `#/co/${mkt}/${encodeURIComponent(tr.dataset.go)}`);
      const ap = document.querySelector(".allpeers"); if (ap) ap.onclick = () => { const S = scState(k); S.ind = { level, value: v(level) }; S.preset = ""; location.hash = `#/screener-${k}`; };
    } else $("#peers").innerHTML = `<div class="muted small">No industry tag for this company yet.</div>`;
  }

  // rotation chart: the company's 6-week tail; its industry's other companies as grey dots (loaded after the page shows)
  if (rr && window.echarts) {
    const q = { LEAD: css("--ok"), WEAK: css("--amber"), IMPR: css("--brand2"), LAG: css("--red") };
    const pts = (rr.t || []).filter(p => Array.isArray(p) && p[0] != null && p[1] != null).concat([{ value: [rr.x, rr.y], itemStyle: { borderColor: "#fff", borderWidth: 2 } }]);
    const xy = p => (Array.isArray(p) ? p : p.value);
    // each axis sized to the stock's own tail, so a stock far from the centre still shows its path clearly
    const sx = Math.ceil(Math.max(10, ...pts.map(p => Math.abs(xy(p)[0]))) * 1.4), sy = Math.ceil(Math.max(10, ...pts.map(p => Math.abs(xy(p)[1]))) * 1.4), span = 1e6;
    const qlab = (txt, pos, col) => ({ type: "text", ...pos, style: { text: txt, fill: col, opacity: .75, font: "600 12px Inter, sans-serif" } });
    const c = mount("co-rrg", { tooltip: { trigger: "item" }, grid: { left: 46, right: 16, top: 16, bottom: 34 },
      graphic: [qlab("Leading", { right: 24, top: 22 }, q.LEAD), qlab("Weakening", { right: 24, bottom: 42 }, q.WEAK),
        qlab("Lagging", { left: 54, bottom: 42 }, q.LAG), qlab("Improving", { left: 54, top: 22 }, q.IMPR)],
      xAxis: axisStyle({ type: "value", min: -sx, max: sx, name: "RS-Ratio", nameLocation: "middle", nameGap: 22 }),
      yAxis: axisStyle({ type: "value", min: -sy, max: sy, name: "RS-Momentum", nameLocation: "middle", nameGap: 30 }),
      series: [{ type: "scatter", name: "peers", data: [], symbolSize: 6, itemStyle: { color: css("--na"), opacity: .35 }, tooltip: { formatter: p => esc(p.data.n) } },
        { type: "line", data: pts, symbol: "circle", symbolSize: (val, p) => (p.dataIndex === pts.length - 1 ? 18 : 7), lineStyle: { color: q[rr.q] || css("--brand2"), width: 3 }, z: 5,
          itemStyle: { color: q[rr.q] || css("--brand2") }, label: { show: true, formatter: p => (p.dataIndex === pts.length - 1 ? sym : ""), position: "top", color: css("--ink") },
          markLine: { silent: true, symbol: "none", lineStyle: { color: css("--muted"), opacity: .4 }, data: [{ xAxis: 0 }, { yAxis: 0 }], label: { show: false } },
          markArea: { silent: true, data: [[{ coord: [0, 0], itemStyle: { color: "rgba(40,199,133,.07)" } }, { coord: [span * 2, span * 2] }], [{ coord: [0, 0], itemStyle: { color: "rgba(251,191,36,.07)" } }, { coord: [span * 2, -span * 2] }],
            [{ coord: [0, 0], itemStyle: { color: "rgba(93,140,255,.07)" } }, { coord: [-span * 2, span * 2] }], [{ coord: [0, 0], itemStyle: { color: "rgba(255,95,95,.07)" } }, { coord: [-span * 2, -span * 2] }]] } }] });
    if (c && row) {
      const level = ok(v("Sub-industry")) ? "Sub-industry" : "Industry";
      const peerSyms = new Set(T.rows.filter(r => r[ix[level]] === v(level) && String(r[0]) !== sym).map(r => String(r[0])));
      api(`/api/rrg/${k}`).then(R => {
        const near = R.rows.filter(r => peerSyms.has(r.s)).map(r => ({ value: [Math.max(-sx, Math.min(sx, r.x)), Math.max(-sy, Math.min(sy, r.y))], n: `${r.s} · ${label(r.q)} · score ${num(r.sc)}` }));
        c.setOption({ series: [{ data: near }] });
      }).catch(() => {});
    }
  }
  if (mkt === "IN") bankKpiCard(sym, $("#co-bank"));
  const ys = mkt === "IN" ? sym + ".NS" : sym.replace(/\./g, "-");
  liveEvery(async () => { const q = (await liveQuotes([ys]))[ys], el = $("#co-live"); if (el && q) { el.hidden = false; el.innerHTML = liveLine(q, mkt === "IN" ? "₹" : "$"); } });
}

// ---------------------------------------------------------------- site-wide search (header)
let _idx = null;
function wireSearch() {
  const inp = $("#gsearch"), box = $("#gsug");
  let sel = 0, hits = [];
  const load = () => _idx || (_idx = getJSON("data/index.json").then(d => d.rows.map(r => ({ r, key: (r[0] + " " + r[1] + " " + r[3] + " " + r[4] + " " + r[5]).toUpperCase() }))));
  const go = h => { if (!h) return; track("search", "", `${inp.value.trim()} → ${h[0]}`); inp._logged = true;
    box.hidden = true; inp.value = ""; inp.blur(); location.hash = `#/co/${h[2]}/${encodeURIComponent(h[0])}`; };
  const render = () => {
    box.innerHTML = hits.length ? hits.map((h, i) => `<div class="sug${i === sel ? " on" : ""}" data-i="${i}"><b>${esc(h[0])}</b> <span class="muted">${esc(h[1])}</span>
      <span class="tiny muted" style="float:right">${h[2] === "IN" ? "🇮🇳" : "🇺🇸"} ${esc(h[5] || h[4] || h[3] || "")}</span></div>`).join("") : `<div class="sug muted">No company found</div>`;
    box.hidden = false;
    box.querySelectorAll("[data-i]").forEach(d => d.onmousedown = e => { e.preventDefault(); go(hits[+d.dataset.i]); });
  };
  inp.addEventListener("focus", load);
  inp.addEventListener("input", debounce(async () => {
    const q = inp.value.trim().toUpperCase(); if (!q) { box.hidden = true; return; }
    const L = await load();
    const exact = [], starts = [], has = [];
    for (const { r, key } of L) { if (r[0] === q) exact.push(r); else if (r[0].startsWith(q) || r[1].toUpperCase().startsWith(q)) starts.push(r); else if (key.includes(q)) has.push(r); if (exact.length + starts.length + has.length > 400) break; }
    hits = exact.concat(starts, has).slice(0, 12); sel = 0; render();
  }, 80));
  inp.addEventListener("keydown", e => {
    if (box.hidden) return;
    if (e.key === "ArrowDown") { sel = Math.min(hits.length - 1, sel + 1); render(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = Math.max(0, sel - 1); render(); e.preventDefault(); }
    else if (e.key === "Enter") go(hits[sel]);
    else if (e.key === "Escape") { box.hidden = true; inp.blur(); }
  });
  inp.addEventListener("blur", () => setTimeout(() => {
    box.hidden = true;
    const q = inp.value.trim(); if (q.length >= 2 && !inp._logged) track("search", "", q);   // typed but nothing opened
    inp._logged = false; }, 150));
  document.addEventListener("keydown", e => { if (e.key === "/" && document.activeElement.tagName !== "INPUT") { e.preventDefault(); inp.focus(); } });
}

// ------------------------------------------------------------------ business notes (tools/company_notes.py, weekly)
const NOTE_SECTIONS = [["overview", "Business overview"], ["segments", "Business segments and revenue mix"], ["products", "Products and services"],
  ["uses", "Applications, end markets and customers"], ["geography", "Geographic presence, distribution and exports"],
  ["plants", "Plants, sites and facilities"], ["capacity", "Capacities and utilisation"], ["projects", "Upcoming projects, expansion and capex"],
  ["orders", "Order book and pipeline"], ["rawmat", "Raw materials and supply chain"], ["tech", "Technology, R&D, approvals and certifications"],
  ["position", "Market position and competition"], ["strategy", "Strategy and priorities"], ["guidance", "Management commentary and guidance"],
  ["outlook", "Outlook"], ["history", "History and milestones"], ["people", "People and organisation"], ["risks", "Key risks"]];
const NOTE_SRC = { AR: "Annual report", PPT: "Investor presentation", Call: "Earnings call" };
const NOTE_DOC = { ar: "Annual report", ppt: "Investor presentation", call: "Earnings-call transcript", "10k": "Form 10-K" };
async function coNotes(mkt, sym) {
  const el = document.getElementById("co-notes");
  if (!el) return;
  let j;
  try { j = await api(`/api/note?m=${mkt}&s=${encodeURIComponent(sym)}`); }
  catch (e) { el.innerHTML = e.locked ? lockCard(e.message, true) : `<span class="muted small">Notes unavailable.</span>`; return; }
  if (!j || j.missing) { el.innerHTML = `<span class="muted small">No business note yet: notes are built every week from each company's latest annual report${mkt === "IN" ? ", investor presentation and earnings call" : " (Form 10-K)"}.</span>`; return; }
  const para = list => {                                   // consecutive lines from one document make a paragraph (at most 4)
    const out = []; let cur = [], src = null;
    const flush = () => { if (cur.length) out.push(`<p>${cur.map(esc).join(" ")} <span class="tiny muted">[${esc(NOTE_SRC[src] || src)}]</span></p>`); };
    list.forEach(([t, s]) => { if (s !== src || cur.length >= 4) { flush(); cur = []; src = s; } cur.push(/[.!?:;)]$/.test(t) ? t : t + "."); });
    flush(); return out.join("");
  };
  const secs = NOTE_SECTIONS.filter(([k]) => j.note[k] && j.note[k].length);
  const docs = Object.entries(j.docs || {}).map(([k, d]) => `<a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(NOTE_DOC[k] || k)}${d.label ? " · " + esc(d.label) : ""}</a>`).join(" · ");
  el.innerHTML = `<div class="small muted" style="margin-bottom:8px">${(j.words || 0).toLocaleString()} words, taken from: ${docs || "the company's filings"}.
    Every line is the company's own words, arranged by AASCANS rules (no AI); built ${esc((j.built_at || "").slice(0, 10))}.</div>
    <div class="cnote">${secs.map(([k, t], i) => `<details ${i < 3 ? "open" : ""}><summary><b>${esc(t)}</b> <span class="tiny muted">(${j.note[k].length})</span></summary>${
      k === "plants" || k === "capacity" ? `<ul>${j.note[k].map(([s, src]) => `<li>${esc(s)} <span class="tiny muted">[${esc(NOTE_SRC[src] || src)}]</span></li>`).join("")}</ul>` : para(j.note[k])}</details>`).join("")}</div>`;
}
