/* AASCANS: router and the pattern-scan page.
   Speed: the list of each timeframe is a small file shown at once; cards are added 48 at a time as you scroll, and each
   card's chart is fetched and drawn only when the card is on screen. Filtering never redraws charts that are already
   drawn, and typing in the search box waits for a pause before filtering. */
"use strict";

// ------------------------------------------------------------------ router
const ROUTES = { "scans": scansPage, "etf-scan": etfScanPage, "etf": etfPage, "rotation-in": rotationInPage, "rotation-us": rotationUsPage,
  "screener-in": () => screenerPage("in"), "screener-us": () => screenerPage("us"), "co": (m, s) => companyPage(m, s),
  "portfolios": modelsPage, "my": myPage, "invite": t => invitePage(t), "admin": adminPage, "news": newsPage,
  "sectors": (m, g) => sectorsPage(m, g), "world": marketsPage, "flows": flowsPage, "login": loginPage };
let META = {};
// tabs that are for members only (the server refuses their data to guests too)
const MEMBER_PAGES = { "etf-scan": "The ETF scan is for members. Sign in to get full access (free).",
  "etf": "The ETF scan is for members. Sign in to get full access (free).",
  "portfolios": "Model portfolios are for members. Sign in to get full access (free).",
  "my": "My portfolios needs an account. Sign in to get full access (free)." };
async function route() {
  const [page, ...args] = (location.hash.replace(/^#\/?/, "") || "scans").split("/");
  document.querySelectorAll("#nav a").forEach(a => a.classList.toggle("on", a.dataset.p === page || (page === "etf" && a.dataset.p === "etf-scan")));
  disposeCharts(); closeModal(); closeDrawer(); scanObs.disconnect(); moreObs.disconnect();
  view.innerHTML = `<div class="loading">Loading…</div>`;
  const A = args.map(a => decodeURIComponent(a || ""));
  if (!["login", "invite"].includes(page)) sessionStorage.setItem("aas_back", location.hash || "#/scans");
  track("view", page, page === "co" ? `${A[0]}:${A[1]}` : A.filter(Boolean).join("/"));
  try {
    if (page !== "login" && page !== "invite") await pfMe().catch(() => null);           // who is signed in, before any lock
    if (isGuest() && MEMBER_PAGES[page]) { view.innerHTML = lockCard(MEMBER_PAGES[page]); window.scrollTo(0, 0); return; }
    await (ROUTES[page] || scansPage)(...A);
  }
  catch (e) { view.innerHTML = e.locked ? lockCard(e.message) : `<div class="note warn">This page could not load: ${esc(e.message || e)}</div>`; }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
document.addEventListener("keydown", e => { if (e.key === "Escape") { closeModal(); closeDrawer(); } });
$("#modal").onclick = e => { if (e.target.id === "modal") closeModal(); };
function closeModal() { $("#modal").classList.remove("on"); liveStop(); }
function closeDrawer() { $("#drawer").classList.remove("on"); }
window.closeModal = closeModal; window.closeDrawer = closeDrawer;

// ------------------------------------------------------------------ candlestick chart (canvas, no library)
function drawCandles(cv, row, ch) {
  const candles = ch.c || [], e50 = ch.e50 || [], e200 = ch.e200 || [], vol = ch.v || [], level = row.level, hi52 = row.hi52;
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  cv.width = W * dpr; cv.height = H * dpr;
  const x = cv.getContext("2d"); x.scale(dpr, dpr); x.clearRect(0, 0, W, H);
  if (!candles.length) return;
  const padT = 8, padL = 6, padR = 54, padB = 6, gap = 6, volH = Math.max(24, H * 0.2), priceBot = H - volH - gap - padB;
  const n = candles.length, cw = (W - padL - padR) / n, bw = Math.max(1, Math.min(10, cw * 0.62)), cx = i => padL + cw * (i + 0.5);
  let lo = Infinity, hi = -Infinity;
  for (const c of candles) { lo = Math.min(lo, c[3]); hi = Math.max(hi, c[2]); }
  if (level) { lo = Math.min(lo, level); hi = Math.max(hi, level); }
  if (hi52) hi = Math.max(hi, hi52);
  for (const v of e50) if (v) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (const v of e200) if (v) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const span = (hi - lo) || 1; lo -= span * 0.04; hi += span * 0.04;
  const y = v => padT + (hi - v) / (hi - lo) * (priceBot - padT);
  let vmax = 0; for (const v of vol) if (v > vmax) vmax = v;
  if (vmax > 0) {
    const vTop = priceBot + gap, vBot = H - padB;
    for (let i = 0; i < n; i++) { const up = candles[i][4] >= candles[i][1], vh = (vol[i] / vmax) * (vBot - vTop);
      x.fillStyle = up ? "rgba(40,199,133,.40)" : "rgba(255,95,95,.40)"; x.fillRect(cx(i) - bw / 2, vBot - vh, bw, Math.max(0.5, vh)); }
  }
  const hline = (v, col, dash, txt) => { x.strokeStyle = col; x.setLineDash(dash); x.lineWidth = 1; x.beginPath(); x.moveTo(padL, y(v)); x.lineTo(W - padR, y(v)); x.stroke();
    x.setLineDash([]); x.fillStyle = col; x.font = "10px Inter,sans-serif"; x.fillText(txt, W - padR + 3, y(v) + 3); };
  if (hi52) hline(hi52, "#8a6dff", [2, 3], "52wH " + hi52.toFixed(1));
  if (level) hline(level, "#ffc24b", [4, 3], level.toFixed(1));
  const line = (s, col) => { let on = false; x.strokeStyle = col; x.lineWidth = 1.4; x.beginPath();
    for (let i = 0; i < n; i++) { const v = s[i]; if (!v) continue; if (!on) { x.moveTo(cx(i), y(v)); on = true; } else x.lineTo(cx(i), y(v)); } if (on) x.stroke(); };
  line(e200, "#4aa3ff"); line(e50, "#ffb02e");
  for (let i = 0; i < n; i++) {
    const c = candles[i], X = cx(i), up = c[4] >= c[1], col = up ? "#28c785" : "#ff5f5f";
    x.strokeStyle = col; x.fillStyle = col; x.lineWidth = 1; x.beginPath(); x.moveTo(X, y(c[2])); x.lineTo(X, y(c[3])); x.stroke();
    const yo = y(c[1]), yc = y(c[4]); x.fillRect(X - bw / 2, Math.min(yo, yc), bw, Math.max(1, Math.abs(yc - yo)));
  }
  const last = candles[n - 1][4]; x.fillStyle = "#cdd6e0"; x.font = "10px Inter,sans-serif"; x.fillText(last.toFixed(1), W - padR + 3, y(last) + 3);
  x.font = "9px Inter,sans-serif"; x.fillStyle = "#ffb02e"; x.fillText("EMA 50", padL + 2, padT + 9); x.fillStyle = "#4aa3ff"; x.fillText("EMA 200", padL + 2, padT + 20);
}

// chart files: at most 6 downloads at a time, newest requests first (the cards the user is looking at)
const chartQ = []; let chartActive = 0;
function chartFile(tf, fid) { return getJSON(`data/charts/${tf}/${fid}.json`); }
function queueChart(job) { chartQ.push(job); pump(); }
function pump() {
  while (chartActive < 6 && chartQ.length) {
    const job = chartQ.pop();
    if (!job.card.isConnected) continue;
    chartActive++;
    chartFile(job.tf, job.row.f).then(ch => { job.card._ch = ch; drawCandles(job.card.querySelector("canvas"), job.row, ch); })
      .catch(e => { if (e.locked) job.card.querySelector("canvas").outerHTML = `<div class="cv lockmini">🔒 Sign in to open this chart</div>`; }).finally(() => { chartActive--; pump(); });
  }
}
const scanObs = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return;
  const card = e.target; scanObs.unobserve(card);
  if (!card._ch) queueChart({ card, row: card._row, tf: card._tf });
}), { rootMargin: "300px 0px" });
const moreObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting && e.target._more) e.target._more(); }), { rootMargin: "800px 0px" });

// ------------------------------------------------------------------ pattern-scan page
const SS = { tf: "weekly", mkt: "all", pat: "", sort: "brk", brkonly: false, q: "", ind: { rd: "", rw: "", ad: "", aw: "" } };
// RSI / ADX (14) filters: minimums on the daily and weekly readings (every row carries both)
const SS_IND = [["rd", "RSI daily"], ["rw", "RSI weekly"], ["ad", "ADX daily"], ["aw", "ADX weekly"]];
const PAGE = 48;
async function scansPage() {
  META = await getJSON("data/meta.json").catch(() => ({}));
  const gen = (META.generated || []).join(" · ");
  $("#gen").textContent = gen ? "updated " + gen : ""; $("#footgen").textContent = gen ? " Last scan: " + gen + "." : "";
  view.innerHTML = `
  <div class="statbar" id="stats"></div>
  <div class="controls">
    <span class="seg" id="tfseg"><button data-tf="weekly">Weekly</button><button data-tf="daily">Daily</button></span>
    <select id="mkt"><option value="all">All markets</option><option value="IN">India · Nifty 750 + IPOs</option><option value="US">US · S&amp;P 500</option><option value="R3000">US · Russell 3000</option>
      <optgroup label="ETF charts (every ETF, pattern or not)"><option value="EIN">ETFs · India</option><option value="ECO">ETFs · Countries (one per country)</option><option value="EUS">ETFs · US</option><option value="ETF">ETFs · all</option></optgroup></select>
    <select id="pat"><option value="">All patterns</option></select>
    <select id="sort"><option value="brk">Sort: breakouts</option><option value="conf">Sort: confidence</option><option value="sym">Sort: symbol</option>
      <option value="rd">Sort: RSI daily</option><option value="rw">Sort: RSI weekly</option><option value="ad">Sort: ADX daily</option><option value="aw">Sort: ADX weekly</option></select>
    <label class="chk"><input type="checkbox" id="brkonly"> Breakouts only</label>
    <input id="q" placeholder="Search symbol…" autocomplete="off">
  </div>
  <div class="controls" id="indf" title="RSI and ADX (14 periods). Leave a box empty for no limit.">
    ${SS_IND.map(([k, t]) => `<label class="small muted">${t} ≥ <input class="n" type="number" min="0" max="100" step="1" data-ind="${k}" value="${SS.ind[k]}" style="width:64px"></label>`).join("")}
    <span class="small muted">e.g. a pin bar with RSI daily ≥ 60 and ADX daily ≥ 25</span>
  </div>
  <div class="pgrid" id="grid"></div><div class="sentinel" id="more"></div>
  <div class="empty" id="empty" hidden>No matches for these filters.</div>`;
  $("#mkt").value = SS.mkt; $("#sort").value = SS.sort; $("#brkonly").checked = SS.brkonly; $("#q").value = SS.q;
  $("#tfseg").querySelectorAll("button").forEach(b => { b.classList.toggle("on", b.dataset.tf === SS.tf); b.onclick = () => { SS.tf = b.dataset.tf; $("#tfseg").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); loadFrame(); }; });
  $("#mkt").onchange = e => { const was = isEtfMkt(SS.mkt); SS.mkt = e.target.value; if (was !== isEtfMkt(SS.mkt)) loadFrame(); else renderScans(); };
  $("#pat").onchange = e => { SS.pat = e.target.value; renderScans(); };
  $("#sort").onchange = e => { SS.sort = e.target.value; renderScans(); };
  $("#brkonly").onchange = e => { SS.brkonly = e.target.checked; renderScans(); };
  $("#q").oninput = debounce(e => { SS.q = e.target.value.trim().toUpperCase(); renderScans(); }, 150);
  document.querySelectorAll("#indf [data-ind]").forEach(i => i.oninput = debounce(() => { SS.ind[i.dataset.ind] = i.value; renderScans(); }, 200));
  await loadFrame();
}
let FRAME = [];
const ETF_MKTS = ["EIN", "ECO", "EUS"];
const isEtfMkt = m => m === "ETF" || ETF_MKTS.includes(m);
async function loadFrame() {
  const etf = isEtfMkt(SS.mkt), file = `data/scans/${etf ? "etf_" : ""}${SS.tf}.json`;
  $("#grid").innerHTML = `<div class="loading" style="grid-column:1/-1">Loading the ${SS.tf} ${etf ? "ETF charts" : "scan"}…</div>`;
  try { FRAME = await getJSON(file); }
  catch (e) { $("#grid").innerHTML = `<div class="note warn" style="grid-column:1/-1">No ${SS.tf} scan yet (${esc(e.message)}).</div>`; return; }
  const pats = [...new Set(FRAME.flatMap(r => r.p.map(p => p[0])))].sort();
  $("#pat").innerHTML = `<option value="">All patterns</option>` + pats.map(p => `<option ${p === SS.pat ? "selected" : ""}>${esc(p)}</option>`).join("");
  if (!pats.includes(SS.pat)) SS.pat = "";
  const brk = FRAME.reduce((s, r) => s + r.brk, 0);
  const total = LOCKED_TOTAL[file];
  $("#stats").innerHTML = total ? `Showing the first <b>${FRAME.length}</b> of <b>${total.toLocaleString()}</b> ${SS.tf} ${etf ? "ETF charts" : "setups"}. <a href="#/login"><b>Sign in (free)</b></a> to see them all.`
    : etf ? `${SS.tf === "weekly" ? "Weekly" : "Daily"} ETF charts: <b>${FRAME.length.toLocaleString()}</b> ETFs · <b>${FRAME.filter(r => r.p.length).length}</b> with a pattern · <b class="hot">${brk.toLocaleString()}</b> breakouts. ETFs with a pattern come first; the rest show their chart only.`
    : `${SS.tf === "weekly" ? "Weekly" : "Daily"}: <b>${FRAME.length.toLocaleString()}</b> stocks with a pattern · <b class="hot">${brk.toLocaleString()}</b> breakouts · ${(META.universe || 0).toLocaleString()} scanned`;
  renderScans();
}
function scanList() {
  const { mkt, pat, q, brkonly, sort } = SS;
  const rows = FRAME.filter(r => {
    if (mkt === "IN" && r.m !== "IN") return false;
    if (mkt === "US" && r.m !== "US") return false;
    if (mkt === "R3000" && !(r.m === "US" || r.m === "US2")) return false;
    if (ETF_MKTS.includes(mkt) && r.m !== mkt) return false;
    if (q && !r.s.includes(q) && !(r.n || "").toUpperCase().includes(q)) return false;
    if (brkonly && !r.brk) return false;
    if (pat && !r.p.some(p => p[0] === pat)) return false;
    for (const [k] of SS_IND) { const lim = SS.ind[k]; if (lim !== "" && !(typeof r[k] === "number" && r[k] >= Number(lim))) return false; }
    return true;
  });
  if (sort === "sym") rows.sort((a, b) => a.s < b.s ? -1 : 1);
  else if (sort === "conf") rows.sort((a, b) => b.conf - a.conf);
  else if (SS_IND.some(([k]) => k === sort)) rows.sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
  else rows.sort((a, b) => (b.brk - a.brk) || (b.conf - a.conf));
  return rows;
}
function renderScans() {
  const rows = scanList(), grid = $("#grid"), more = $("#more");
  grid.innerHTML = ""; $("#empty").hidden = rows.length > 0;
  let shown = 0;
  const add = () => {
    const frag = document.createDocumentFragment();
    rows.slice(shown, shown + PAGE).forEach(r => frag.appendChild(scanCard(r)));
    shown += PAGE; grid.appendChild(frag);
    more._more = shown < rows.length ? add : null;
  };
  add(); moreObs.observe(more);
}
function scanCard(r) {
  const d = document.createElement("div"); d.className = "pcard"; d._row = r; d._tf = SS.tf;
  d.innerHTML = `<div class="crow"><div><span class="sym">${esc(r.s)}</span> <span class="co">${esc(r.n || "")}</span></div><span class="px">${esc(r.cur || "₹")}${r.last}</span></div>
    <div class="chips">${r.p.length ? "" : `<span class="chip">no pattern now · chart only</span>`}${r.p.map(p => `<span class="chip${p[1] ? " brk" : ""}">${p[1] ? "▲ " : ""}${esc(p[0])}</span>`).join("")}</div>
    <canvas class="cv"></canvas>${r.p.length ? `<div class="conf">confidence <b>${r.conf.toFixed(2)}</b> · ${r.brk} breakout(s)</div>
    <div class="conf">${scInd(r)}</div>` : `<div class="conf">${r.hi52 ? `52-week high <b>${esc(r.cur || "₹")}${r.hi52}</b>` : "&nbsp;"}</div>`}`;
  d.onclick = () => openScan(r, SS.tf);
  scanObs.observe(d);
  return d;
}
const _iv = v => (typeof v === "number" ? Math.round(v) : "—");
function scInd(r) { return `RSI <b>${_iv(r.rd)}</b> d / <b>${_iv(r.rw)}</b> w · ADX <b>${_iv(r.ad)}</b> d / <b>${_iv(r.aw)}</b> w`; }
async function openScan(r, tf) {
  const s = $("#sheet");
  s.classList.toggle("small", !!isGuest());
  if (isGuest()) {                                  // guests: the card's chart only; the full-size window is for members
    s.innerHTML = `<button class="btn close" onclick="closeModal()">✕ close</button><h2>${esc(r.s)} <span class="co">${esc(r.n || "")}</span></h2>
      ${lockCard("The full chart, live price and pattern details are for members. Sign in to unlock (free).", true)}`;
    $("#modal").classList.add("on"); track("chart", tf, `${r.m}:${r.s}`); return;
  }
  s.innerHTML = `<button class="btn close" onclick="closeModal()">✕ close</button><h2>${esc(r.s)} <span class="co">${esc(r.n || "")}</span></h2>
    <div class="px">${esc(r.cur || "₹")}${r.last} · ${tf} · confidence ${r.conf.toFixed(2)}${r.hi52 ? ` · 52w high ${esc(r.cur || "₹")}${r.hi52}` : ""} · ${scInd(r)}</div>
    <div class="px" id="live-px"></div>
    ${ETF_MKTS.includes(r.m) ? "" : `<a class="btn small" href="#/co/${r.m === "IN" ? "IN" : "US"}/${encodeURIComponent(r.s)}" style="margin:8px 0;display:inline-block">Open company page: fundamentals, rotation, peers →</a>`}
    <canvas class="cv"></canvas><ul class="plist" id="plist"></ul>`;
  $("#modal").classList.add("on");
  const ys = r.m === "IN" || r.m === "EIN" ? r.s + ".NS" : r.s.replace(/\./g, "-");
  liveEvery(async () => { const q = (await liveQuotes([ys]))[ys], el = $("#live-px"); if (el) el.innerHTML = liveLine(q, r.cur || "₹"); });
  track("chart", tf, `${r.m}:${r.s}`);
  let lockMsg = "";
  const ch = await chartFile(tf, r.f).catch(e => { if (e.locked) lockMsg = e.message; return null; });
  if (!ch) { if (lockMsg) s.querySelector("canvas").outerHTML = lockCard(lockMsg, true); return; }
  drawCandles(s.querySelector("canvas"), r, ch);
  const det = Object.fromEntries(ch.d || []);
  $("#plist").innerHTML = r.p.map(p => `<li><span class="pn">${p[1] ? "▲ " : ""}${esc(p[0])}</span> <span class="conf">(${p[2].toFixed(2)})</span><br><span class="muted small">${esc(det[p[0]] || "")}</span></li>`).join("");
}
// redraw only the charts already drawn and on screen when the window size changes
window.addEventListener("resize", debounce(() => document.querySelectorAll(".pcard").forEach(c => {
  if (!c._ch) return; const b = c.getBoundingClientRect(); if (b.bottom > 0 && b.top < innerHeight) drawCandles(c.querySelector("canvas"), c._row, c._ch);
}), 200));

wireSearch();
route();
pfMe();          // login line in the nav
