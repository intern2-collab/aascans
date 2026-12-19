/* World markets and FII & macro: the same pages as the SGC Risk Desk, from its market-wide data only
   (tools/fetch_sgc.py copies data/sgc/world.json and macro.json; nothing about the fund). */
"use strict";
let WORLD = null, MACRO = null;
// ------------------------------------------------------------------ WORLD MARKETS (Phase 3)
const REGIONS = ["All", "Americas", "Europe", "Asia-Pacific", "Middle East", "Africa"];
const basisPill = r => r.basis === "exchange" ? `<span class="pill LEAD" title="${esc((r.official || {}).name || "")}">Exchange</span>`
  : r.basis === "exchange-local" || r.local_only ? `<span class="pill WEAK" title="${esc(((r.official || {}).why_not_used) || "")}">Local only</span>`
  : r.basis === "etf" ? `<span class="pill LAG" title="${esc(((r.official || {}).why_not_used) || "official exchange data not available - US-listed ETF")}">ETF</span>` : "—";
const usdM = v => v == null ? "—" : `<span class="${sign(v)}">${v >= 0 ? "+" : "−"}$${Math.abs(v) >= 1e9 ? (Math.abs(v) / 1e9).toFixed(2) + " bn" : (Math.abs(v) / 1e6).toFixed(0) + " m"}</span>`;
const money = (v, unit) => !unit || unit === "USD" ? usdM(v) : v == null ? "—"
  : `<span class="${sign(v)}">${v >= 0 ? "+" : "−"}${esc(unit)} ${Math.abs(v) >= 1e9 ? (Math.abs(v) / 1e9).toFixed(2) + " bn" : Math.abs(v) >= 1e6 ? (Math.abs(v) / 1e6).toFixed(1) + " m" : (Math.abs(v) / 1e3).toFixed(1) + " k"}</span>`;
const fr = v => v == null ? "—" : `<span class="${sign(v)}">${pctP(v * 100, 1)}</span>`;
const mkState = { region: "All", sort: "score", sel: null };

async function marketsPage() {
  const [K] = await Promise.all([WORLD || getJSON("data/sgc/world.json"), loadECharts()]); WORLD = K;
  if (!K || K.error) {
    view.innerHTML = `<div class="note warn">The world-markets block is not in this snapshot yet${K && K.error ? ": " + esc(K.error) : ""}. It is added by the next engine run.</div>`;
    return;
  }
  const B = K.benchmark, C = K.countries.filter(r => r.quadrant);
  const n = q => C.filter(r => r.quadrant === q).length;
  view.innerHTML = `
  <div class="small muted" style="margin-bottom:10px">Weekly close ${esc(K.as_of || "")}. Country markets against the world (MSCI ACWI), in US dollars.</div><div class="note">${esc(K.note)}</div>
  <div class="grid g4">
    ${card("World (MSCI ACWI) in US$", `<div class="big num ${sign(B.returns["1M"])}">${pctP(B.returns["1M"] * 100, 1)}</div><div class="explain">1 month · 1 year ${pctP(B.returns["1Y"] * 100, 1)} · as of ${esc(B.as_of)}</div>`)}
    ${card("Data basis", `<div class="mid">${basisPill({ basis: "exchange" })} ${K.basis_count.exchange} &nbsp;${basisPill({ basis: "etf" })} ${K.basis_count.etf}
      &nbsp;${basisPill({ basis: "exchange-local" })} ${K.basis_count.local}</div><div class="explain">Exchange = the country's own official index; ETF = US-listed fund where the exchange blocks or lacks data; Local only = no official US$ rate yet.</div>`)}
    ${card("Countries by quadrant", `<div class="mid">${pill("LEAD")} ${n("LEAD")} &nbsp;${pill("IMPR")} ${n("IMPR")}</div><div class="mid" style="margin-top:6px">${pill("WEAK")} ${n("WEAK")} &nbsp;${pill("LAG")} ${n("LAG")}</div>`)}
    ${card("Most money in, 1 month", K.inflows[0] ? `<div class="big">${esc(K.inflows[0].country)}</div><div class="explain">${usdM(K.inflows[0].flows["1M"])} into ${esc(K.inflows[0].etf)}</div>` : "—")}
    ${card("Most money out, 1 month", K.outflows[0] ? `<div class="big">${esc(K.outflows[0].country)}</div><div class="explain">${usdM(K.outflows[0].flows["1M"])} out of ${esc(K.outflows[0].etf)}</div>` : "—")}
  </div>
  <div class="spread" style="margin:18px 0 8px;flex-wrap:wrap;gap:8px"><div class="section-title" style="margin:0">Relative rotation of ${C.length} stock markets against the world (${K.countries.length} tracked)</div>
    <div>${REGIONS.map(g => `<button class="btn small ${mkState.region === g ? "primary" : ""}" data-region="${esc(g)}">${esc(g)}</button>`).join(" ")}</div></div>
  ${card("Relative rotation (same RSR / RSM maths as the ETF scan, benchmark MSCI ACWI)", chartBox("w-rrg", "tall"),
    "Bubble = one country in US$ (its own exchange's index where available, else its US-listed ETF; local-currency-only markets are not plotted). Pick a region to see each country's 6-week trail (dots = past Fridays). Triangles sit beyond the axis range. Click a bubble for its detail.")}
  <div id="w-detail"></div>
  ${K.official_flow_rows.length ? card("Official foreign-investor flows", `<div class="tablewrap"><table><thead><tr><th>Country</th><th>Source</th><th>Latest period</th>
    <th class="r">Latest</th><th class="r">3 months</th><th class="r">1 year</th><th>Stored since</th></tr></thead><tbody>
    ${K.official_flow_rows.slice().sort((a, b) => (b.official_flows.unit === "USD") - (a.official_flows.unit === "USD") || b.official_flows["3M"] - a.official_flows["3M"]).map(r => { const o = r.official_flows;
      return `<tr class="click" style="cursor:pointer" data-oiso="${esc(r.iso)}"><td><b>${esc(r.country)}</b></td><td class="small muted">${esc(o.source)}</td><td class="small">${esc(o.as_of)} (${esc(o.freq)})</td>
      <td class="r num">${money(o.last, o.unit)}</td><td class="r num">${money(o["3M"], o.unit)}</td><td class="r num">${money(o["1Y"], o.unit)}</td>
      <td class="small muted">${esc(o.since)} (${o.points})</td></tr>`; }).join("")}
    </tbody></table></div>`, "Net purchases of the country's shares by foreign / non-resident investors, from the official source, converted to US$ at the BIS rate (local currency where BIS has no rate). Eurostat figures include investment-fund shares and run about two months behind; daily sources started recently, so their 3-month and 1-year totals cover only the days stored so far.") : ""}
  <div class="grid g2" style="margin-top:16px">
    ${card("Money into / out of country ETFs, last month", chartBox("w-flow", "tall"), "Shares created or redeemed x NAV (iShares daily fund data). Positive = money in.")}
    ${card("By region", `<div class="tablewrap"><table><thead><tr><th>Region</th><th class="r">Countries</th><th class="r">1 month</th><th class="r">3 months</th><th class="r">1 year</th></tr></thead><tbody>
      ${K.regions.map(g => `<tr><td><b>${esc(g.region)}</b></td><td class="r">${g.countries}</td><td class="r num">${usdM(g["1M"])}</td><td class="r num">${usdM(g["3M"])}</td><td class="r num">${usdM(g["1Y"])}</td></tr>`).join("")}
      <tr><td class="muted">World ETF (ACWI) itself</td><td></td><td class="r num">${usdM(B.flows["1M"])}</td><td class="r num">${usdM(B.flows["3M"])}</td><td class="r num">${usdM(B.flows["1Y"])}</td></tr>
      </tbody></table></div>
      <div class="explain" style="margin-top:10px">India: the country ETF (INDA) is shown here to compare with other countries; the official daily FPI figures
        (NSDL / NSE) are on the <a href="#/flows">FII &amp; macro</a> page.</div>`)}
  </div>
  <div class="spread" style="margin:18px 0 8px"><div class="section-title" style="margin:0">Every country</div>
    <div class="small">Sort by <select id="w-sort">${[["score", "Score"], ["r1m", "Return 1M"], ["r1y", "Return 1Y"], ["f1m", "Money in 1M"], ["f1mp", "Money in 1M, % of fund"], ["country", "Name"]]
      .map(([k, t]) => `<option value="${k}" ${mkState.sort === k ? "selected" : ""}>${t}</option>`).join("")}</select></div></div>
  <div id="w-table"></div>
  <div class="note" style="margin-top:16px"><b>Not covered (${K.not_covered.length}):</b> ${K.not_covered.map(esc).join(", ")} - the exchange blocks automated access or publishes no machine-readable data,
    and there is no US-listed country ETF. They are named here so none is silently left out.</div>`;
  view.querySelectorAll("[data-oiso]").forEach(tr => tr.onclick = () => mkDetail(K, tr.dataset.oiso));
  view.querySelectorAll("[data-region]").forEach(b => b.onclick = () => { mkState.region = b.dataset.region; marketsPage(); });
  $("#w-sort").onchange = e => { mkState.sort = e.target.value; mkTable(K); };
  mkTable(K); mkRRG(K); mkFlowChart(K);
  if (mkState.sel) mkDetail(K, mkState.sel, false);
}

function mkRows(K) {
  const rows = K.countries.filter(r => mkState.region === "All" || r.region === mkState.region);
  const key = { score: r => -(r.score ?? -1e9), r1m: r => -((r.returns || {})["1M"] ?? -1e9), r1y: r => -((r.returns || {})["1Y"] ?? -1e9),
    f1m: r => -((r.flows || {})["1M"] ?? -1e18), f1mp: r => -((r.flows || {})["1M_pct"] ?? -1e9), country: r => r.country }[mkState.sort];
  return rows.slice().sort((a, b) => { const x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : 0; });
}

function mkTable(K) {
  const R = r => r.returns || {}, F = r => r.flows || {};
  $("#w-table").innerHTML = card("Returns and money flows", `<div class="tablewrap"><table><thead><tr><th>Country</th><th>Basis</th><th>Quadrant</th><th class="r">Score</th><th class="r">RSR</th><th class="r">RSM</th>
    <th class="r">1W</th><th class="r">1M</th><th class="r">3M</th><th class="r">YTD</th><th class="r">1Y</th><th class="r">Money 1W</th><th class="r">Money 1M</th><th class="r">% of fund</th><th class="r">Money 1Y</th></tr></thead><tbody>
    ${mkRows(K).map(r => `<tr class="click" style="cursor:pointer" data-iso="${esc(r.iso)}"><td><b>${esc(r.country)}</b><div class="tiny muted">${esc(r.region)} · ${esc(r.market)}</div></td><td>${basisPill(r)}<div class="tiny muted mono">${esc(r.basis === "exchange" ? ((r.official || {}).name || "").split(",")[0] : r.etf || "")}</div></td>
      <td>${r.quadrant ? pill(r.quadrant) : "—"}</td><td class="r num ${sign(r.score)}">${num(r.score)}</td><td class="r num">${num(r.rsr)}</td><td class="r num">${num(r.rsm)}</td>
      ${["1W", "1M", "3M", "YTD", "1Y"].map(k => `<td class="r num">${fr(R(r)[k])}</td>`).join("")}
      ${r.has_flows ? `<td class="r num">${usdM(F(r)["1W"])}</td><td class="r num">${usdM(F(r)["1M"])}</td><td class="r num">${fr(F(r)["1M_pct"])}</td><td class="r num">${usdM(F(r)["1Y"])}</td>`
        : `<td colspan="4" class="small muted">${r.etf ? "no daily fund data (not iShares)" : "no US-listed ETF"}</td>`}</tr>`).join("")}
    </tbody></table></div>`, "Returns in US$ (Exchange: official index at the BIS rate; ETF: dividends reinvested; Local only: local currency). Money = ETF shares created or redeemed x NAV; % of fund = last month's money / fund size. Click a row for detail.");
  $("#w-table").querySelectorAll("[data-iso]").forEach(tr => tr.onclick = () => mkDetail(K, tr.dataset.iso));
}

function mkRRG(K) {
  const pts = mkRows(K).filter(r => r.rsr != null && r.rsm != null);
  const qc = { LEAD: css("--ok"), WEAK: css("--amber"), IMPR: css("--brand2"), LAG: css("--red") };
  const all = K.countries.filter(r => r.rsr != null);
  const q95 = a => { const s = a.map(Math.abs).sort((x, y) => x - y); return s[Math.floor(s.length * .95)] || 10; };
  const nice = v => Math.ceil(v / 5) * 5;
  const tails = mkState.region !== "All";
  const span = (k, i) => tails ? Math.max(...pts.flatMap(p => [Math.abs(p[k]), ...(p.tail || []).map(t => Math.abs(t[i]))])) * 1.1     // trails must fit
    : q95(all.map(p => p[k])) * 1.15;
  const xr = nice(Math.max(5, span("rsr", 1))), yr = nice(Math.max(5, span("rsm", 2)));
  const clamp = (v, r) => Math.max(-r, Math.min(r, v));
  const quadLabel = (txt, x, y, align, color) => ({ type: "text", [align[0]]: x, [align[1]]: y, style: { text: txt, fill: color, font: "700 12px Inter", opacity: .75 } });
  const series = [{ type: "scatter", z: 3, data: pts.map(r => { const out = Math.abs(r.rsr) > xr || Math.abs(r.rsm) > yr;
      return { value: [clamp(r.rsr, xr), clamp(r.rsm, yr)], r, symbol: out ? "triangle" : "circle", symbolSize: 15,
        itemStyle: { color: qc[r.quadrant] || css("--na"), opacity: .85 } }; }),
    label: { show: true, formatter: p => p.data.r.country, position: "top", fontSize: 10.5, fontWeight: 600, color: css("--ink") }, labelLayout: { hideOverlap: !tails },
    markLine: { silent: true, symbol: "none", lineStyle: { color: css("--muted"), opacity: .45 }, data: [{ xAxis: 0 }, { yAxis: 0 }], label: { show: false } },
    markArea: { silent: true, data: [[{ coord: [0, 0], itemStyle: { color: "rgba(22,163,74,.06)" } }, { coord: [xr, yr] }],
      [{ coord: [0, 0], itemStyle: { color: "rgba(217,119,6,.06)" } }, { coord: [xr, -yr] }],
      [{ coord: [0, 0], itemStyle: { color: "rgba(59,111,224,.06)" } }, { coord: [-xr, yr] }],
      [{ coord: [0, 0], itemStyle: { color: "rgba(220,38,38,.06)" } }, { coord: [-xr, -yr] }]] } }];
  if (tails) pts.forEach(r => (r.tail || []).length && series.push({ type: "line", z: 2, silent: true, symbol: "circle", symbolSize: 4,
    data: [...r.tail.map(t => [clamp(t[1], xr), clamp(t[2], yr)]), [clamp(r.rsr, xr), clamp(r.rsm, yr)]],
    lineStyle: { width: 1.4, color: qc[r.quadrant] || css("--na"), opacity: .6 }, itemStyle: { color: qc[r.quadrant] || css("--na"), opacity: .6 } }));
  const c = mount("w-rrg", { legend: { show: false },
    tooltip: { trigger: "item", formatter: p => { const r = p.data && p.data.r; if (!r) return ""; const R = r.returns || {};
      return `<b>${esc(r.country)}</b> (${esc(r.etf)}) · ${label(r.quadrant)}<br>Score ${num(r.score)} · RSR ${num(r.rsr)} · RSM ${num(r.rsm)}<br>1M ${pctP((R["1M"] || 0) * 100, 1)} · 1Y ${pctP((R["1Y"] || 0) * 100, 1)} (US$)`; } },
    grid: { left: 78, right: 34, top: 34, bottom: 48 },
    graphic: [quadLabel("IMPROVING", 92, 42, ["left", "top"], css("--brand2")), quadLabel("LEADING", 46, 42, ["right", "top"], css("--ok")),
      quadLabel("LAGGING", 92, 60, ["left", "bottom"], css("--red")), quadLabel("WEAKENING", 46, 60, ["right", "bottom"], css("--amber"))],
    xAxis: axisStyle({ type: "value", min: -xr, max: xr, name: "RSR  (relative strength vs world, 6 months / 1 year)", nameLocation: "middle", nameGap: 26,
      axisLabel: { formatter: v => v.toFixed(0), color: css("--muted") } }),
    yAxis: axisStyle({ type: "value", min: -yr, max: yr, name: "RSM  (relative momentum, 1 month / 5 days)", nameLocation: "middle", nameGap: 50,
      axisLabel: { formatter: v => v.toFixed(0), color: css("--muted") } }),
    series });
  if (c) c.on("click", p => { if (p.data && p.data.r) mkDetail(K, p.data.r.iso); });
}

function mkFlowChart(K) {
  const rows = mkRows(K).filter(r => r.flows && r.flows["1M"] != null).sort((a, b) => a.flows["1M"] - b.flows["1M"]);
  mount("w-flow", { grid: { left: 110, right: 30, top: 10, bottom: 24 }, legend: { show: false },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, formatter: p => `<b>${esc(p[0].name)}</b><br>${usdM(p[0].value).replace(/<[^>]+>/g, "")} (${pctP((rows[p[0].dataIndex].flows["1M_pct"] || 0) * 100, 1)} of fund)` },
    xAxis: axisStyle({ type: "value", axisLabel: { formatter: v => (v / 1e9).toFixed(1) + " bn", color: css("--muted") } }),
    yAxis: axisStyle({ type: "category", data: rows.map(r => r.country), axisLabel: { fontSize: 10, color: css("--muted") } }),
    series: [{ type: "bar", data: rows.map(r => ({ value: r.flows["1M"], itemStyle: { color: r.flows["1M"] >= 0 ? css("--ok") : css("--red") } })) }] });
}

function mkDetail(K, iso, scroll = true) {
  const r = K.countries.find(x => x.iso === iso); if (!r) return;
  mkState.sel = iso;
  const F = r.flows || {};
  $("#w-detail").innerHTML = `<div class="grid g2" style="margin-top:16px">
    ${card(`${esc(r.country)} · ${esc(r.etf)}`, `<div class="spread"><div>${r.quadrant ? pill(r.quadrant) : ""} <span class="num ${sign(r.score)}">Score ${num(r.score)}</span></div>
      <div class="small muted">${esc(r.region)} · ${esc(r.market)} · as of ${esc(r.as_of || "")}</div></div>${chartBox("w-px", "short")}
      <div class="explain">${r.local_only ? "Official index in local currency" : r.basis === "exchange" ? "Official index in US$" : "ETF price in US$ (dividends reinvested)"}, 1 year. Returns: ${["1M", "3M", "YTD", "1Y"].map(k => `${k} ${fr((r.returns || {})[k])}`).join(" · ")}</div>
      ${r.official ? `<div class="small" style="margin-top:8px"><b>${esc(r.official.name)}</b>: ${num(r.official.last)} ${esc(r.official.currency)} on ${esc(r.official.as_of)} ·
        in local currency 1M ${fr(r.official.returns_local["1M"])} · 1Y ${fr(r.official.returns_local["1Y"])}${r.official.why_not_used ? `<div class="tiny muted">${esc(r.official.why_not_used)}</div>` : ""}</div>` : ""}`)}
    ${r.official_flows ? card(`Official foreign flows · ${esc(r.official_flows.source)}`, chartBox("w-of", "short") +
      `<div class="explain">Latest ${esc(r.official_flows.as_of)}: ${money(r.official_flows.last, r.official_flows.unit)} · 3 months ${money(r.official_flows["3M"], r.official_flows.unit)} · 1 year ${money(r.official_flows["1Y"], r.official_flows.unit)}
      ${r.official_flows.daily ? ` · last day (${esc(r.official_flows.daily.as_of)}) ${usdM(r.official_flows.daily.last)} · last 20 days ${usdM(r.official_flows.daily["20d"])}` : ""}</div>`) : ""}
    ${card("Money in / out each week (1 year)", r.has_flows && F.weekly && F.weekly.length ? chartBox("w-wk", "short") +
      `<div class="explain">Fund size $${F.aum_usd ? (F.aum_usd / 1e9).toFixed(2) : "—"} bn · 1M ${usdM(F["1M"])} · 3M ${usdM(F["3M"])} · 1Y ${usdM(F["1Y"])} · as of ${esc(F.as_of || "")}</div>`
      : `<div class="small muted">${r.etf ? `No daily shares data published for ${esc(r.etf)} in machine-readable form (not an iShares fund).` : "No US-listed ETF for this country."}</div>`)}
  </div>`;
  if (r.history) mount("w-px", { grid: { left: 48, right: 12, top: 10, bottom: 24 }, legend: { show: false }, xAxis: axisStyle({ type: "time" }),
    yAxis: axisStyle({ type: "value", scale: true }), series: [{ type: "line", data: r.history, symbol: "none", color: css("--brand2"), lineStyle: { width: 2 } }] });
  if (F.weekly && F.weekly.length) mount("w-wk", { grid: { left: 56, right: 12, top: 10, bottom: 24 }, legend: { show: false }, xAxis: axisStyle({ type: "time" }),
    yAxis: axisStyle({ type: "value", axisLabel: { formatter: v => (v / 1e6).toFixed(0) + " m", color: css("--muted") } }),
    series: [{ type: "bar", data: F.weekly.map(w => ({ value: w, itemStyle: { color: w[1] >= 0 ? css("--ok") : css("--red") } })) }] });
  const O = r.official_flows;
  if (O && O.history.length) mount("w-of", { grid: { left: 56, right: 12, top: 10, bottom: 24 }, legend: { show: false }, xAxis: axisStyle({ type: "time" }),
    yAxis: axisStyle({ type: "value", axisLabel: { formatter: v => (v / 1e9).toFixed(1) + " bn", color: css("--muted") } }),
    series: [{ type: "bar", data: O.history.map(w => ({ value: w, itemStyle: { color: w[1] >= 0 ? css("--ok") : css("--red") } })) }] });
  if (scroll) $("#w-detail").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ------------------------------------------------------------------ FLOWS & MACRO
async function flowsPage() {
  const [d] = await Promise.all([MACRO || getJSON("data/sgc/macro.json"), loadECharts()]); MACRO = d;
  const last = d.lights[d.lights.length - 1] || {};
  const P = d.stress;
  const st = k => { const v = last["light_" + k]; return isNA(v) ? pill("No data") : v ? pill("ON") : pill("OFF"); };
  view.innerHTML = `
  <div class="small muted" style="margin-bottom:10px">Market stress readings, week of ${esc(last.week || d.as_of || "")}. ${(last.lights_on_frac != null) ? `${Math.round(last.lights_on_frac * 6)} of 6 lights on.` : ""}</div>
  ${card("FII net selling (4.1)", chartBox("f-fii", "tall"), `20-day sum of FII net cash flow (line) vs the heaviest-20% line of the last 3 years (dashed). Light ON when the sum is below that line. Now: ${st("fii")}. NSE provisional where captured, CDSL (moved to trade date) before.`)}
  <div class="grid g2" style="margin-top:16px">
    ${card("USD/INR " + st("usd"), chartBox("f-usd", "short"), `ON when the dollar rises more than ${(P.usdinr_up * 100).toFixed(0)}% over 63 trading days (ECB reference rate)`)}
    ${card("US 10-year yield " + st("yield"), chartBox("f-yld", "short"), `ON when the yield rises more than ${P.yield_up_bp} bp over 63 NSE trading days (US Treasury)`)}
    ${card("Brent spot, USD " + st("brent"), chartBox("f-brent", "short"), `ON when Brent rises more than ${(P.brent_up * 100).toFixed(0)}% over 63 trading days (TradingView THINKMARKETS:BRENT)`)}
    ${card("India VIX " + st("vix"), chartBox("f-vix", "short"), `ON above ${P.vix_level}, or in its highest 20% of the last 252 days`)}
  </div>`;
  const F = d.fii;
  mount("f-fii", { xAxis: axisStyle({ type: "time" }), yAxis: axisStyle({ type: "value", axisLabel: { formatter: v => (v / 1000).toFixed(0) + "k cr", color: css("--muted") } }),
    dataZoom: [{ type: "inside" }],
    series: [{ name: "Daily net", type: "bar", data: F.daily, itemStyle: { color: p => (p.value[1] >= 0 ? "rgba(22,163,74,.5)" : "rgba(220,38,38,.45)") } },
      { name: "20-day sum", type: "line", data: F.sum20, symbol: "none", color: css("--brand2"), lineStyle: { width: 2.5 } },
      { name: "Heaviest 20% (3y)", type: "line", data: F.p20, symbol: "none", color: css("--red"), lineStyle: { type: "dashed" } }] });
  const M = d.macro;
  const small = (id, data, color, fmt) => mount(id, { grid: { left: 52, right: 16, top: 12, bottom: 26 }, xAxis: axisStyle({ type: "time" }),
    yAxis: axisStyle({ type: "value", scale: true, axisLabel: { formatter: fmt, color: css("--muted") } }), legend: { show: false },
    series: [{ type: "line", data, symbol: "none", color, lineStyle: { width: 2 }, areaStyle: { opacity: .06 } }] });
  small("f-usd", M.usdinr, css("--brand2")); small("f-yld", M.us10y, css("--accent"), "{value}%"); small("f-brent", M.brent, css("--amber")); small("f-vix", M.vix, css("--red"));
}

