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
  try { const j = await pfApi("me"); PF.me = j.user; PF.locks = !!j.locks; } catch (e) { PF.me = e.status === 503 ? { off: true, msg: e.message } : null; }
  pfHeader();
  return PF.me;
}
function pfHeader() {
  const el = document.getElementById("who"); if (!el) return;
  const u = PF.me;
  el.innerHTML = u && !u.off ? `<a href="#/my">${esc(u.name || u.email)}</a>${u.role === "admin" ? ` · <a href="#/admin">Admin</a>` : ""} · <a href="#" id="logout">Sign out</a>`
    : u && u.off ? "" : `<a href="#/login"><b>Sign in</b></a>`;
  document.body.classList.toggle("guest", !(u && !u.off));
  const gb = document.getElementById("guestbar"); if (gb) gb.hidden = !isGuest();
  const lo = document.getElementById("logout");
  if (lo) lo.onclick = async e => { e.preventDefault(); trackFlush(); await pfApi("logout", { method: "POST", body: {} }).catch(() => {});
    location.hash = "#/scans"; location.reload(); };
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
    document.querySelectorAll("[data-m]").forEach(tr => tr.onclick = () => {
      if (!previewOk("model", tr.dataset.m)) { $("#pf-detail").innerHTML = lockCard(`The free preview opens ${PREVIEW.n} model portfolios. Sign in to get full access (free).`); return; }
      PF.open = tr.dataset.m; showDetail(); });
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
const GENDERS = ["Male", "Female", "Other", "Prefer not to say"];
const OWNER_EMAIL = "agarwalanant1357@gmail.com";
function loginBox(msg = "", mode = "in") {
  return `<section class="box signin" style="max-width:460px"><div class="seg" id="lmode">
      <button class="btn ${mode === "in" ? "on" : ""}" data-m="in">Sign in</button><button class="btn ${mode === "up" ? "on" : ""}" data-m="up">Create a free account</button></div>
    <div id="lbody"></div><div id="lmsg" class="small neg" style="margin-top:8px">${esc(msg)}</div></section>`;
}
// sign in (password, or a code by email), create an account (code by email), then optionally set a password
function wireLogin(after) {
  const body = $("#lbody"), msg = t => ($("#lmsg").textContent = t || ""), ok = t => { $("#lmsg").innerHTML = `<span class="pos">${esc(t)}</span>`; };
  const busy = (b, on, label) => { b.disabled = on; if (label) b.textContent = label; };
  const done = async hasPw => { await pfMe(true); if (hasPw === false) return askPassword(); after(); };
  const codeStep = (email, purpose) => {
    body.innerHTML = `<div class="small muted">We emailed a 6-digit code to <b>${esc(email)}</b>. It is valid for 10 minutes (check spam too).</div>
      <form id="cf"><input id="cc" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code" required style="width:100%;margin:8px 0;font-size:18px;letter-spacing:4px">
      <button class="btn" type="submit">Verify and sign in</button> <a href="#" id="cback" class="small">use another email</a></form>`;
    $("#cc").focus();
    $("#cback").onclick = e => { e.preventDefault(); draw(purpose === "signup" ? "up" : "in"); };
    $("#cf").onsubmit = async e => { e.preventDefault(); const b = e.submitter || $("#cf button"); busy(b, true);
      try { const r = await pfApi("otp", { method: "POST", body: { action: "verify", email, code: $("#cc").value } }); await done(r.has_password); }
      catch (err) { msg(err.message); busy(b, false); } };
  };
  const sendCode = async (btn, payload) => {
    msg(""); busy(btn, true, "Sending the code…");
    try { await pfApi("otp", { method: "POST", body: { action: "send", ...payload } }); codeStep(payload.email, payload.purpose); }
    catch (err) { msg(err.message); busy(btn, false, payload.purpose === "signup" ? "Email me a code" : "Email me a sign-in code"); }
  };
  const askPassword = () => {
    body.innerHTML = `<h3>You are signed in</h3><div class="small muted">Set a password to sign in faster next time (at least 10 characters), or skip:
      you can always sign in with a code sent to your email.</div>
      <form id="pwf"><input id="pw1" type="password" autocomplete="new-password" placeholder="New password" style="width:100%;margin:8px 0 6px">
      <input id="pw2" type="password" autocomplete="new-password" placeholder="Same password again" style="width:100%;margin-bottom:8px">
      <button class="btn" type="submit">Save password</button> <button class="btn" type="button" id="pwskip">Skip</button></form>`;
    $("#lmode").hidden = true;
    $("#pwskip").onclick = () => after();
    $("#pwf").onsubmit = async e => { e.preventDefault();
      if ($("#pw1").value !== $("#pw2").value) return msg("The two passwords differ");
      try { await pfApi("password", { method: "POST", body: { new: $("#pw1").value } }); after(); } catch (err) { msg(err.message); } };
  };
  const draw = mode => {
    document.querySelectorAll("#lmode [data-m]").forEach(b => b.classList.toggle("on", b.dataset.m === mode)); msg("");
    if (mode === "in") {
      body.innerHTML = `<form id="lf"><input id="le" type="email" placeholder="Email" autocomplete="username" required style="width:100%;margin:8px 0 6px">
        <input id="lp" type="password" placeholder="Password" autocomplete="current-password" style="width:100%;margin-bottom:8px">
        <button class="btn" type="submit">Sign in</button></form>
        <div class="small" style="margin-top:10px">No password, or forgot it? <a href="#" id="lotp">Email me a sign-in code</a></div>`;
      $("#lf").onsubmit = async e => { e.preventDefault();
        if (!$("#lp").value) return sendCode($("#lf button"), { purpose: "login", email: $("#le").value });
        try { await pfApi("login", { method: "POST", body: { email: $("#le").value, password: $("#lp").value } }); await done(); }
        catch (err) { msg(err.message); } };
      $("#lotp").onclick = e => { e.preventDefault(); if (!$("#le").reportValidity()) return; sendCode($("#lf button"), { purpose: "login", email: $("#le").value }); };
    } else {
      body.innerHTML = `<form id="uf" class="upf">
        <input id="un" placeholder="Full name" autocomplete="name" required maxlength="80">
        <input id="ue" type="email" placeholder="Email" autocomplete="email" required>
        <input id="uph" type="tel" placeholder="Mobile number" autocomplete="tel" required maxlength="16">
        <div class="row2"><input id="ua" type="number" min="13" max="110" placeholder="Age" required>
          <select id="ug" required><option value="">Gender…</option>${GENDERS.map(g => `<option>${g}</option>`).join("")}</select></div>
        <label class="small consent"><input type="checkbox" id="uc" required> I agree that AASCANS keeps my name, email, mobile, age and gender
          to run my account, and records which pages, companies and searches I use on this site, so the site owner can improve it.
          Only the site owner sees these details; they are not sold or shared. To have them deleted, email ${OWNER_EMAIL}.</label>
        <button class="btn" type="submit">Email me a code</button></form>`;
      $("#uf").onsubmit = e => { e.preventDefault();
        sendCode($("#uf button"), { purpose: "signup", email: $("#ue").value, name: $("#un").value, phone: $("#uph").value,
          age: +$("#ua").value, gender: $("#ug").value, consent: $("#uc").checked }); };
    }
  };
  document.querySelectorAll("#lmode [data-m]").forEach(b => b.onclick = () => draw(b.dataset.m));
  draw(document.querySelector("#lmode .on").dataset.m);
}
// #/login: after signing in, back to the page the visitor was on (the page reloads so members' data is fetched)
async function loginPage(mode) {
  const me = await pfMe(true);
  const back = () => { const to = sessionStorage.getItem("aas_back") || "#/scans"; location.hash = to; location.reload(); };
  if (me && !me.off) { back(); return; }
  view.innerHTML = `<h2>Sign in to AASCANS</h2><div class="sub" style="margin-bottom:10px">Free. Members open every chart, setup and company,
    the rotation pages and downloads, and can build their own model portfolios.</div>` + loginBox("", mode === "up" ? "up" : "in");
  wireLogin(back);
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
const ADMIN = { days: 30 };
const tabName = p => (document.querySelector(`#nav a[data-p="${p}"]`) || {}).textContent || { co: "Company page", login: "Sign-in page", etf: "ETF page", admin: "Admin", invite: "Invite link" }[p] || p || "Pattern scans";
const when = t => (t ? esc(t.slice(0, 16).replace("T", " ")) : "—");
async function adminPage() {
  const me = await pfMe(true);
  if (!me || me.off) { view.innerHTML = me && me.off ? `<div class="note warn">${esc(me.msg)}</div>` : loginBox(); if (!me) wireLogin(adminPage); return; }
  if (me.role !== "admin") { view.innerHTML = `<div class="note warn">Admins only.</div>`; return; }
  const [{ users }, A] = await Promise.all([pfApi("admin/users"), pfApi(`admin/activity?days=${ADMIN.days}`)]);
  const week = new Date(Date.now() - 7 * 864e5).toISOString();
  const list = (rows, f) => rows.length ? `<table class="mini">${rows.map(r => `<tr><td>${f(r)}</td><td class="r">${r.n}</td><td class="r muted small">${r.u != null ? r.u + " people" : ""}</td></tr>`).join("")}</table>` : `<div class="muted small">Nothing yet.</div>`;
  view.innerHTML = `<h2>Admin</h2>
    <div class="sub">${users.length} accounts · ${users.filter(u => u.created_at > week).length} new in 7 days · ${users.filter(u => !u.active).length} blocked.
      Every member's sign-ins, sign-outs, pages, companies, charts, downloads and searches are recorded below (guests are not tracked).</div>
    <div class="controls" style="margin:8px 0">Period: ${[7, 30, 90, 365].map(d => `<button class="btn ${d === ADMIN.days ? "on" : ""}" data-days="${d}">${d} days</button>`).join("")}</div>
    <div class="grid g3">
      ${card("Most used tabs", list(A.tabs, r => esc(tabName(r.k))))}
      ${card("Most viewed companies", list(A.companies, r => { const [m, sy] = String(r.k).split(":"); return `<a href="#/co/${esc(m)}/${encodeURIComponent(sy || "")}">${esc(sy || r.k)}</a> <span class="muted small">${esc(m)}</span>`; }))}
      ${card("Most searched", list(A.searches, r => esc(r.k)))}
    </div>
    <section class="box"><h3>Members</h3><div class="tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Mobile</th><th class="r">Age</th><th>Gender</th>
      <th>Joined</th><th class="r">Sign-ins</th><th>Last sign-in</th><th>Last sign-out</th><th>Last active</th><th>Status</th><th></th></tr></thead><tbody>
      ${users.map(u => `<tr><td><a href="#" data-act="${u.id}">${esc(u.name || "—")}</a>${u.role === "admin" ? ` <span class="pill">admin</span>` : ""}</td><td>${esc(u.email)}</td>
        <td>${esc(u.phone || "—")}</td><td class="r">${u.age ?? "—"}</td><td>${esc(u.gender || "—")}</td><td>${when(u.created_at)}</td>
        <td class="r">${u.logins || 0}</td><td>${when(u.last_login)}</td><td>${when(u.last_logout)}</td><td>${when(u.last_seen)}</td>
        <td>${!u.active ? `<span class="neg">blocked</span>` : `<span class="pos">active</span>`}</td>
        <td class="nowrap"><button class="btn" data-act="${u.id}">Activity</button>${u.id === me.id ? ` <span class="muted small">you</span>` : `
          <button class="btn" data-a="${u.active ? "disable" : "enable"}" data-u="${u.id}">${u.active ? "Block" : "Unblock"}</button>
          <button class="btn" data-a="${u.role === "admin" ? "user" : "admin"}" data-u="${u.id}">${u.role === "admin" ? "Make member" : "Make admin"}</button>`}</td></tr>`).join("")}
    </tbody></table></div></section>
    <div id="adet"></div>
    <section class="box"><h3>Add a person yourself</h3><div class="small muted">Not needed normally: anyone can create an account with an email code. This makes a login and gives you a one-time link to send them.</div>
      <form id="af" class="controls"><input id="ae" type="email" placeholder="Email" required style="width:240px"><input id="an" placeholder="Name" maxlength="60" style="width:180px">
      <select id="ar"><option value="user">Member</option><option value="admin">Admin</option></select><button class="btn" type="submit">Create login</button></form><div id="alink"></div></section>`;
  document.querySelectorAll("[data-days]").forEach(b => b.onclick = () => { ADMIN.days = +b.dataset.days; adminPage(); });
  const showLink = (who, link) => { $("#alink").innerHTML = `<div class="note">Send this one-time link to <b>${esc(who)}</b> (valid 7 days; they set their own password):<br>
      <input readonly value="${esc(link)}" style="width:100%;margin-top:6px" onclick="this.select()"> <button class="btn" id="acopy">Copy</button></div>`;
    $("#acopy").onclick = () => navigator.clipboard.writeText(link); };
  $("#af").onsubmit = async e => { e.preventDefault();
    try { const r = await pfApi("admin/users", { method: "POST", body: { email: $("#ae").value, name: $("#an").value, role: $("#ar").value } });
      const em = $("#ae").value; await adminPage(); showLink(em, r.link); } catch (err) { alert(err.message); } };
  document.querySelectorAll("[data-a]").forEach(b => b.onclick = async () => {
    const u = users.find(x => x.id === +b.dataset.u), a = b.dataset.a;
    if (a === "disable" && !confirm(`Block ${u.name || u.email}? They are signed out at once and cannot sign in until you unblock them.`)) return;
    try { await pfApi(`admin/users/${u.id}`, { method: "POST", body: { action: a } }); await adminPage(); } catch (err) { alert(err.message); } });
  document.querySelectorAll("[data-act]").forEach(b => b.onclick = async e => { e.preventDefault();
    const u = users.find(x => x.id === +b.dataset.act), D = await pfApi(`admin/activity?user=${u.id}&days=${ADMIN.days}`);
    const label = { login: "Signed in", signup: "Created the account", logout: "Signed out", view: "Opened", search: "Searched", chart: "Opened a chart", download: "Downloaded" };
    const what = r => r.kind === "view" ? (r.page === "co" ? `company ${esc(r.item)}` : esc(tabName(r.page)) + (r.item ? ` · ${esc(r.item)}` : ""))
      : r.kind === "login" || r.kind === "signup" ? `with ${r.page === "otp" ? "an email code" : "a password"}` : esc([r.page, r.item].filter(Boolean).join(" · "));
    $("#adet").innerHTML = `<section class="box"><h3>${esc(u.name || u.email)}: last ${ADMIN.days} days</h3>
      <div class="sub">${esc(u.email)} · ${esc(u.phone || "")} · ${D.kinds.map(k => `${esc(label[k.k] || k.k)} ${k.n}`).join(" · ") || "no activity yet"}</div>
      <div class="grid g3">${card("Tabs", list(D.tabs, r => esc(tabName(r.k))))}${card("Companies", list(D.companies, r => esc(r.k)))}${card("Searches", list(D.searches, r => esc(r.k)))}</div>
      <h4>Timeline (latest 400)</h4><div class="tablewrap" style="max-height:420px"><table><tbody>
      ${D.timeline.map(r => `<tr><td class="nowrap">${when(r.at)}</td><td>${esc(label[r.kind] || r.kind)}</td><td>${what(r)}</td></tr>`).join("")}</tbody></table></div></section>`;
    $("#adet").scrollIntoView({ behavior: "smooth" }); });
}
