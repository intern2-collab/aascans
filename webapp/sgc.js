/* ETF scan and stock rotation pages, from the SGC Risk Desk's data (market-wide readings only: no fund holdings,
   weights or trades are copied). The rotation code below is the SGC site's rrg.js. */
"use strict";

// ------------------------------------------------------------------ ETF scan
const ES = { state: "ALL", q: "" };
const ES_STATES = ["ALL", "CORE_LEAD", "STEADY_LEAD", "EMERGING_IMPR", "DISTRIBUTION", "WEAK_WATCH", "LAG_EXIT", "STAGE_4"];
async function etfScanPage() {
  const [d] = await Promise.all([getJSON("data/sgc/scan.json"), loadECharts()]);
  const rows = d.rows;
  view.innerHTML = `
  <div class="note">Weekly scan of ${rows.length} representative Indian ETFs against the Nifty 500, weekly close of <b>${esc(d.as_of)}</b>.
    Quadrant from relative strength (RSR: 6 months / 1 year) and momentum (RSM: 1 month / 5 days); Score = 0.5 × RSR + RSM; stage from the 30-week average.</div>
  ${card("Relative rotation", chartBox("s-rrg", "tall"), "Each bubble is one ETF. Bubble size = |Score|; triangles sit beyond the axis range (hover for the value). Click to open the ETF.")}
  <div class="section-title">All ${rows.length} scanned ETFs</div>
  <div class="controls"><div class="tabs-row" id="s-tabs">${ES_STATES.map(s => `<button class="btn small" data-s="${s}">${label(s)}</button>`).join("")}</div>
    <input id="s-q" placeholder="Search symbol…" style="margin-left:auto;width:200px" value="${esc(ES.q)}"></div>
  <div class="box tablewrap"><table><thead><tr><th>ETF</th><th>Quadrant</th><th class="r">Score</th><th class="r">RSR</th><th class="r">RSM</th><th class="r">M1</th>
    <th class="r">M6</th><th class="r">Y1</th><th>Stage</th><th>State</th><th>Entry check</th></tr></thead><tbody id="s-body"></tbody></table></div>`;
  const draw = () => {
    document.querySelectorAll("#s-tabs button").forEach(b => b.classList.toggle("on", b.dataset.s === ES.state));
    const q = ES.q.toUpperCase();
    const list = rows.filter(r => (ES.state === "ALL" || r.state === ES.state) && (!q || r.symbol.includes(q) || (r.index || "").toUpperCase().includes(q)))
      .sort((a, b) => (isNA(b.score) || b.score == null ? -99 : b.score) - (isNA(a.score) || a.score == null ? -99 : a.score));
    const shown = isGuest() ? list.slice(0, PREVIEW.rows) : list;
    $("#s-body").innerHTML = (isGuest() && list.length > shown.length ? `<tr><td colspan="20" class="small">Showing ${shown.length} of ${list.length} ETFs. <a href="#/login"><b>Sign in to get full access</b></a></td></tr>` : "") + shown.map(r => `<tr class="click" data-go="${esc(r.symbol)}"><td><b>${esc(r.symbol)}</b><div class="tiny muted">${esc(r.index || "")}</div></td>
      <td>${pill(r.quadrant)}</td><td class="r num ${sign(r.score)}">${num(r.score)}</td><td class="r num">${num(r.rsr)}</td><td class="r num">${num(r.rsm)}</td>
      <td class="r num ${sign(r.m1)}">${pctP(r.m1, 1)}</td><td class="r num ${sign(r.m6)}">${pctP(r.m6, 1)}</td><td class="r num ${sign(r.y1)}">${pctP(r.y1, 1)}</td>
      <td><span class="chip">${esc(label(isNA(r.stage) || r.stage == null ? "—" : r.stage))}</span></td><td>${pill(r.state)}</td>
      <td title="${esc(r.buy_fails || "")}">${r.buy_ok ? pill("ok") : `<span class="small muted">${esc((r.buy_fails || "").split(";")[0])}</span>`}</td></tr>`).join("");
    document.querySelectorAll("#s-body [data-go]").forEach(tr => tr.onclick = () => location.hash = "#/etf/" + tr.dataset.go);
  };
  document.querySelectorAll("#s-tabs button").forEach(b => b.onclick = () => { ES.state = b.dataset.s; draw(); });
  $("#s-q").oninput = debounce(e => { ES.q = e.target.value.trim(); draw(); }, 120);
  draw();
  const ok = v => v != null && !isNA(v);
  const pts = rows.filter(r => ok(r.rsr) && ok(r.rsm));
  const qc = { LEAD: css("--ok"), WEAK: css("--amber"), IMPR: css("--brand2"), LAG: css("--red") };
  const q95 = a => { const s = a.map(Math.abs).sort((x, y) => x - y); return s[Math.floor(s.length * .95)] || 10; };
  const nice = v => Math.ceil(v / 5) * 5;
  const xr = nice(Math.max(5, q95(pts.map(p => p.rsr)) * 1.2)), yr = nice(Math.max(5, q95(pts.map(p => p.rsm)) * 1.2));
  const clamp = (v, r) => Math.max(-r, Math.min(r, v));
  const ql = (txt, x, y, al, color) => ({ type: "text", [al[0]]: x, [al[1]]: y, style: { text: txt, fill: color, font: "700 12px Inter", opacity: .75 } });
  const c = mount("s-rrg", { tooltip: { trigger: "item", formatter: p => { const r = p.data.r; return `<b>${esc(r.symbol)}</b> · ${label(r.state)}<br>Score ${num(r.score)} · RSR ${num(r.rsr)} · RSM ${num(r.rsm)}<br>M1 ${pctP(r.m1, 1)} · Y1 ${pctP(r.y1, 1)} · stage ${label(r.stage)}`; } },
    grid: { left: 78, right: 34, top: 34, bottom: 48 },
    graphic: [ql("IMPROVING", 92, 42, ["left", "top"], css("--brand2")), ql("LEADING", 46, 42, ["right", "top"], css("--ok")),
      ql("LAGGING", 92, 60, ["left", "bottom"], css("--red")), ql("WEAKENING", 46, 60, ["right", "bottom"], css("--amber"))],
    xAxis: axisStyle({ type: "value", min: -xr, max: xr, name: "RSR  (relative strength, 6 months / 1 year)", nameLocation: "middle", nameGap: 26, axisLabel: { formatter: v => v.toFixed(0), color: css("--muted") } }),
    yAxis: axisStyle({ type: "value", min: -yr, max: yr, name: "RSM  (relative momentum, 1 month / 5 days)", nameLocation: "middle", nameGap: 50, axisLabel: { formatter: v => v.toFixed(0), color: css("--muted") } }),
    series: [{ type: "scatter", data: pts.map(r => { const out = Math.abs(r.rsr) > xr || Math.abs(r.rsm) > yr;
        return { value: [clamp(r.rsr, xr), clamp(r.rsm, yr)], r, symbol: out ? "triangle" : "circle",
          symbolSize: Math.max(9, Math.min(30, 9 + Math.abs(ok(r.score) ? r.score : 0) * 0.9)), itemStyle: { color: qc[r.quadrant] || css("--na"), opacity: .75 } }; }),
      label: { show: true, formatter: p => p.data.r.symbol, position: "top", fontSize: 10, color: css("--muted") }, labelLayout: { hideOverlap: true },
      markLine: { silent: true, symbol: "none", lineStyle: { color: css("--muted"), opacity: .45 }, data: [{ xAxis: 0 }, { yAxis: 0 }], label: { show: false } },
      markArea: { silent: true, data: [[{ coord: [0, 0], itemStyle: { color: "rgba(40,199,133,.06)" } }, { coord: [xr, yr] }],
        [{ coord: [0, 0], itemStyle: { color: "rgba(251,191,36,.06)" } }, { coord: [xr, -yr] }],
        [{ coord: [0, 0], itemStyle: { color: "rgba(93,140,255,.06)" } }, { coord: [-xr, yr] }],
        [{ coord: [0, 0], itemStyle: { color: "rgba(255,95,95,.06)" } }, { coord: [-xr, -yr] }]] } }] });
  if (c) c.on("click", p => { if (p.data && p.data.r) location.hash = "#/etf/" + p.data.r.symbol; });
}

async function etfPage(sym) {
  const [d, e] = await Promise.all([getJSON("data/sgc/scan.json"), getJSON(`data/sgc/etf/${encodeURIComponent(sym)}.json`), loadECharts()]);
  const W = e.weekly || [], last = W[W.length - 1] || {};
  view.innerHTML = `
  <div class="controls"><a class="btn small" href="#/etf-scan">← ETF scan</a><b style="font-size:18px">${esc(sym)}</b><span class="muted">${esc(e.index || "")} · ${esc(e.category || "")}</span>
    ${e.measures_from && e.measures_from !== "ETF" ? `<span class="chip">measured on ${esc(e.measures_from)}</span>` : ""}</div>
  <div class="grid g4" style="margin-bottom:14px">
    ${card("State", `<div class="mid">${pill(last.state)}</div><div class="explain">Week of ${esc(last.week || "")}</div>`)}
    ${card("Quadrant & Score", `<div class="mid">${pill(last.quadrant)} <span class="num ${sign(last.score)}">${num(last.score)}</span></div><div class="explain">RSR ${num(last.rsr)} · RSM ${num(last.rsm)}</div>`)}
    ${card("Stage", `<div class="mid">${esc(label(last.stage))}</div><div class="explain">Confirmed: ${esc(label(last.stage_confirmed))}</div>`)}
    ${card("Returns", `<div class="mid num ${sign(last.m1)}">M1 ${pctP(last.m1, 1)}</div><div class="explain">Y1 ${pctP(last.y1, 1)}</div>`)}
  </div>
  ${card("Price, 30-week average and stage", chartBox("e-px", "tall"), "Weekly close (line), 30-week average (dashed); background = stage (green S2, light green S1→S2, grey S1 base, amber S3, red S4)")}
  <div style="height:14px"></div>
  ${card("Score by week", chartBox("e-score"), "Score = 0.5 × RSR + RSM")}`;
  const stageCol = { S2strong: "rgba(40,199,133,.18)", S2: "rgba(40,199,133,.12)", S1toS2: "rgba(40,199,133,.06)", S1base: "rgba(148,163,184,.10)", S3: "rgba(251,191,36,.14)", S4: "rgba(255,95,95,.14)" };
  const areas = W.map((w, i) => [{ xAxis: w.week, itemStyle: { color: stageCol[w.stage] || "transparent" } }, { xAxis: (W[i + 1] || w).week }]);
  mount("e-px", { xAxis: axisStyle({ type: "time" }), yAxis: axisStyle({ type: "value", scale: true }), dataZoom: [{ type: "inside" }],
    series: [{ name: "Weekly close", type: "line", data: W.map(w => [w.week, w.close]), symbol: "none", color: css("--brand2"), lineStyle: { width: 2.5 }, markArea: { silent: true, data: areas } },
      { name: "30-week average", type: "line", data: W.map(w => [w.week, w.sma30w]), symbol: "none", color: css("--amber"), lineStyle: { type: "dashed" } }] });
  mount("e-score", { xAxis: axisStyle({ type: "time" }), yAxis: axisStyle({ type: "value" }),
    series: [{ name: "Score", type: "bar", data: W.map(w => [w.week, isNA(w.score) ? null : w.score]), itemStyle: { color: p => (p.value[1] >= 0 ? css("--ok") : css("--red")) } }] });
}

// ------------------------------------------------------------------ stock rotation (SGC rrg.js)


const rgTables = {};
const rgState = { in: { list: "N500", group: null, all: false, pins: [], q: "", quad: "", sort: "sc", dir: -1, limit: 100, trails: false },
  us: { tab: "us", list: "SP500", group: null, all: false, pins: [], q: "", quad: "", sort: "sc", dir: -1, limit: 100, trails: false },
  etf: { list: "", group: null, all: false, pins: [], q: "", quad: "", sort: "sc", dir: -1, limit: 100, trails: false } };
const RG_TOP = 25;
const rgQC = () => ({ LEAD: css("--ok"), WEAK: css("--amber"), IMPR: css("--brand2"), LAG: css("--red") });
const rgQuad = (x, y) => x > 0 ? (y > 0 ? "LEAD" : "WEAK") : (y > 0 ? "IMPR" : "LAG");
const rgMed = a => { const s = a.filter(v => v != null).sort((p, q) => p - q); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

async function rgLoad(key) {
  if (!rgTables[key]) {
    try { rgTables[key] = await api(`/api/rrg/${key}`); } catch (e) { if (e.locked) return { error: e.message, locked: true }; rgTables[key] = { error: String(e) }; }
  }
  return rgTables[key];
}

async function rotationInPage() { await rgPage("in", "India: every NSE stock against the Nifty 500"); }
async function rotationUsPage() {
  const S = rgState.us;
  await rgPage(S.tab, S.tab === "etf" ? "United States: every US-listed ETF against the S&P 500" : "United States: Russell 3000 and S&P 500 stocks against the S&P 500");
}

// names of the chosen list (Nifty 50 / 500 / all; S&P 500 / Russell 3000; ETFs)
function rgUniverse(T, S) { return T.rows.filter(r => !S.list || (r.u || []).includes(S.list)); }

function rgGroups(rows, S) {
  const by = {};
  rows.forEach(r => (by[r.g] = by[r.g] || []).push(r));
  return Object.entries(by).map(([g, rs]) => {
    const drawn = rs.filter(r => S.all || r.c);
    const base = drawn.length ? drawn : rs;
    const nT = Math.max(0, ...base.map(r => (r.t || []).length));
    const tail = [...Array(nT).keys()].map(i => { const ps = base.map(r => (r.t || [])[i]).filter(Boolean); return ps.length ? [rgMed(ps.map(p => p[0])), rgMed(ps.map(p => p[1]))] : null; });
    const x = rgMed(base.map(r => r.x)), y = rgMed(base.map(r => r.y));
    const cnt = q => rs.filter(r => r.q === q).length;
    return { g, n: rs.length, drawn: drawn.length, x, y, q: rgQuad(x, y), tail, LEAD: cnt("LEAD"), IMPR: cnt("IMPR"), WEAK: cnt("WEAK"), LAG: cnt("LAG") };
  }).sort((a, b) => b.n - a.n);
}

async function rgPage(key, heading) {
  view.innerHTML = `<div class="muted">Loading the rotation table…</div>`;
  await loadECharts();
  disposeCharts();
  const T = await rgLoad(key), S = rgState[key];
  const tabs = key === "in" ? "" : `<div style="margin-bottom:12px">${[["us", "US stocks"], ["etf", "US ETFs"]].map(([k, t]) =>
    `<button class="btn ${rgState.us.tab === k ? "primary" : ""}" data-rgtab="${k}">${t}</button>`).join(" ")}</div>`;
  if (T && T.locked) { view.innerHTML = tabs + lockCard(T.error); return; }
  if (!T || T.error) {
    view.innerHTML = `${tabs}<div class="note warn">${esc((T && T.error) || "Not built yet")}. The table is built by the next run (the first fill of a year's prices for every name is spread over a few runs).</div>`;
    rgWireTabs();
    return;
  }
  const U = rgUniverse(T, S);
  const n = q => U.filter(r => r.q === q).length;
  const lists = Object.entries(T.lists || {});
  const pv = LOCKED_TOTAL[`data/sgc/rrg_${key}.json`];
  view.innerHTML = `${tabs}${pv ? `<div class="note warn">Free preview: the sector view below covers all ${pv.toLocaleString("en-IN")} stocks.
    The companies in each sector are for members. <a href="#/login"><b>Sign in to get full access</b></a> (free).</div>` : ""}
  <div class="note">${esc(T.note)}${T.history_missing ? ` <b>Still loading: ${T.history_missing} ${key === "in" ? "sessions" : "tickers"} of price history - the next run adds them.</b>` : ""}</div>
  <div class="grid g4">
    ${card("Names placed", `<div class="big num">${U.length.toLocaleString("en-IN")}</div><div class="explain">of ${T.listed.toLocaleString("en-IN")} listed in all (${(T.no_history || 0).toLocaleString("en-IN")} without a year of prices) · prices to ${esc(T.prices_to)}</div>`)}
    ${card("By quadrant", `<div class="mid">${pill("LEAD")} ${n("LEAD")} &nbsp;${pill("IMPR")} ${n("IMPR")}</div><div class="mid" style="margin-top:6px">${pill("WEAK")} ${n("WEAK")} &nbsp;${pill("LAG")} ${n("LAG")}</div>`)}
    ${card("Leading or improving", `<div class="big num">${U.length ? pctF((n("LEAD") + n("IMPR")) / U.length, 0) : "—"}</div><div class="explain">share of names with rising relative momentum (RSM above 0)</div>`)}
    ${card("Benchmark", `<div class="mid">${esc(T.bench)}</div><div class="explain">Weekly points: ${esc(T.tail_dates[0] || "")} to ${esc(T.as_of)}</div>`)}
  </div>
  <div class="spread" style="margin:18px 0 8px;flex-wrap:wrap;gap:8px">
    <div>${lists.length > 1 ? lists.map(([k, t]) => `<button class="btn small ${S.list === k ? "primary" : ""}" data-rglist="${esc(k)}">${esc(t)}</button>`).join(" ") : ""}</div>
    <div class="small" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <span style="position:relative"><input id="rg-find" placeholder="Pin a name (symbol or name)" style="width:220px" autocomplete="off"><div id="rg-sugg" class="card" style="position:absolute;z-index:20;left:0;top:30px;padding:4px;min-width:260px;display:none"></div></span>
      <label><input type="checkbox" id="rg-trails" ${S.trails ? "checked" : ""}> trails</label>
      <label><input type="checkbox" id="rg-all" ${S.all ? "checked" : ""}> ${key === "etf" ? "include thinly traded and leveraged / inverse" : "include thinly traded" + (key === "in" ? " and SME" : "")}</label></div></div>
  <div id="rg-pins" class="small" style="margin-bottom:8px"></div>
  ${card(`<span id="rg-crumb"></span>`, chartBox("rg-chart", "tall"), `<span id="rg-sub"></span>`)}
  <div class="grid g4" id="rg-moves" style="margin-top:16px"></div>
  <div id="rg-groups" style="margin-top:16px"></div>
  <div id="rg-table" style="margin-top:16px"></div>`;
  rgWireTabs();
  view.querySelectorAll("[data-rglist]").forEach(b => b.onclick = () => { S.list = b.dataset.rglist; S.group = null; rgPage(key, heading); });
  $("#rg-all").onchange = e => { S.all = e.target.checked; rgDraw(key); };
  $("#rg-trails").onchange = e => { S.trails = e.target.checked; rgDraw(key); };
  const box = $("#rg-find"), sg = $("#rg-sugg");
  if (rgGuest(key)) { box.disabled = true; box.placeholder = "Finding a company: members only"; }
  box.oninput = () => {
    const q = box.value.trim().toLowerCase();
    if (q.length < 1) { sg.style.display = "none"; return; }
    const hit = T.rows.filter(r => r.s.toLowerCase().startsWith(q) || r.n.toLowerCase().includes(q))
      .sort((a, b) => (b.s.toLowerCase() === q) - (a.s.toLowerCase() === q) || (b.z || 0) - (a.z || 0)).slice(0, 8);
    sg.innerHTML = hit.map(r => `<div class="click small" style="cursor:pointer;padding:4px 6px" data-pin="${esc(r.s)}"><b>${esc(r.s)}</b> <span class="muted">${esc(r.n)}</span> ${pill(r.q)}</div>`).join("") || `<div class="small muted" style="padding:4px 6px">No match</div>`;
    sg.style.display = "block";
    sg.querySelectorAll("[data-pin]").forEach(d => d.onclick = () => { rgPin(key, d.dataset.pin); box.value = ""; sg.style.display = "none"; });
  };
  box.onkeydown = e => { if (e.key === "Enter") { const f = sg.querySelector("[data-pin]"); if (f) f.click(); } };
  rgDraw(key);
}

function rgWireTabs() {
  view.querySelectorAll("[data-rgtab]").forEach(b => b.onclick = () => { rgState.us.tab = b.dataset.rgtab; rotationUsPage(); });
}

function rgPin(key, sym) {
  const S = rgState[key];
  if (!S.pins.includes(sym)) S.pins.push(sym);
  rgDraw(key);
}

const rgGuest = key => !!LOCKED_TOTAL[`data/sgc/rrg_${key}.json`];      // a guest's copy: numbers without names
const RG_LOCK = "The companies in each sector are for members. Sign in to get full access (free).";
function rgDraw(key) {
  const T = rgTables[key], S = rgState[key];
  if (rgGuest(key)) { S.group = null; S.pins = []; }
  const U = rgUniverse(T, S);
  const G = rgGroups(U, S);
  const inGroup = S.group ? U.filter(r => r.g === S.group) : U;
  const pins = S.pins.map(p => T.rows.find(r => r.s === p)).filter(Boolean);
  $("#rg-pins").innerHTML = pins.length ? `Pinned: ${pins.map(r => `<span class="pill" style="margin-right:4px">${esc(r.s)} <a href="javascript:void 0" data-unpin="${esc(r.s)}" title="Remove">×</a></span>`).join("")}` : "";
  $("#rg-pins").querySelectorAll("[data-unpin]").forEach(a => a.onclick = () => { S.pins = S.pins.filter(p => p !== a.dataset.unpin); rgDraw(key); });
  const listName = (T.lists || {})[S.list] || "";
  $("#rg-crumb").innerHTML = S.group
    ? `<a href="javascript:void 0" id="rg-up">All ${key === "etf" ? "groups" : "sectors"}</a> › ${esc(S.group)} <span class="muted small">(${inGroup.length} names)</span>`
    : `${key === "etf" ? "ETF groups" : "Sectors"}${listName ? " · " + esc(listName) : ""} - each bubble is the median of its names`;
  const up = $("#rg-up");
  if (up) up.onclick = () => { S.group = null; rgDraw(key); };
  $("#rg-sub").textContent = S.group
    ? `The ${RG_TOP} largest names are labelled (${T.size_label.toLowerCase()}); the rest are faint dots - hover for the name, click to pin it. Pinned names keep their 6-week trail.`
    : `Bubble size = number of names. Trails = the sector median over the last 6 Fridays. Click a bubble to see its names.`;
  rgChart(key, G, inGroup, pins);
  rgGroupTable(key, G);
  if (rgGuest(key)) {
    $("#rg-sub").textContent = "Bubble size = number of names. Trails = the sector median over the last 6 Fridays.";
    $("#rg-moves").innerHTML = ""; $("#rg-table").innerHTML = lockCard(RG_LOCK, true); return;
  }
  rgMoves(key, inGroup);
  rgTable(key, inGroup);
}

function rgChart(key, G, rows, pins) {
  const T = rgTables[key], S = rgState[key], qc = rgQC();
  const drawn = S.group ? rows.filter(r => S.all || r.c) : [];
  const top = drawn.slice().sort((a, b) => (b.z || 0) - (a.z || 0)).slice(0, RG_TOP);
  const topSet = new Set(top.map(r => r.s));
  const pts = S.group ? drawn : G;
  const q95 = a => { const s = a.filter(v => v != null).map(Math.abs).sort((x, y) => x - y); return s[Math.floor(s.length * .95)] || 10; };
  const nice = v => Math.ceil(v / 5) * 5;
  const trailPts = (S.group ? [] : (S.trails ? G : [])).flatMap(g => g.tail.filter(Boolean));
  const xr = nice(Math.max(5, q95([...pts.map(p => p.x), ...pins.map(p => p.x), ...trailPts.map(t => t[0])]) * 1.15));
  const yr = nice(Math.max(5, q95([...pts.map(p => p.y), ...pins.map(p => p.y), ...trailPts.map(t => t[1])]) * 1.15));
  const clamp = (v, r) => Math.max(-r, Math.min(r, v));
  const at = (x, y) => [clamp(x, xr), clamp(y, yr)];
  const out = (x, y) => Math.abs(x) > xr || Math.abs(y) > yr;
  const series = [];
  const bg = { type: "scatter", data: [], silent: true,
    markLine: { silent: true, symbol: "none", lineStyle: { color: css("--muted"), opacity: .45 }, data: [{ xAxis: 0 }, { yAxis: 0 }], label: { show: false } },
    markArea: { silent: true, data: [[{ coord: [0, 0], itemStyle: { color: "rgba(22,163,74,.06)" } }, { coord: [xr, yr] }],
      [{ coord: [0, 0], itemStyle: { color: "rgba(217,119,6,.06)" } }, { coord: [xr, -yr] }],
      [{ coord: [0, 0], itemStyle: { color: "rgba(59,111,224,.06)" } }, { coord: [-xr, yr] }],
      [{ coord: [0, 0], itemStyle: { color: "rgba(220,38,38,.06)" } }, { coord: [-xr, -yr] }]] } };
  series.push(bg);
  const trail = (tail, x, y, color, w = 1.4) => series.push({ type: "line", z: 2, silent: true, symbol: "circle", symbolSize: 4,
    data: [...tail.filter(Boolean).map(t => at(t[0], t[1])), at(x, y)], lineStyle: { width: w, color, opacity: .55 }, itemStyle: { color, opacity: .55 } });
  if (!S.group) {
    const maxN = Math.max(...G.map(g => g.n));
    if (S.trails) G.forEach(g => trail(g.tail, g.x, g.y, qc[g.q]));
    series.push({ type: "scatter", z: 4, data: G.filter(g => g.x != null && (S.all || g.drawn)).map(g => ({ value: at(g.x, g.y), g, symbol: out(g.x, g.y) ? "triangle" : "circle",
      symbolSize: 12 + 26 * Math.sqrt(g.n / maxN), itemStyle: { color: qc[g.q], opacity: .8 } })),
      label: { show: true, formatter: p => p.data.g.g, position: "top", fontSize: 11, fontWeight: 600, color: css("--ink") }, labelLayout: { hideOverlap: true } });
  } else {
    const rest = drawn.filter(r => !topSet.has(r.s));
    series.push({ type: "scatter", z: 3, data: rest.map(r => ({ value: at(r.x, r.y), r, symbolSize: 6, itemStyle: { color: qc[r.q], opacity: .3 } })) });
    if (S.trails) top.slice(0, 10).forEach(r => trail(r.t || [], r.x, r.y, qc[r.q], 1));
    series.push({ type: "scatter", z: 4, data: top.map(r => ({ value: at(r.x, r.y), r, symbol: out(r.x, r.y) ? "triangle" : "circle", symbolSize: 13, itemStyle: { color: qc[r.q], opacity: .9 } })),
      label: { show: true, formatter: p => p.data.r.s, position: "top", fontSize: 10.5, fontWeight: 600, color: css("--ink") }, labelLayout: { hideOverlap: true } });
  }
  pins.forEach(r => trail(r.t || [], r.x, r.y, css("--ink"), 2));
  if (pins.length) series.push({ type: "scatter", z: 6, data: pins.map(r => ({ value: at(r.x, r.y), r, symbol: "diamond", symbolSize: 16,
    itemStyle: { color: qc[r.q], borderColor: css("--ink"), borderWidth: 2 } })),
    label: { show: true, formatter: p => p.data.r.s, position: "right", fontSize: 12, fontWeight: 700, color: css("--ink") } });
  const quadLabel = (txt, x, y, align, color) => ({ type: "text", [align[0]]: x, [align[1]]: y, style: { text: txt, fill: color, font: "700 12px Inter", opacity: .75 } });
  const prev = echarts.getInstanceByDom(document.getElementById("rg-chart"));
  if (prev) prev.dispose();                                    // a fresh chart: options and click handlers do not pile up
  const c = mount("rg-chart", { legend: { show: false }, animation: false,
    tooltip: { trigger: "item", formatter: p => {
      const d = p.data || {};
      if (d.g) { const g = d.g; return `<b>${esc(g.g)}</b> · ${g.n} names (${g.drawn} drawn)<br>Median RSR ${num(g.x)} · RSM ${num(g.y)}<br>${label("LEAD")} ${g.LEAD} · ${label("IMPR")} ${g.IMPR} · ${label("WEAK")} ${g.WEAK} · ${label("LAG")} ${g.LAG}<br><i>Click to see its names</i>`; }
      if (d.r) { const r = d.r; return `<b>${esc(r.s)}</b> ${esc(r.n)}<br>${esc(r.g)} · ${label(r.q)}<br>Score ${num(r.sc)} · RSR ${num(r.x)} · RSM ${num(r.y)}<br>1M ${pctP(r.r1m, 1)} · 1Y ${pctP(r.r1y, 1)}`; }
      return ""; } },
    grid: { left: 78, right: 34, top: 34, bottom: 48 },
    graphic: [quadLabel("IMPROVING", 92, 42, ["left", "top"], css("--brand2")), quadLabel("LEADING", 46, 42, ["right", "top"], css("--ok")),
      quadLabel("LAGGING", 92, 60, ["left", "bottom"], css("--red")), quadLabel("WEAKENING", 46, 60, ["right", "bottom"], css("--amber"))],
    xAxis: axisStyle({ type: "value", min: -xr, max: xr, name: `RSR  (relative strength vs ${T.bench}, 6 months / 1 year)`, nameLocation: "middle", nameGap: 26,
      axisLabel: { formatter: v => v.toFixed(0), color: css("--muted") } }),
    yAxis: axisStyle({ type: "value", min: -yr, max: yr, name: "RSM  (relative momentum, 1 month / 5 days)", nameLocation: "middle", nameGap: 50,
      axisLabel: { formatter: v => v.toFixed(0), color: css("--muted") } }),
    series });
  if (c) c.on("click", p => {
    if (rgGuest(key)) { $("#rg-table").scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (p.data && p.data.g) { S.group = p.data.g.g; rgDraw(key); }
    else if (p.data && p.data.r) rgPin(key, p.data.r.s);
  });
}

function rgMoves(key, rows) {
  const T = rgTables[key], S = rgState[key];
  const live = rows.filter(r => (S.all || r.c) && r.pq && r.pq !== r.q);
  const box = (q, title, rev) => {
    const l = live.filter(r => r.q === q).sort((a, b) => rev ? a.sc - b.sc : b.sc - a.sc);
    return card(`${title} <span class="muted small">(${l.length})</span>`, l.length ? `<table><tbody>${l.slice(0, 8).map(r => `<tr class="click" style="cursor:pointer" data-pin="${esc(r.s)}">
      <td><b>${esc(r.s)}</b>${key !== "etf" ? ` <a class="tiny" href="#/co/${key === "in" ? "IN" : "US"}/${encodeURIComponent(r.s)}" onclick="event.stopPropagation()" title="Company page">↗</a>` : ""}<div class="tiny muted">${esc(r.n)}</div></td><td class="small muted">from ${label(r.pq)}</td><td class="r num ${sign(r.sc)}">${num(r.sc)}</td></tr>`).join("")}</tbody></table>`
      : `<div class="small muted">None this week</div>`);
  };
  const el = $("#rg-moves");
  el.innerHTML = box("LEAD", "Entered Leading this week", false) + box("IMPR", "Entered Improving", false) + box("WEAK", "Entered Weakening", true) + box("LAG", "Entered Lagging", true);
  el.querySelectorAll("[data-pin]").forEach(tr => tr.onclick = () => rgPin(key, tr.dataset.pin));
}

function rgGroupTable(key, G) {
  const S = rgState[key];
  const pc = (v, n) => n ? pctF(v / n, 0) : "—";
  $("#rg-groups").innerHTML = card(key === "etf" ? "ETF groups" : "Sectors", `<div class="tablewrap"><table><thead><tr><th>${key === "etf" ? "Group" : "Sector"}</th><th class="r">Names</th><th>Median quadrant</th>
    <th class="r">Median RSR</th><th class="r">Median RSM</th><th class="r">Leading</th><th class="r">Improving</th><th class="r">Weakening</th><th class="r">Lagging</th></tr></thead><tbody>
    ${G.slice().sort((a, b) => (b.x + b.y) - (a.x + a.y)).map(g => `<tr class="click" style="cursor:pointer${S.group === g.g ? ";font-weight:700" : ""}" data-grp="${esc(g.g)}"><td><b>${esc(g.g)}</b></td><td class="r">${g.n}</td>
      <td>${pill(g.q)}</td><td class="r num">${num(g.x)}</td><td class="r num">${num(g.y)}</td>
      <td class="r num">${pc(g.LEAD, g.n)}</td><td class="r num">${pc(g.IMPR, g.n)}</td><td class="r num">${pc(g.WEAK, g.n)}</td><td class="r num">${pc(g.LAG, g.n)}</td></tr>`).join("")}
    </tbody></table></div>`, "Share of each group's names in every quadrant (all names, drawn or not). Click a row to open it in the chart.");
  $("#rg-groups").querySelectorAll("[data-grp]").forEach(tr => tr.onclick = () => { if (rgGuest(key)) { $("#rg-table").scrollIntoView({ behavior: "smooth", block: "center" }); return; } S.group = tr.dataset.grp; rgDraw(key); window.scrollTo({ top: 0, behavior: "smooth" }); });
}

function rgTable(key, rows) {
  const T = rgTables[key], S = rgState[key];
  const q = S.q.trim().toLowerCase();
  const list = rows.filter(r => (!S.quad || r.q === S.quad) && (!q || r.s.toLowerCase().includes(q) || r.n.toLowerCase().includes(q)));
  const k = S.sort;
  list.sort((a, b) => { const x = a[k] ?? -1e18, y = b[k] ?? -1e18; return (x < y ? -1 : x > y ? 1 : 0) * S.dir; });
  const th = (f, t, r = true) => `<th class="${r ? "r" : ""}" style="cursor:pointer" data-sort="${f}">${t}${S.sort === f ? (S.dir < 0 ? " ▼" : " ▲") : ""}</th>`;
  const el = $("#rg-table");
  el.innerHTML = card(`Every name${S.group ? " in " + esc(S.group) : ""} <span class="muted small">(${list.length.toLocaleString("en-IN")})</span>`, `
    <div class="small" style="margin-bottom:8px;display:flex;gap:8px;flex-wrap:wrap"><input id="rg-q" placeholder="Filter symbol or name" value="${esc(S.q)}" style="width:200px">
      <select id="rg-quad"><option value="">All quadrants</option>${["LEAD", "IMPR", "WEAK", "LAG"].map(x => `<option value="${x}" ${S.quad === x ? "selected" : ""}>${label(x)}</option>`).join("")}</select></div>
    <div class="tablewrap"><table><thead><tr>${th("s", "Name", false)}<th>${key === "etf" ? "Group" : "Sector"}</th><th>Quadrant</th><th>Last week</th>${th("sc", "Score")}${th("x", "RSR")}${th("y", "RSM")}${th("r1m", "1M %")}${th("r1y", "1Y %")}${th("z", key === "in" ? "Traded, Rs cr/day" : key === "us" ? "R3000 weight %" : "Traded, US$ m/day")}</tr></thead><tbody>
    ${list.slice(0, S.limit).map(r => `<tr class="click" style="cursor:pointer${r.c ? "" : ";opacity:.6"}" data-pin="${esc(r.s)}"><td><b>${esc(r.s)}</b>${key !== "etf" ? ` <a class="tiny" href="#/co/${key === "in" ? "IN" : "US"}/${encodeURIComponent(r.s)}" onclick="event.stopPropagation()" title="Company page">↗</a>` : ""}<div class="tiny muted">${esc(r.n)}${r.b && r.b !== "EQ" ? " · " + esc(r.b) : ""}</div></td>
      <td class="small">${esc(r.g)}</td><td>${pill(r.q)}</td><td>${r.pq ? pill(r.pq) : "—"}</td><td class="r num ${sign(r.sc)}">${num(r.sc)}</td><td class="r num">${num(r.x)}</td><td class="r num">${num(r.y)}</td>
      <td class="r num ${sign(r.r1m)}">${num(r.r1m, 1)}</td><td class="r num ${sign(r.r1y)}">${num(r.r1y, 1)}</td><td class="r num">${num(r.z, 2)}</td></tr>`).join("")}
    </tbody></table></div>
    ${list.length > S.limit ? `<div style="margin-top:8px"><button class="btn small" id="rg-more">Show ${Math.min(500, list.length - S.limit)} more</button></div>` : ""}`,
    "Faded rows are not drawn on the chart by default (thinly traded" + (key === "etf" ? ", leveraged or inverse" : key === "in" ? " or not on the main board" : "") + "). Click a row to pin it on the chart.");
  $("#rg-q").oninput = e => { S.q = e.target.value; S.limit = 100; rgTable(key, rows); const i = $("#rg-q"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
  $("#rg-quad").onchange = e => { S.quad = e.target.value; S.limit = 100; rgTable(key, rows); };
  const more = $("#rg-more");
  if (more) more.onclick = () => { S.limit += 500; rgTable(key, rows); };
  el.querySelectorAll("[data-sort]").forEach(h => h.onclick = () => { S.dir = S.sort === h.dataset.sort ? -S.dir : (h.dataset.sort === "s" ? 1 : -1); S.sort = h.dataset.sort; rgTable(key, rows); });
  el.querySelectorAll("tbody [data-pin]").forEach(tr => tr.onclick = () => { rgPin(key, tr.dataset.pin); window.scrollTo({ top: 0, behavior: "smooth" }); });
}
