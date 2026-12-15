/* Model portfolios (AASCANS top 3 of every market-cap band, sector and theme, saved every six months) and each
   user's own portfolios (login: the /api functions on Cloudflare, data in D1). Prices: data/portfolio/prices.json,
   the daily closes the build records. Every holding is bought at the close of its start day; whole shares only, the
   rest is kept as cash; benchmarks are scaled to the same capital from the same day. */
"use strict";

const PF = { k: "in", cycle: "", kind: "cap", cap: { in: 100000, us: 10000 }, open: null, me: undefined };
const PF_KINDS = [["cap", "Market cap"], ["sector", "Sectors"], ["theme", "Themes"]];
const PF_CUR = { in: "₹", us: "$" };

// ---- login state and the /api calls
async function pfApi(path, opt = {}) {
  const r = await fetch("api/" + path, { method: opt.method || "GET", credentials: "same-origin",
    headers: opt.body ? { "Content-Type": "application/json" } : {}, body: opt.body ? JSON.stringify(opt.body) : undefined });
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (!r.ok) throw Object.assign(new Error(j.detail || `HTTP ${r.status}`), { status: r.status });
  return j;
}
async function pfMe(force) {
  if (PF.me !== undefined && !force) return PF.me;
  try { PF.me = (await pfApi("me")).user; } catch (e) { PF.me = e.status === 503 ? { off: true, msg: e.message } : null; }
  pfHeader();
  return PF.me;
}
function pfHeader() {
  const el = document.getElementById("who"); if (!el) return;
  const u = PF.me;
  el.innerHTML = u && !u.off ? `<a href="#/my">${esc(u.name || u.email)}</a>${u.role === "admin" ? ` · <a href="#/admin">Users</a>` : ""} · <a href="#" id="logout">Log out</a>`
    : u && u.off ? "" : `<a href="#/my">Log in</a>`;
  const lo = document.getElementById("logout");
  if (lo) lo.onclick = async e => { e.preventDefault(); await pfApi("logout", { method: "POST", body: {} }).catch(() => {}); PF.me = null; pfHeader(); location.hash = "#/portfolios"; };
}

// ---- money and dates
const pfMoney = (k, v, d = 0) => (v == null || isNaN(v) ? "—" : (v < 0 ? "-" : "") + PF_CUR[k] + Math.abs(v).toLocaleString(k === "in" ? "en-IN" : "en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const pfPct = v => (v == null || isNaN(v) ? `<span class="muted">—</span>` : `<span class="${v > 0 ? "pos" : v < 0 ? "neg" : ""}">${v > 0 ? "+" : ""}${(v * 100).toFixed(2)}%</span>`);
const pfDate = d => (d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
// the day a pending holding is bought: its start day, or the Monday after a weekend start (exchange holidays aside)
const pfBuyDay = d => { if (!d) return "—"; const x = new Date(d + "T00:00:00Z"), wd = x.getUTCDay();
  if (wd === 6 || wd === 0) x.setUTCDate(x.getUTCDate() + (wd === 6 ? 2 : 1));
  return x.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); };
const pfCycle = c => new Date(c + "-01T00:00:00Z").toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
function ysym(k, s) { return /^\^|\.(NS|BO)$/.test(s) ? s : k === "in" ? s + ".NS" : s.replace(/\./g, "-"); }

// close on or before a day (series sorted by date)
function pfClose(ser, day) {
  if (!ser || !ser.length || day < ser[0][0]) return null;
  let lo = 0, hi = ser.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ser[m][0] <= day) lo = m; else hi = m - 1; }
  return ser[lo][1];
}

/* Performance of a set of holdings.
   lines: [{symbol, name, amount, entry_date, entry_price, shares}] (shares worked out here when null)
   Returns the value per trading day from the first entry, the benchmarks on the same capital, and the holdings now. */
function pfPerf(k, capital, lines, bench, P) {
  const S = P.series || {};
  const hold = lines.map(h => {
    const px = h.entry_price, sh = h.shares != null ? h.shares : px ? Math.floor(h.amount / px) : 0;
    return { ...h, shares: sh, cost: px ? sh * px : 0, ser: S[ysym(k, h.symbol)] };
  });
  const priced = hold.filter(h => h.entry_price);
  const start = priced.length ? priced.map(h => h.entry_date).sort()[0] : null;
  const cash = capital - hold.reduce((s, h) => s + (h.entry_price ? h.cost : 0), 0);
  const days = start ? [...new Set([...(S[bench[0][1]] || []), ...(priced[0].ser || [])].map(x => x[0]).filter(d => d >= start))].sort() : [];
  const value = d => cash + hold.reduce((s, h) => s + (h.entry_price && d >= h.entry_date ? h.shares * (pfClose(h.ser, d) ?? h.entry_price) : h.entry_price ? h.cost : 0), 0);
  const B = bench.map(([label, sym]) => { const ser = S[sym], base = start && pfClose(ser, start);
    return { label, sym, at: d => (base ? capital * (pfClose(ser, d) ?? base) / base : null), ok: !!base }; });
  const rows = days.map(d => ({ d, v: value(d), b: B.map(b => b.at(d)) }));
  const last = rows[rows.length - 1];
  hold.forEach(h => { h.now = h.entry_price ? pfClose(h.ser, last ? last.d : h.entry_date) ?? h.entry_price : null;
    h.val = h.entry_price ? h.shares * h.now : null; h.ret = h.entry_price ? h.now / h.entry_price - 1 : null; });
  return { start, cash, hold, rows, B, last, live: P.liveDay && last && last.d === P.liveDay ? P.liveAt : 0, ret: last ? last.v / capital - 1 : null, bret: B.map((b, i) => (last && last.b[i] != null ? last.b[i] / capital - 1 : null)) };
}

// month-end rows (and the latest day): value, return since start, return that month; the benchmarks since start
function pfMonthly(R, capital) {
  const out = []; let prev = capital;
  R.rows.forEach((r, i) => { const nx = R.rows[i + 1];
    if (!nx || nx.d.slice(0, 7) !== r.d.slice(0, 7)) { out.push({ ...r, m: r.v / prev - 1, since: r.v / capital - 1 }); prev = r.v; } });
  return out;
}

function pfChart(id, k, R, capital) {
  if (!R.rows.length) return;
  const cols = ["#2f7cf6", "#e0a13a", "#7a8699"];
  mount(id, { tooltip: { trigger: "axis", valueFormatter: v => pfMoney(k, v) },
    legend: { top: 0, textStyle: { color: css("--muted") } },
    xAxis: axisStyle({ type: "category", data: R.rows.map(r => r.d), boundaryGap: false }),
    yAxis: axisStyle({ type: "value", scale: true, axisLabel: { color: css("--muted"), formatter: v => pfMoney(k, v) } }),
    grid: { left: 84, right: 18, top: 34, bottom: 30 },
    series: [{ name: "Portfolio", type: "line", showSymbol: false, data: R.rows.map(r => Math.round(r.v)), lineStyle: { width: 2.5, color: cols[0] }, itemStyle: { color: cols[0] } },
      ...R.B.map((b, i) => ({ name: b.label, type: "line", showSymbol: false, data: R.rows.map(r => (r.b[i] == null ? null : Math.round(r.b[i]))),
        lineStyle: { width: 1.5, color: cols[i + 1], type: i ? "dashed" : "solid" }, itemStyle: { color: cols[i + 1] } }))] });
}

// the full view of one portfolio: summary, chart, holdings, month by month
function pfDetail(k, capital, R, title, note = "") {
  const pending = R.hold.filter(h => !h.entry_price);
  const head = `<div class="kpis">
      <div class="kpi"><div class="muted small">Invested</div><b>${pfMoney(k, capital)}</b></div>
      <div class="kpi"><div class="muted small">Value now</div><b>${R.last ? pfMoney(k, R.last.v) : "—"}</b></div>
      <div class="kpi"><div class="muted small">Return</div><b>${pfPct(R.ret)}</b></div>
      ${R.B.map((b, i) => `<div class="kpi"><div class="muted small">${esc(b.label)}</div><b>${pfPct(R.bret[i])}</b></div>`).join("")}
      <div class="kpi"><div class="muted small">vs ${esc(R.B[0].label)}</div><b>${R.ret != null && R.bret[0] != null ? pfPct(R.ret - R.bret[0]).replace("%", " pts") : "—"}</b></div>
    </div>`;
  const tbl = `<div class="tablewrap"><table><thead><tr><th>Stock</th><th>Bought</th><th class="r">Buy price</th><th class="r">Shares</th><th class="r">Cost</th>
      <th class="r">Price now</th><th class="r">Value now</th><th class="r">Return</th></tr></thead><tbody>
      ${R.hold.map(h => `<tr class="click" data-co="${esc(h.symbol)}"><td><b>${esc(h.symbol)}</b> <span class="muted small">${esc(h.name || "")}</span></td>
        <td>${h.entry_price ? pfDate(h.entry_date) : `<span class="muted">close of ${pfBuyDay(h.entry_date)}</span>`}</td>
        <td class="r num">${h.entry_price ? pfMoney(k, h.entry_price, 2) : "—"}</td><td class="r num">${h.entry_price ? h.shares.toLocaleString() : "—"}</td>
        <td class="r num">${h.entry_price ? pfMoney(k, h.cost) : pfMoney(k, h.amount)}</td><td class="r num">${h.now ? pfMoney(k, h.now, 2) : "—"}</td>
        <td class="r num">${h.val != null ? pfMoney(k, h.val) : "—"}</td><td class="r">${pfPct(h.ret)}</td></tr>`).join("")}
      ${(() => { const left = R.cash - pending.reduce((s, h) => s + (h.amount || 0), 0);   // money set aside for unpriced buys is not cash
        return left > 0.5 ? `<tr class="sumrow"><td>Cash (not enough for one more share)</td><td></td><td></td><td></td><td class="r num">${pfMoney(k, left)}</td><td></td><td class="r num">${pfMoney(k, left)}</td><td></td></tr>` : ""; })()}
      </tbody></table></div>`;
  const M = pfMonthly(R, capital);
  const mon = M.length ? `<h3 style="margin-top:14px">Month by month</h3><div class="tablewrap"><table><thead><tr><th>Month end</th><th class="r">Value</th>
      <th class="r">That month</th><th class="r">Since start</th>${R.B.map(b => `<th class="r">${esc(b.label)} since start</th>`).join("")}</tr></thead><tbody>
      ${M.slice().reverse().map(r => `<tr><td>${pfDate(r.d)}</td><td class="r num">${pfMoney(k, r.v)}</td><td class="r">${pfPct(r.m)}</td><td class="r">${pfPct(r.since)}</td>
        ${r.b.map(x => `<td class="r">${pfPct(x == null ? null : x / capital - 1)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : "";
  return `<section class="box"><h3>${title}</h3>${note}
    ${pending.length ? `<div class="note">${pending.length === R.hold.length ? "Not started yet: the stocks" : esc(pending.map(h => h.symbol).join(", "))} are bought at the close of ${pfBuyDay(pending[0].entry_date)}; prices and performance appear with the first update after that close (${k === "us" ? "04:00 IST the next morning" : "16:15 IST the same day"}).</div>` : ""}
    ${R.start ? head + `<div class="small muted" style="margin:4px 0 8px">Since ${pfDate(R.start)} · prices to ${pfDate(R.last && R.last.d)}${R.live ? ` <b>(live at ${liveTime(R.live)}, not yet the close; refreshed every minute)</b>` : ""} · whole shares bought at that day's close; benchmarks on the same capital from the same day.</div>` + chartBox("pf-chart") : ""}
    ${tbl}${mon}</section>`;
}
function pfWireCompanies(k) {
  document.querySelectorAll("[data-co]").forEach(tr => tr.onclick = () => (location.hash = `#/co/${k.toUpperCase()}/${encodeURIComponent(tr.dataset.co)}`));
}

// ================================================================== Model portfolios
async function modelsPage() {
  const [M, P] = await Promise.all([getJSON("data/portfolio/models.json").catch(() => ({ models: [], note: "not set up" })),
    getJSON("data/portfolio/prices.json").catch(() => ({ series: {} }))]);
  pfMe();
  const models = M.models || [];
  if (!models.length) {
    view.innerHTML = `<div class="note">The first model portfolios are saved by the site's next update. ${M.note ? "(Portfolios are not set up on the server yet.)" : ""}</div>`;
    return;
  }
  let PL = P;
  const typing = () => { const a = document.activeElement; return a && view.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName); };
  const live = async () => {
    const k = PF.k, cyc = PF.cycle || [...new Set(models.filter(m => m.market === k).map(m => m.cycle))].sort().reverse()[0];
    const ms = models.filter(m => m.market === k && m.cycle === cyc);
    const syms = ms.flatMap(m => m.picks.map(p => ysym(k, p.symbol)).concat(m.bench.map(b => b[1])));
    PL = withLive(P, await liveQuotes(syms));
    if (location.hash.startsWith("#/portfolios") && !typing()) draw(true);
  };
  const draw = (quiet) => {
    if (quiet) disposeCharts();
    const k = PF.k, cycles = [...new Set(models.filter(m => m.market === k).map(m => m.cycle))].sort().reverse();
    if (!cycles.includes(PF.cycle)) PF.cycle = cycles[0] || "";
    const kinds = PF_KINDS.filter(([key]) => models.some(m => m.market === k && m.cycle === PF.cycle && m.kind === key));
    if (!kinds.some(([key]) => key === PF.kind)) PF.kind = (kinds[0] || ["cap"])[0];
    const list = models.filter(m => m.market === k && m.cycle === PF.cycle && m.kind === PF.kind);
    const cap = PF.cap[k];
    const perf = list.map(m => ({ m, R: pfPerf(k, cap, m.picks.map(p => ({ ...p, amount: cap / m.picks.length, entry_date: p.entry_date || m.start_date })), m.bench, PL) }));
    view.innerHTML = `
      <div class="note">AASCANS model portfolios: every six months (June and December) the site saves the <b>top 3 by AASCANS score</b>
        of every market-cap band, sector and theme among companies worth at least ₹1,000 Cr ($120 m in the US), and tracks them from then on.
        Your own portfolios can hold any company.
        Each stock gets an equal share of the capital, bought at the close of the start day; whole shares only.
        Research tool, not investment advice.</div>
      <div class="controls">
        <div class="seg" id="pf-k">${["in", "us"].map(x => `<button data-k="${x}" class="${x === k ? "on" : ""}">${x === "in" ? "India" : "US"}</button>`).join("")}</div>
        <select id="pf-cycle">${cycles.map(c => `<option value="${c}" ${c === PF.cycle ? "selected" : ""}>Picked ${pfCycle(c)}</option>`).join("")}</select>
        <div class="seg" id="pf-kind">${kinds.map(([key, t]) => `<button data-kind="${key}" class="${key === PF.kind ? "on" : ""}">${t}</button>`).join("")}</div>
        <label class="small muted">Capital ${PF_CUR[k]} <input id="pf-cap" class="n" type="number" min="1000" step="1000" value="${cap}" style="width:120px"></label>
      </div>
      <section class="box"><div class="tablewrap"><table><thead><tr><th>Portfolio</th><th>Stocks (score)</th><th>Started</th><th class="r">Value now</th>
        <th class="r">Return</th><th class="r">${k === "in" ? "Nifty 50" : "S&P 500"}</th><th>Category index</th><th class="r">Index return</th><th class="r">vs ${k === "in" ? "Nifty 50" : "S&P 500"}</th></tr></thead><tbody>
        ${perf.map(({ m, R }) => `<tr class="click" data-m="${esc(m.id)}"><td><b>${esc(m.grp)}</b></td>
          <td>${m.picks.map(p => `${esc(p.symbol)} <span class="muted small">${esc(p.score)}</span>`).join(", ")}</td>
          <td>${R.start ? pfDate(R.start) : `<span class="muted">close of ${pfBuyDay(m.start_date)}</span>`}</td>
          <td class="r num">${R.last ? pfMoney(k, R.last.v) : "—"}</td><td class="r">${pfPct(R.ret)}</td><td class="r">${pfPct(R.bret[0])}</td>
          <td class="small">${esc(m.bench[1] ? m.bench[1][0] : "")}</td><td class="r">${pfPct(R.bret[1])}</td>
          <td class="r">${R.ret != null && R.bret[0] != null ? pfPct(R.ret - R.bret[0]).replace("%", " pts") : "—"}</td></tr>`).join("")}
      </tbody></table></div></section>
      <div id="pf-detail"></div>`;
    document.querySelectorAll("#pf-k [data-k]").forEach(b => b.onclick = () => { PF.k = b.dataset.k; PF.open = null; draw(); live(); });
    document.querySelectorAll("#pf-kind [data-kind]").forEach(b => b.onclick = () => { PF.kind = b.dataset.kind; PF.open = null; draw(); });
    $("#pf-cycle").onchange = e => { PF.cycle = e.target.value; PF.open = null; draw(); live(); };
    $("#pf-cap").onchange = e => { const v = Number(e.target.value); if (v >= 1000) { PF.cap[k] = v; draw(); } };
    document.querySelectorAll("[data-m]").forEach(tr => tr.onclick = () => { PF.open = tr.dataset.m; showDetail(); });
    const showDetail = async (still) => {
      const x = perf.find(p => p.m.id === PF.open); if (!x) return;
      const m = x.m;
      $("#pf-detail").innerHTML = pfDetail(k, cap, x.R, `${esc(m.grp)}: AASCANS top 3, picked ${pfCycle(m.cycle)}`,
        `<div class="small muted">From the screener data read ${esc(m.data_read || "")}. Category index: ${esc(m.bench[1] ? m.bench[1][0] : "")}.
         <button class="btn" id="pf-follow" style="margin-left:8px">Follow this portfolio with my capital</button></div>`);
      pfWireCompanies(k);
      await loadECharts(); pfChart("pf-chart", k, x.R, cap);
      $("#pf-follow").onclick = async () => {
        const me = await pfMe();
        if (!me || me.off) { location.hash = "#/my"; return; }
        const amt = Number(prompt(`Capital to put in ${m.grp} (${PF_CUR[k]}). The stocks are bought at today's close.`, cap));
        if (!(amt >= 1000)) return;
        try {
          await pfApi("portfolios", { method: "POST", body: { name: `AASCANS ${m.grp} (${pfCycle(m.cycle)})`, market: k, capital: amt, source: m.id,
            holdings: m.picks.map(p => ({ symbol: p.symbol, name: p.name, amount: Math.floor(amt / m.picks.length) })) } });
          location.hash = "#/my";
        } catch (e) { alert(e.message); }
      };
      if (!still) $("#pf-detail").scrollIntoView({ behavior: "smooth" });
    };
    if (PF.open) showDetail(quiet);
  };
  draw();
  liveEvery(first => live());
}

// ================================================================== My portfolios (login)
function loginBox(msg = "") {
  return `<section class="box" style="max-width:420px"><h3>Log in</h3>
    <div class="small muted" style="margin-bottom:8px">Each person has their own login and sees only their own portfolios. Logins are made by the admin.</div>
    <form id="lf"><input id="le" type="email" placeholder="Email" autocomplete="username" required style="width:100%;margin-bottom:6px">
    <input id="lp" type="password" placeholder="Password" autocomplete="current-password" required style="width:100%;margin-bottom:8px">
    <button class="btn" type="submit">Log in</button> <span id="lmsg" class="small neg">${esc(msg)}</span></form></section>`;
}
function wireLogin(after) {
  $("#lf").onsubmit = async e => { e.preventDefault();
    try { await pfApi("login", { method: "POST", body: { email: $("#le").value, password: $("#lp").value } }); await pfMe(true); after(); }
    catch (err) { $("#lmsg").textContent = err.message; } };
}

async function myPage() {
  const me = await pfMe(true);
  if (me && me.off) { view.innerHTML = `<div class="note warn">${esc(me.msg)}</div>`; return; }
  if (!me) { view.innerHTML = loginBox(); wireLogin(myPage); return; }
  const [{ portfolios }, P, M] = await Promise.all([pfApi("portfolios"), getJSON("data/portfolio/prices.json").catch(() => ({ series: {} })),
    getJSON("data/portfolio/models.json").catch(() => ({ models: [], bench_all: {} }))]);
  const benchOf = p => { const m = (M.models || []).find(x => x.id === p.source); return m ? m.bench : (M.bench_all || {})[p.market] || [["Nifty 50", "^NSEI"]]; };
  let PL = P, openP = null;
  const live = async () => {
    const syms = portfolios.flatMap(p => p.holdings.map(h => ysym(p.market, h.symbol)).concat(benchOf(p).map(b => b[1])));
    PL = withLive(P, await liveQuotes(syms));
    const a = document.activeElement;
    if (location.hash.startsWith("#/my") && !$("#pf-form").innerHTML.trim() && !(a && view.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName))) draw(true);
  };
  const draw = (quiet) => {
  if (quiet) disposeCharts();
  const perf = portfolios.map(p => ({ p, R: pfPerf(p.market, p.capital, p.holdings, benchOf(p), PL) }));
  view.innerHTML = `
    <div class="spread"><h2 style="margin:0">My portfolios</h2><div><button class="btn" id="pf-new">+ New portfolio</button>
      <button class="btn" id="pf-pw">Change password</button></div></div>
    <div id="pf-form"></div>
    ${perf.length ? `<section class="box"><div class="tablewrap"><table><thead><tr><th>Portfolio</th><th>Market</th><th>Started</th><th class="r">Invested</th>
      <th class="r">Value now</th><th class="r">Return</th><th class="r">Benchmark</th><th class="r">vs benchmark</th><th></th></tr></thead><tbody>
      ${perf.map(({ p, R }) => `<tr class="click" data-p="${p.id}"><td><b>${esc(p.name)}</b> <span class="muted small">${esc(p.holdings.map(h => h.symbol).join(", "))}</span></td>
        <td>${p.market === "in" ? "India" : "US"}</td><td>${R.start ? pfDate(R.start) : `<span class="muted">close of ${pfBuyDay(p.start_date)}</span>`}</td>
        <td class="r num">${pfMoney(p.market, p.capital)}</td><td class="r num">${R.last ? pfMoney(p.market, R.last.v) : "—"}</td><td class="r">${pfPct(R.ret)}</td>
        <td class="r">${esc(R.B[0].label)} ${pfPct(R.bret[0])}</td><td class="r">${R.ret != null && R.bret[0] != null ? pfPct(R.ret - R.bret[0]).replace("%", " pts") : "—"}</td>
        <td><button class="btn" data-del="${p.id}" title="Stop tracking and delete this portfolio">Delete</button></td></tr>`).join("")}
      </tbody></table></div></section>` : `<div class="note">No portfolios yet. Follow a <a href="#/portfolios">model portfolio</a>, or make your own with “+ New portfolio”.</div>`}
    <div id="pf-detail"></div>`;
  document.querySelectorAll("[data-del]").forEach(b => b.onclick = async e => { e.stopPropagation();
    const p = portfolios.find(x => x.id === +b.dataset.del);
    if (!confirm(`Delete "${p.name}"? Its tracking stops and it cannot be brought back.`)) return;
    try { await pfApi(`portfolios/${p.id}`, { method: "DELETE", body: {} }); myPage(); } catch (err) { alert(err.message); } });
  const openDetail = async (id, still) => {
    const x = perf.find(q => q.p.id === id); if (!x) return; openP = id;
    $("#pf-detail").innerHTML = pfDetail(x.p.market, x.p.capital, x.R, esc(x.p.name),
      `<div class="small muted">${x.p.source && x.p.source !== "custom" ? "Follows an AASCANS model portfolio. " : "Your own selection. "}Benchmarks: ${esc(x.R.B.map(b => b.label).join(" and "))}.</div>`);
    pfWireCompanies(x.p.market);
    await loadECharts(); pfChart("pf-chart", x.p.market, x.R, x.p.capital);
    if (!still) $("#pf-detail").scrollIntoView({ behavior: "smooth" });
  };
  document.querySelectorAll("[data-p]").forEach(tr => tr.onclick = () => openDetail(+tr.dataset.p));
  if (quiet && openP) openDetail(openP, true);
  $("#pf-new").onclick = () => newPortfolioForm();
  $("#pf-pw").onclick = () => { $("#pf-form").innerHTML = `<section class="box" style="max-width:420px"><h3>Change password</h3><form id="pwf">
      <input id="pwo" type="password" placeholder="Current password" autocomplete="current-password" required style="width:100%;margin-bottom:6px">
      <input id="pwn" type="password" placeholder="New password (10+ characters)" autocomplete="new-password" required minlength="10" style="width:100%;margin-bottom:8px">
      <button class="btn" type="submit">Save</button> <span id="pwm" class="small"></span></form></section>`;
    $("#pwf").onsubmit = async e => { e.preventDefault();
      try { await pfApi("password", { method: "POST", body: { old: $("#pwo").value, new: $("#pwn").value } }); $("#pwm").textContent = "Saved."; }
      catch (err) { $("#pwm").textContent = err.message; } }; };
  };
  draw();
  if (portfolios.length) liveEvery(first => live());
}

async function newPortfolioForm() {
  const st = { k: "in", rows: [] };
  const lists = {};
  const names = async k => lists[k] || (lists[k] = getJSON(`data/screener/${k}.json`).then(T => T.rows.map(r => [r[0], r[T.cols.indexOf("Name")] || ""])));
  const draw = async () => {
    const L = await names(st.k);
    $("#pf-form").innerHTML = `<section class="box"><h3>New portfolio</h3>
      <div class="controls">
        <input id="nf-name" placeholder="Name, e.g. My small caps" maxlength="60" style="width:220px" value="${esc(st.name || "")}">
        <div class="seg" id="nf-k">${["in", "us"].map(x => `<button data-k="${x}" class="${x === st.k ? "on" : ""}">${x === "in" ? "India" : "US"}</button>`).join("")}</div>
        <label class="small muted">Capital ${PF_CUR[st.k]} <input id="nf-cap" class="n" type="number" min="1000" step="1000" value="${st.cap || PF.cap[st.k]}" style="width:130px"></label>
        <input id="nf-add" list="nf-list" placeholder="Add a stock: symbol or name" style="width:260px"><datalist id="nf-list">${L.map(([s, n]) => `<option value="${esc(s)}">${esc(n)}</option>`).join("")}</datalist>
        <button class="btn" id="nf-eq">Split equally</button>
      </div>
      <div class="tablewrap"><table><thead><tr><th>Stock</th><th class="r">Amount (${PF_CUR[st.k]})</th><th></th></tr></thead><tbody>
        ${st.rows.map((r, i) => `<tr><td><b>${esc(r.symbol)}</b> <span class="muted small">${esc(r.name)}</span></td>
          <td class="r"><input class="n" type="number" min="1" data-amt="${i}" value="${r.amount}" style="width:120px"></td><td><button class="btn" data-rm="${i}">Remove</button></td></tr>`).join("")
          || `<tr><td colspan="3" class="muted">Add stocks with the box above.</td></tr>`}
      </tbody></table></div>
      <div style="margin-top:8px"><button class="btn" id="nf-save">Save and start tracking</button> <span class="small muted">Bought at the close of today (or the next trading day); whole shares only.</span>
        <span id="nf-msg" class="small neg"></span></div></section>`;
    const keep = () => { st.name = $("#nf-name").value; st.cap = Number($("#nf-cap").value); };
    document.querySelectorAll("#nf-k [data-k]").forEach(b => b.onclick = () => { keep(); if (b.dataset.k !== st.k) { st.k = b.dataset.k; st.rows = []; st.cap = PF.cap[st.k]; } draw(); });
    $("#nf-add").onchange = e => { keep(); const v = e.target.value.trim().toUpperCase(); const hit = L.find(([s, n]) => s === v) || L.find(([s, n]) => n.toUpperCase() === v);
      if (!hit) { $("#nf-msg").textContent = "Not in the screener list: " + v; return; }
      if (!st.rows.some(r => r.symbol === hit[0])) st.rows.push({ symbol: hit[0], name: hit[1], amount: 0 });
      st.rows.forEach(r => (r.amount = Math.floor(st.cap / st.rows.length))); draw(); };
    document.querySelectorAll("[data-amt]").forEach(inp => inp.onchange = () => (st.rows[+inp.dataset.amt].amount = Number(inp.value)));
    document.querySelectorAll("[data-rm]").forEach(b => b.onclick = () => { keep(); st.rows.splice(+b.dataset.rm, 1); draw(); });
    $("#nf-eq").onclick = () => { keep(); st.rows.forEach(r => (r.amount = Math.floor(st.cap / Math.max(1, st.rows.length)))); draw(); };
    $("#nf-save").onclick = async () => { keep();
      try { await pfApi("portfolios", { method: "POST", body: { name: st.name, market: st.k, capital: st.cap, source: "custom", holdings: st.rows } }); myPage(); }
      catch (e) { $("#nf-msg").textContent = e.message; } };
  };
  draw();
}

// ================================================================== set a password from an invite / reset link
async function invitePage(token) {
  let who;
  try { who = await pfApi("invite?t=" + encodeURIComponent(token || "")); }
  catch (e) { view.innerHTML = `<div class="note warn">${esc(e.message)}</div>`; return; }
  view.innerHTML = `<section class="box" style="max-width:440px"><h3>Set your password</h3>
    <div class="small muted" style="margin-bottom:8px">Login for <b>${esc(who.email)}</b>${who.name ? ` (${esc(who.name)})` : ""}. At least 10 characters.</div>
    <form id="if"><input id="ip1" type="password" placeholder="New password" autocomplete="new-password" minlength="10" required style="width:100%;margin-bottom:6px">
    <input id="ip2" type="password" placeholder="Same password again" autocomplete="new-password" minlength="10" required style="width:100%;margin-bottom:8px">
    <button class="btn" type="submit">Save and log in</button> <span id="imsg" class="small neg"></span></form></section>`;
  $("#if").onsubmit = async e => { e.preventDefault();
    if ($("#ip1").value !== $("#ip2").value) { $("#imsg").textContent = "The two passwords differ"; return; }
    try { await pfApi("invite", { method: "POST", body: { token, password: $("#ip1").value } }); await pfMe(true); location.hash = "#/my"; }
    catch (err) { $("#imsg").textContent = err.message; } };
}

// ================================================================== admin: logins
async function adminPage() {
  const me = await pfMe(true);
  if (!me || me.off) { view.innerHTML = me && me.off ? `<div class="note warn">${esc(me.msg)}</div>` : loginBox(); if (!me) wireLogin(adminPage); return; }
  if (me.role !== "admin") { view.innerHTML = `<div class="note warn">Admins only.</div>`; return; }
  const { users } = await pfApi("admin/users");
  view.innerHTML = `<h2>Logins</h2>
    <section class="box"><h3>Add a person</h3><form id="af" class="controls">
      <input id="ae" type="email" placeholder="Email" required style="width:240px"><input id="an" placeholder="Name" maxlength="60" style="width:180px">
      <select id="ar"><option value="user">User</option><option value="admin">Admin</option></select><button class="btn" type="submit">Create login</button></form>
      <div id="alink"></div></section>
    <section class="box"><div class="tablewrap"><table><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Status</th><th>Last login</th><th class="r">Portfolios</th><th></th></tr></thead><tbody>
      ${users.map(u => `<tr><td>${esc(u.email)}</td><td>${esc(u.name || "")}</td><td>${esc(u.role)}</td>
        <td>${!u.active ? `<span class="neg">switched off</span>` : u.has_password ? "active" : `<span class="muted">link not used yet</span>`}</td>
        <td>${u.last_login ? esc(u.last_login.slice(0, 16).replace("T", " ")) : "—"}</td><td class="r">${u.portfolios}</td>
        <td>${u.id === me.id ? `<span class="muted small">you</span>` : `<button class="btn" data-a="reset" data-u="${u.id}">New password link</button>
          <button class="btn" data-a="${u.active ? "disable" : "enable"}" data-u="${u.id}">${u.active ? "Switch off" : "Switch on"}</button>
          <button class="btn" data-a="${u.role === "admin" ? "user" : "admin"}" data-u="${u.id}">${u.role === "admin" ? "Make user" : "Make admin"}</button>`}</td></tr>`).join("")}
    </tbody></table></div></section>`;
  const showLink = (who, link) => { $("#alink").innerHTML = `<div class="note">Send this one-time link to <b>${esc(who)}</b> (valid 7 days; they set their own password):<br>
      <input readonly value="${esc(link)}" style="width:100%;margin-top:6px" onclick="this.select()"> <button class="btn" id="acopy">Copy</button></div>`;
    $("#acopy").onclick = () => navigator.clipboard.writeText(link); };
  $("#af").onsubmit = async e => { e.preventDefault();
    try { const r = await pfApi("admin/users", { method: "POST", body: { email: $("#ae").value, name: $("#an").value, role: $("#ar").value } });
      const em = $("#ae").value; await adminPage(); showLink(em, r.link); } catch (err) { alert(err.message); } };
  document.querySelectorAll("[data-a]").forEach(b => b.onclick = async () => {
    const u = users.find(x => x.id === +b.dataset.u), a = b.dataset.a;
    if (a === "disable" && !confirm(`Switch off ${u.email}'s login? They are logged out at once.`)) return;
    try { const r = await pfApi(`admin/users/${u.id}`, { method: "POST", body: { action: a } }); await adminPage(); if (r.link) showLink(u.email, r.link); }
    catch (err) { alert(err.message); } });
}
