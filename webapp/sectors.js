/* Sectors: for every industry, who is gaining market share, expanding margins and growing fastest, how concentrated it
   is (monopoly / duopoly / oligopoly / fragmented), and the company events from filings (launches, new markets, new
   plants, approvals, orders, M&A). Worked out in the page from the screener table (6 years of sales, margins, ROCE)
   and /api/events. India groups by sub-industry (188 groups), the US by industry (142). #/sectors/IN, #/sectors/IN/<group> */
"use strict";

const SEC_KEY = { in: "Sub-industry", us: "Industry" }, SEC_PARENT = { in: "Industry", us: "Sector" };
const SEC_TAGS = [["launch", "Product launches"], ["market", "New markets / exports"], ["capacity", "Capacity / new plants"],
  ["approval", "Regulatory approvals"], ["order", "Order wins"], ["mna", "Acquisitions / M&A"]];
const SEC_STRUCT = {
  "Dominant leader": "One listed company has half or more of the group's sales: close to a monopoly among listed peers.",
  "Duopoly": "Two listed companies hold 70% or more of the group's sales.",
  "Oligopoly": "The four largest listed companies hold 60% or more of the group's sales.",
  "Moderately concentrated": "A few large players, but no small group dominates.",
  "Fragmented": "Sales are spread across many companies; no one has a large share.",
  "Too few companies": "Fewer than 3 listed companies with sales data." };
const SEC = { k: "in", q: "", sort: "sales" };

const secNum = v => (typeof v === "number" && isFinite(v) ? v : null);
const secPP = (v, d = 1) => (v == null ? `<span class="muted">—</span>` : `<span class="num ${sign(v)}">${v > 0 ? "+" : ""}${v.toFixed(d)}</span>`);
const secPct = (v, d = 1) => (v == null ? `<span class="muted">—</span>` : `${(v * 100).toFixed(d)}%`);
const secMoney = (k, v) => (v == null ? "—" : k === "in" ? `₹${scMoney(k, v)} Cr` : scMoney(k, v));

// every group with its companies and the figures the page shows
function secGroups(k, T) {
  const ix = Object.fromEntries(T.cols.map((c, i) => [c, i])), g = new Map();
  const v = (r, c) => (ix[c] == null ? null : r[ix[c]]);
  for (const r of T.rows) {
    const name = v(r, SEC_KEY[k]);
    if (!name || scNA(name)) continue;
    if (!g.has(name)) g.set(name, { name, parent: v(r, SEC_PARENT[k]) || "", sector: v(r, "Sector") || "", co: [] });
    g.get(name).co.push({ s: String(r[0]), n: v(r, "Name") || r[0], sub: k === "in" ? "" : (v(r, "Sub-industry") || ""),
      s0: secNum(v(r, "Sales FY0")), s4: secNum(v(r, "Sales FY-4")), s5: secNum(v(r, "Sales FY-5")),
      o0: secNum(v(r, "OPM FY0")), o4: secNum(v(r, "OPM FY-4")), r0: secNum(v(r, "ROCE FY0")), r4: secNum(v(r, "ROCE FY-4")),
      c5: secNum(v(r, "Sales CAGR 5Y %")), c3: secNum(v(r, "Sales CAGR 3Y %")), p5: secNum(v(r, "Profit CAGR 5Y %")),
      de: secNum(v(r, "D/E")), fy: v(r, "Latest FY"), d0: secNum(v(r, "Debt FY0")), d4: secNum(v(r, "Debt FY-4")),
      gy: secNum(v(r, "Rev Growth YoY %")), py: secNum(v(r, "Profit Growth YoY %")), fq: secNum(v(r, k === "in" ? "FII Chg QoQ" : "Inst Chg QoQ")), a0: secNum(v(r, "ROA FY0")), a4: secNum(v(r, "ROA FY-4")),
      fin: !!v(r, "Financial Co") && v(r, "Financial Co") !== "NO" });
  }
  for (const G of g.values()) {
    const C = G.co, pos = x => x != null && x > 0;
    const tot0 = C.reduce((a, c) => a + (pos(c.s0) ? c.s0 : 0), 0);
    const both = C.filter(c => pos(c.s0) && pos(c.s5));                    // same companies then and now: fair shares
    const b0 = both.reduce((a, c) => a + c.s0, 0), b5 = both.reduce((a, c) => a + c.s5, 0);
    C.forEach(c => {
      c.sh = pos(c.s0) && tot0 ? c.s0 / tot0 : null;
      c.dsh = pos(c.s0) && pos(c.s5) && b0 && b5 ? (c.s0 / b0 - c.s5 / b5) * 100 : null;    // percentage points
      c.sh5 = pos(c.s5) && b5 && pos(c.s0) ? c.s5 / b5 : null;
      c.do = c.o0 != null && c.o4 != null ? c.o0 - c.o4 : null;
      c.dr = c.r0 != null && c.r4 != null ? c.r0 - c.r4 : null;
      c.da = c.a0 != null && c.a4 != null ? c.a0 - c.a4 : null;
      c.ddp = !c.fin && c.d0 != null && c.d4 != null && c.d4 > 0 ? (c.d0 / c.d4 - 1) * 100 : null;   // debt change over 4 years, %
    });
    G.fin = C.filter(c => c.fin).length > C.length / 2;                  // lenders / insurers: operating margin means little
    G.tot = tot0 || null;
    G.cagr = b0 && b5 && both.length ? Math.pow(b0 / b5, 1 / 5) - 1 : null;
    const wm = (o, s) => { const xs = C.filter(c => c[o] != null && pos(c[s])); const w = xs.reduce((a, c) => a + c[s], 0);
      return w ? xs.reduce((a, c) => a + c[o] * c[s], 0) / w : null; };
    G.opm = G.fin ? null : wm("o0", "s0"); G.opm4 = G.fin ? null : wm("o4", "s4");
    G.dopm = G.opm != null && G.opm4 != null ? G.opm - G.opm4 : null;
    const sh = C.map(c => c.sh).filter(x => x != null).sort((a, b) => b - a);
    G.n = sh.length; G.hhi = Math.round(sh.reduce((a, x) => a + x * x, 0) * 10000);
    G.top = [...C].filter(c => c.sh != null).sort((a, b) => b.sh - a.sh);
    const t1 = sh[0] || 0, t2 = (sh[0] || 0) + (sh[1] || 0), t4 = sh.slice(0, 4).reduce((a, x) => a + x, 0);
    G.struct = sh.length < 3 ? "Too few companies" : t1 >= 0.5 ? "Dominant leader" : t2 >= 0.7 && (sh[1] || 0) >= 0.15 ? "Duopoly"
      : t4 >= 0.6 ? "Oligopoly" : G.hhi < 1000 ? "Fragmented" : "Moderately concentrated";
    G.t2 = t2; G.t4 = t4;
    const s5 = C.map(c => c.sh5).filter(x => x != null).sort((a, b) => b - a);
    G.t4old = s5.length >= 4 ? s5.slice(0, 4).reduce((a, x) => a + x, 0) : null;
    G.hasDebt = C.some(c => c.d0 != null);
    const dd = C.filter(c => !c.fin && c.d0 != null && c.d4 != null);
    G.debt0 = dd.reduce((a, c) => a + c.d0, 0); G.debt4 = dd.reduce((a, c) => a + c.d4, 0);
    G.gainer = [...C].filter(c => c.dsh != null).sort((a, b) => b.dsh - a.dsh)[0] || null;
  }
  return [...g.values()];
}

async function sectorsPage(mkt, group) {
  const k = (mkt || (SEC.k === "us" ? "US" : "IN")).toLowerCase() === "us" ? "us" : "in";
  SEC.k = k;
  const T = await scLoad(k);
  const G = secGroups(k, T);
  if (group) {
    const grp = G.find(x => x.name === group);
    if (grp && !previewOk("sector", k + ":" + group, PREVIEW.sectors)) { view.innerHTML = lockCard(`The free preview opens ${PREVIEW.sectors} sector pages. Sign in to get full access (free).`); return; }
    return sectorPage(k, grp, T);
  }
  const draw = () => {
    const q = SEC.q.toLowerCase();
    const rows = G.filter(x => !q || x.name.toLowerCase().includes(q) || x.parent.toLowerCase().includes(q) || x.sector.toLowerCase().includes(q));
    const by = { sales: x => x.tot || 0, cagr: x => x.cagr ?? -9, dopm: x => x.dopm ?? -99, n: x => x.n, hhi: x => x.hhi }[SEC.sort];
    rows.sort((a, b) => by(b) - by(a));
    $("#sec-body").innerHTML = rows.map(x => `<tr class="click" data-g="${esc(x.name)}"><td><b>${esc(x.name)}</b><div class="tiny muted">${esc(x.parent)}</div></td>
      <td class="r">${x.n}</td><td class="r num">${secMoney(k, x.tot)}</td><td class="r">${x.cagr == null ? "—" : pctP(x.cagr * 100, 1)}</td>
      <td class="r">${x.opm == null ? "—" : x.opm.toFixed(1) + "%"}</td><td class="r">${secPP(x.dopm)}</td>
      <td><span class="pill" title="${esc(SEC_STRUCT[x.struct])}">${esc(x.struct)}</span></td>
      <td>${x.top[0] ? `${esc(x.top[0].s)} <span class="muted small">${secPct(x.top[0].sh, 0)}</span>` : "—"}</td>
      <td>${x.gainer && x.gainer.dsh > 0 ? `${esc(x.gainer.s)} <span class="small">${secPP(x.gainer.dsh)} pts</span>` : "—"}</td></tr>`).join("");
    document.querySelectorAll("#sec-body [data-g]").forEach(tr => tr.onclick = () => (location.hash = `#/sectors/${k.toUpperCase()}/${encodeURIComponent(tr.dataset.g)}`));
  };
  view.innerHTML = `
    <div class="note">Every ${k === "in" ? "sub-industry" : "industry"} of the ${k === "in" ? "India" : "US"} screener: its listed companies' combined sales,
      growth and margin, how concentrated it is, its largest company and who gained the most <b>market share</b> over 5 years
      (share of the group's sales). Click a row for the leaderboards, the full company table and the latest company events.
      Shares are among the listed companies on this site, not the whole market.</div>
    <div class="controls">
      <div class="seg" id="sec-k">${["in", "us"].map(x => `<button data-k="${x}" class="${x === k ? "on" : ""}">${x === "in" ? "India" : "US"}</button>`).join("")}</div>
      <input id="sec-q" placeholder="Filter: pharma, bank, cement…" value="${esc(SEC.q)}" style="width:240px">
      <select id="sec-sort">${[["sales", "Sort: biggest sales"], ["cagr", "Sort: fastest growth"], ["dopm", "Sort: margin expanding"], ["n", "Sort: most companies"], ["hhi", "Sort: most concentrated"]]
        .map(([v, t]) => `<option value="${v}" ${v === SEC.sort ? "selected" : ""}>${t}</option>`).join("")}</select>
    </div>
    <section class="box"><div class="tablewrap"><table><thead><tr><th>${k === "in" ? "Sub-industry" : "Industry"}</th><th class="r">Companies</th>
      <th class="r">Sales (latest FY)</th><th class="r">Sales growth 5y (a year)</th><th class="r">Margin (OPM)</th><th class="r">Margin change 5y (pts)</th>
      <th>Structure</th><th>Largest (share)</th><th>Biggest share gain 5y</th></tr></thead><tbody id="sec-body"></tbody></table></div></section>`;
  document.querySelectorAll("#sec-k [data-k]").forEach(b => b.onclick = () => (location.hash = `#/sectors/${b.dataset.k.toUpperCase()}`));
  $("#sec-q").oninput = debounce(e => { SEC.q = e.target.value.trim(); draw(); }, 150);
  $("#sec-sort").onchange = e => { SEC.sort = e.target.value; draw(); };
  draw();
}

function sectorPage(k, G, T) {
  const M = k.toUpperCase();
  if (!G) { view.innerHTML = `<div class="note warn">No such group. <a href="#/sectors/${M}">All sectors</a></div>`; return; }
  const C = G.co, co = s => `<a href="#/co/${M}/${encodeURIComponent(s)}"><b>${esc(s)}</b></a>`;
  const top = (key, n = 5, asc = false, keep = () => true) => C.filter(c => c[key] != null && keep(c)).sort((a, b) => asc ? a[key] - b[key] : b[key] - a[key]).slice(0, n);
  const real = c => c.sh != null && c.sh >= 0.005;                       // ignore companies with under 0.5% of the group's sales
  const board = (title, list, show, sub) => card(title, list.length ? `<table class="lb"><tbody>${list.map((c, i) => `<tr><td class="muted">${i + 1}</td>
      <td>${co(c.s)} <span class="muted small">${esc(String(c.n).slice(0, 34))}</span></td><td class="r">${show(c)}</td></tr>`).join("")}</tbody></table>`
      : `<div class="muted small">Not enough data.</div>`, sub);
  const bars = G.top.slice(0, 8).map(c => `<div class="shrow"><span class="shn">${co(c.s)}</span>
      <span class="shbar"><i style="width:${(c.sh * 100).toFixed(1)}%"></i>${c.sh5 != null ? `<b title="5 years ago" style="left:${(c.sh5 * 100).toFixed(1)}%"></b>` : ""}</span>
      <span class="shv">${secPct(c.sh)} ${c.dsh != null ? `<span class="small">(${secPP(c.dsh)} pts)</span>` : ""}</span></div>`).join("");
  view.innerHTML = `
    <div class="spread"><div><a href="#/sectors/${M}" class="small">← All ${k === "in" ? "sub-industries" : "industries"}</a>
      <h2 style="margin:4px 0">${esc(G.name)}</h2><div class="small muted">${esc(G.parent)}${G.sector && G.sector !== G.parent ? " · " + esc(G.sector) : ""} · ${G.n} listed companies with sales data</div></div></div>
    <div class="grid g4" style="margin:10px 0">
      <div class="kpi"><div class="tiny muted">Structure</div><div class="mid">${esc(G.struct)}</div><div class="tiny muted">${esc(SEC_STRUCT[G.struct])} Top 2: ${secPct(G.t2, 0)} · top 4: ${secPct(G.t4, 0)} · HHI ${G.hhi.toLocaleString()}</div></div>
      <div class="kpi"><div class="tiny muted">Combined sales, latest FY</div><div class="mid num">${secMoney(k, G.tot)}</div></div>
      <div class="kpi"><div class="tiny muted">Sales growth, 5 years (a year)</div><div class="mid">${G.cagr == null ? "—" : pctP(G.cagr * 100, 1)}</div></div>
      <div class="kpi"><div class="tiny muted">Margin (sales-weighted OPM)</div><div class="mid">${G.fin ? `<span class="small muted">not meaningful for lenders: see ROA below</span>` : G.opm == null ? "—" : G.opm.toFixed(1) + "%"}</div>
        <div class="tiny muted">${G.dopm == null ? "" : `${G.dopm >= 0 ? "Up" : "Down"} ${Math.abs(G.dopm).toFixed(1)} pts from ${G.opm4.toFixed(1)}% 4 years earlier`}</div></div>
    </div>
    ${card("Market share: the largest companies", bars || `<div class="muted small">No sales data.</div>`, "Bar = share of the group's sales in the latest year; thin mark = share 5 years earlier; (pts) = change. "
      + "Consolidated sales: a parent that consolidates a listed subsidiary (e.g. Grasim with UltraTech) counts the subsidiary's sales too, and conglomerates count all their businesses.")}
    <div id="sec-note"></div><div id="sec-kpi"></div>
    <div class="grid g2" style="margin-top:14px">
      ${board("Gaining market share", top("dsh", 5, false, c => c.dsh > 0), c => `${secPP(c.dsh)} pts`, "Change in share of the group's sales over 5 years")}
      ${board("Losing market share", top("dsh", 5, true, c => c.dsh < 0), c => `${secPP(c.dsh)} pts`, "Same measure, largest falls")}
      ${G.fin ? board("Improving ROA", top("da", 5, false, c => real(c) && c.da > 0), c => `${secPP(c.da, 2)} pts <span class="muted small">→ ${c.a0}%</span>`, "Return on assets now vs 4 years earlier (for lenders and insurers, in place of operating margin)")
        : board("Expanding margins", top("do", 5, false, c => real(c) && c.do > 0), c => `${secPP(c.do)} pts <span class="muted small">→ ${c.o0}%</span>`, "Operating margin now vs 4 years earlier (companies with 0.5%+ of the group's sales)")}
      ${board("Fastest sales growth", top("c5", 5, false, real), c => `${pctP(c.c5, 1)}/yr <span class="muted small">3y ${c.c3 == null ? "—" : pctP(c.c3, 0)}</span>`, "Sales CAGR, 5 years (3 years alongside)")}
      ${board("Fastest profit growth", top("p5", 5, false, real), c => `${pctP(c.p5, 1)}/yr`, "Profit CAGR, 5 years")}
      ${G.fin ? "" : G.hasDebt ? board("Reducing debt", top("ddp", 5, true, c => real(c) && c.ddp < 0 && c.d4 - c.d0 >= 0.01 * (c.s0 || 0)),
          c => `${pctP(c.ddp, 0)} <span class="muted small">${secMoney(k, c.d4)} → ${secMoney(k, c.d0)}</span>`,
          `Borrowings now vs 4 years earlier (cut by at least 1% of sales). Group: ${secMoney(k, G.debt4)} → ${secMoney(k, G.debt0)}; debt-free now: ${C.filter(c => c.d0 === 0).length} of ${C.filter(c => c.d0 != null).length}`)
        : board("Reducing debt", [], () => "", "Debt history arrives with the next weekly screener refresh (Saturdays)")}
      ${board("Improving returns (ROCE)", top("dr", 5, false, c => real(c) && c.dr > 0), c => `${secPP(c.dr)} pts <span class="muted small">→ ${c.r0}%</span>`, "ROCE now vs 4 years earlier")}
    </div>
    <section class="box" style="margin-top:14px"><h3 id="sec-ev-h">Company events</h3>
      <div class="sub">From the filings and news on this site, tagged by rules: product launches, new markets / exports, capacity and new plants, regulatory approvals, order wins, M&A and joint ventures.
        ${M === "IN" ? "India's record starts where this site's filings feed does (NSE keeps only the current day) and grows to six months; " : ""}one company's several filings on the same day count once.
</div><div id="sec-ev" class="grid g2"><div class="loading">Loading events…</div></div></section>
    <section class="box" style="margin-top:14px"><h3>All companies</h3><div class="tablewrap"><table><thead><tr><th>Company</th>
      <th class="r">Sales (latest FY)</th><th class="r">Share now</th><th class="r">Share 5y ago</th><th class="r">Change (pts)</th>
      <th class="r">Sales growth 5y</th><th class="r">${G.fin ? "ROA" : "OPM"}</th><th class="r">${G.fin ? "ROA" : "OPM"} change 4y</th><th class="r">ROCE</th><th class="r">ROCE change 4y</th><th class="r">D/E</th><th class="r">Debt change 4y</th></tr></thead><tbody>
      ${[...C].sort((a, b) => (b.s0 || 0) - (a.s0 || 0)).map(c => `<tr class="click" data-co="${esc(c.s)}"><td><b>${esc(c.s)}</b> <span class="muted small">${esc(String(c.n).slice(0, 40))}</span>${c.sub ? `<div class="tiny muted">${esc(c.sub)}</div>` : ""}</td>
        <td class="r num">${secMoney(k, c.s0)}</td><td class="r">${secPct(c.sh)}</td><td class="r">${secPct(c.sh5)}</td><td class="r">${secPP(c.dsh)}</td>
        <td class="r">${c.c5 == null ? "—" : pctP(c.c5, 1)}</td>${G.fin ? `<td class="r">${c.a0 == null ? "—" : c.a0 + "%"}</td><td class="r">${secPP(c.da, 2)}</td>` : `<td class="r">${c.o0 == null ? "—" : c.o0 + "%"}</td><td class="r">${secPP(c.do)}</td>`}
        <td class="r">${c.r0 == null ? "—" : c.r0 + "%"}</td><td class="r">${secPP(c.dr)}</td><td class="r">${c.de == null ? "—" : c.de}</td><td class="r">${c.ddp == null ? (c.d0 === 0 ? "debt-free" : "—") : pctP(c.ddp, 0)}</td></tr>`).join("")}
      </tbody></table></div></section>`;
  document.querySelectorAll("[data-co]").forEach(tr => tr.onclick = () => (location.hash = `#/co/${M}/${encodeURIComponent(tr.dataset.co)}`));
  secSignals(k, G);
  if (k === "in" && G.parent === "Banks") secBankKpis(C);
  // events: one request per market (cached 10 min at the edge), filtered to this group's companies here
  const syms = new Set(C.map(c => c.s));
  getJSON(`api/events?market=${M}&days=180`).then(E => {
    const ev = (E.items || []).filter(x => syms.has(x[1]));
    const ds = (E.items || []).map(x => x[2]).sort(), from = ds.length ? ds[Math.floor(ds.length * 0.02)].slice(0, 10) : "";   // where the record is steady
    const h = $("#sec-ev-h"); if (h && from) h.textContent = `Company events since ${from}`;
    const seen = new Set(), by = {};
    for (const [tag, s, at, head, url] of ev) {
      const key = `${tag}|${s}|${at.slice(0, 10)}`; if (seen.has(key)) continue; seen.add(key);
      (by[tag] = by[tag] || []).push({ s, at, head, url });
    }
    const most = tag => { const n = {}; (by[tag] || []).forEach(x => (n[x.s] = (n[x.s] || 0) + 1)); const t = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
      return t && t[1] > 1 ? ` · most: <b>${esc(t[0])}</b> (${t[1]})` : ""; };
    $("#sec-ev").innerHTML = SEC_TAGS.map(([tag, t]) => `<div><h4 style="margin:6px 0">${t} <span class="muted small">${(by[tag] || []).length}${most(tag)}</span></h4>
      ${(by[tag] || []).slice(0, 8).map(x => `<div class="small" style="margin:3px 0"><span class="muted">${esc(x.at.slice(0, 10))}</span> ${co(x.s)}
        ${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(String(x.head || "").slice(0, 120))}</a>` : esc(String(x.head || "").slice(0, 120))}</div>`).join("")
      || `<div class="muted small">None so far.</div>`}</div>`).join("");
  }).catch(e => { $("#sec-ev").innerHTML = `<div class="muted small">Events could not load (${esc(e.message)}).</div>`; });
}


// ---- tailwinds and headwinds: worked out from this site's own data by fixed rules (no written opinion). Each signal
// shows its number and its rule; one that crosses neither threshold is not shown.
const secMedian = xs => { const a = xs.filter(x => x != null && isFinite(x)).sort((p, q) => p - q); if (a.length < 3) return null;
  const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const secShare = (C, has, yes) => { const a = C.filter(has); return a.length >= 3 ? [a.filter(yes).length, a.length] : null; };
async function secSignals(k, G) {
  const box = $("#sec-note"); if (!box) return;
  const C = G.co, M = k.toUpperCase(), tail = [], head = [];
  const add = (good, title, val, rule) => (good ? tail : head).push({ title, val, rule });
  const pct = (x, d = 1) => `${x > 0 ? "+" : ""}${x.toFixed(d)}%`, pts = (x, d = 1) => `${x > 0 ? "+" : ""}${x.toFixed(d)} pts`;
  // 1 demand now: latest quarter sales growth against a year ago
  const gy = secMedian(C.map(c => c.gy));
  if (gy != null && gy >= 12) add(1, "Strong demand now", `median sales growth ${pct(gy)} YoY, latest quarter`, "tailwind when the median company grows sales 12%+ YoY");
  if (gy != null && gy <= 0) add(0, "Sales shrinking", `median sales growth ${pct(gy)} YoY, latest quarter`, "headwind when the median company's sales fall YoY");
  // 2 profits now
  const py = secMedian(C.map(c => c.py));
  if (py != null && py >= 15) add(1, "Profits rising", `median profit growth ${pct(py)} YoY, latest quarter`, "tailwind at 15%+ for the median company");
  if (py != null && py <= -10) add(0, "Profits falling", `median profit growth ${pct(py)} YoY, latest quarter`, "headwind at -10% or worse for the median company");
  // 3 growth speeding up or slowing (same companies, 3-year vs 5-year sales CAGR)
  const ac = secMedian(C.filter(c => c.c3 != null && c.c5 != null).map(c => c.c3 - c.c5));
  if (ac != null && ac >= 3) add(1, "Growth speeding up", `3-year sales growth ${pts(ac)} above the 5-year rate (median)`, "tailwind at +3 pts or more");
  if (ac != null && ac <= -3) add(0, "Growth slowing", `3-year sales growth ${pts(ac)} below the 5-year rate (median)`, "headwind at -3 pts or less");
  // 4 margins (or ROA for lenders)
  if (!G.fin && G.dopm != null && G.dopm >= 1.5) add(1, "Margins expanding", `sales-weighted OPM ${pts(G.dopm)} over 4 years, to ${G.opm.toFixed(1)}%`, "tailwind at +1.5 pts or more");
  if (!G.fin && G.dopm != null && G.dopm <= -1.5) add(0, "Margins shrinking", `sales-weighted OPM ${pts(G.dopm)} over 4 years, to ${G.opm.toFixed(1)}%`, "headwind at -1.5 pts or less");
  const ra = secShare(C, c => c.da != null, c => c.da > 0);
  if (G.fin && ra && ra[0] / ra[1] >= 0.6) add(1, "Returns on assets improving", `${ra[0]} of ${ra[1]} companies have a higher ROA than 4 years ago`, "tailwind when 60%+ improved");
  if (G.fin && ra && ra[0] / ra[1] <= 0.35) add(0, "Returns on assets falling", `only ${ra[0]} of ${ra[1]} companies have a higher ROA than 4 years ago`, "headwind when 35% or fewer improved");
  // 5 breadth of returns on capital
  const rr = !G.fin && secShare(C, c => c.dr != null, c => c.dr > 0);
  if (rr && rr[0] / rr[1] >= 0.6) add(1, "Returns on capital improving broadly", `${rr[0]} of ${rr[1]} companies have a higher ROCE than 4 years ago`, "tailwind when 60%+ improved");
  if (rr && rr[0] / rr[1] <= 0.35) add(0, "Returns on capital falling broadly", `only ${rr[0]} of ${rr[1]} companies have a higher ROCE than 4 years ago`, "headwind when 35% or fewer improved");
  // 6 balance sheets
  if (!G.fin && G.debt4 > 0) {
    const dc = (G.debt0 / G.debt4 - 1) * 100;
    if (dc <= -15) add(1, "Balance sheets deleveraging", `the group's borrowings ${pct(dc, 0)} over 4 years (${secMoney(k, G.debt4)} → ${secMoney(k, G.debt0)})`, "tailwind at -15% or more");
    if (dc >= 50 && G.cagr != null && dc / 100 > Math.pow(1 + G.cagr, 4) - 1) add(0, "Borrowing rising faster than sales", `borrowings ${pct(dc, 0)} over 4 years against sales growth of ${pct((Math.pow(1 + G.cagr, 4) - 1) * 100, 0)}`, "headwind when debt rises 50%+ and faster than sales");
  }
  // 7 consolidation: the four largest companies' share, now vs 5 years ago
  if (G.t4old != null && G.n >= 6) {
    const dt = (G.t4 - G.t4old) * 100;
    if (dt >= 5) add(1, "Consolidating", `top 4 hold ${(G.t4 * 100).toFixed(0)}% of sales, ${pts(dt, 0)} in 5 years: pricing power for leaders`, "tailwind at +5 pts or more");
    if (dt <= -5) add(0, "Fragmenting", `top 4 hold ${(G.t4 * 100).toFixed(0)}% of sales, ${pts(dt, 0)} in 5 years: competition rising`, "headwind at -5 pts or less");
  }
  // 8 institutional buying (FIIs in India, all institutions in the US), last quarter
  const fi = secShare(C, c => c.fq != null, c => c.fq > 0), who = k === "in" ? "FIIs" : "institutions";
  if (fi && fi[0] / fi[1] >= 0.6) add(1, `${who} adding`, `${who} raised their holding in ${fi[0]} of ${fi[1]} companies last quarter`, "tailwind at 60%+ of companies");
  if (fi && fi[0] / fi[1] <= 0.3) add(0, `${who} selling`, `${who} raised their holding in only ${fi[0]} of ${fi[1]} companies last quarter`, "headwind at 30% or fewer");
  // 9 price trend: relative rotation against the index
  const R = await api(`/api/rrg/${k}`).catch(() => null);
  if (R && R.rows && !LOCKED_TOTAL[`data/sgc/rrg_${k}.json`]) {          // a guest's preview has only the top 10: no signal from it
    const syms = new Set(C.map(c => c.s)), rs = R.rows.filter(r => syms.has(r.s));
    if (rs.length >= 3) {
      const up = rs.filter(r => r.q === "LEAD" || r.q === "IMPR").length, f = up / rs.length;
      if (f >= 0.6) add(1, "Stocks outperforming", `${up} of ${rs.length} stocks are leading or improving against the index (weekly rotation)`, "tailwind at 60%+");
      if (f <= 0.3) add(0, "Stocks underperforming", `only ${up} of ${rs.length} stocks are leading or improving against the index (weekly rotation)`, "headwind at 30% or fewer");
    }
  }
  // 10 corporate activity: capacity, orders, launches, approvals in the last 90 days (from the filings)
  const E = await getJSON(`api/events?market=${M}&days=180`).catch(() => null);
  if (E && E.items) {
    const syms = new Set(C.map(c => c.s)), since = new Date(Date.now() - 90 * 864e5).toISOString(), seen = new Set(), n = {};
    for (const [tag, s, at] of E.items) { const key = `${tag}|${s}|${at.slice(0, 10)}`;
      if (!syms.has(s) || at < since || seen.has(key) || !["capacity", "order", "launch", "approval", "market"].includes(tag)) continue; seen.add(key); n[tag] = (n[tag] || 0) + 1; }
    const tot = Object.values(n).reduce((a, x) => a + x, 0);
    if (tot >= Math.max(3, 0.3 * C.length)) add(1, "Busy with expansion and orders", ["capacity", "order", "launch", "approval", "market"].filter(t => n[t])
      .map(t => `${n[t]} ${{ capacity: "capacity / new plant", order: "order win", launch: "launch", approval: "approval", market: "new market" }[t]}${n[t] > 1 ? "s" : ""}`).join(", ") + " in 90 days",
      "tailwind at 3+ such filings and at least one for every three companies");
  }
  // 11 banks: the RBI's figures (5 years)
  if (k === "in" && G.parent === "Banks") {
    const D = await bankRbi().catch(() => null);
    if (D) {
      const last = Math.max(...D.years.map(Number)), d5 = key => secMedian(C.map(c => { const B = D.banks[c.s]; return B && B[last] && B[last - 5] && B[last][key] != null && B[last - 5][key] != null ? B[last][key] - B[last - 5][key] : null; }));
      const g = d5("gnpa"), ca = d5("casa"), cd = d5("cod");
      if (g != null && g <= -1) add(1, "Asset quality improving", `median gross NPA ${pts(g, 2)} over 5 years to FY${String(last).slice(2)} (RBI)`, "tailwind at -1 pt or better");
      if (g != null && g >= 1) add(0, "Asset quality worsening", `median gross NPA ${pts(g, 2)} over 5 years to FY${String(last).slice(2)} (RBI)`, "headwind at +1 pt or worse");
      if (ca != null && ca <= -3) add(0, "Cheap deposits shrinking", `median CASA share ${pts(ca)} over 5 years (RBI)`, "headwind at -3 pts or less");
      if (ca != null && ca >= 3) add(1, "Cheap deposits growing", `median CASA share ${pts(ca)} over 5 years (RBI)`, "tailwind at +3 pts or more");
      if (cd != null && cd >= 0.75) add(0, "Deposits costing more", `median cost of deposits ${pts(cd, 2)} over 5 years (RBI)`, "headwind at +0.75 pts or more");
    }
  }
  const list = (xs, cls) => xs.length ? `<ul class="nl sig">${xs.map(x => `<li><b class="${cls}">${esc(x.title)}</b>: ${esc(x.val)}<div class="tiny muted">Rule: ${esc(x.rule)}</div></li>`).join("")}</ul>`
    : `<div class="muted small">None at the moment.</div>`;
  box.innerHTML = `<section class="box" style="margin-top:14px"><h3>Tailwinds and headwinds</h3>
    <div class="sub">Worked out automatically from this site's data (results, ${k === "in" ? "shareholding" : "institutional holdings"}, filings, prices${k === "in" && G.parent === "Banks" ? ", the RBI's bank tables" : ""})
      each time it updates, by the fixed rules shown. A signal that crosses neither threshold is not shown.</div>
    <div class="grid g2"><div><h4 class="pos">Tailwinds</h4>${list(tail, "pos")}</div><div><h4 class="neg">Headwinds</h4>${list(head, "neg")}</div></div></section>`;
}

// ---- banks: the RBI's bank-by-bank figures from annual accounts (tools/rbi_banks.py -> data/bank_rbi.json), FY = year to March
const BANK_KPI = [["gnpa", "Gross NPA", true, 2], ["nnpa", "Net NPA", true, 2], ["slip", "Slippage", true, 2], ["roa", "ROA", false, 2],
  ["roe", "ROE", false, 1], ["nim", "NIM", false, 2], ["casa", "CASA", false, 1], ["cod", "Cost of deposits", true, 2],
  ["cof", "Cost of funds", true, 2], ["crar", "Capital adequacy", false, 1], ["cd", "Credit / deposit", null, 0]];
let _bankRbi;
const bankRbi = () => _bankRbi || (_bankRbi = getJSON("data/bank_rbi.json").catch(() => null));
function bankSeries(B, key) { return Object.keys(B).sort().filter(y => B[y][key] != null).map(y => [Number(y), B[y][key]]); }
function bankCell(B, key, low, dp, span = 5) {
  const xs = bankSeries(B, key);
  if (!xs.length) return `<td class="r muted">—</td>`;
  const [y, v] = xs.at(-1), old = xs.find(x => x[0] === y - span), d = old ? v - old[1] : null;
  const cls = d == null || low == null || Math.abs(d) < 0.005 ? "" : (d < 0) === low ? "pos" : "neg";
  return `<td class="r" title="${esc(xs.slice(-10).map(x => `FY${String(x[0]).slice(2)} ${x[1].toFixed(dp)}%`).join(" · "))}">${v.toFixed(dp)}%${d == null ? "" :
    `<div class="tiny ${cls}">${d > 0 ? "+" : ""}${d.toFixed(dp)} vs FY${String(y - span).slice(2)}</div>`}</td>`;
}
async function secBankKpis(C) {
  const D = await bankRbi(), box = $("#sec-kpi");
  if (!D || !box) return;
  const rows = C.map(c => [c, D.banks[c.s]]).filter(x => x[1]).sort((a, b) => (b[0].s0 || 0) - (a[0].s0 || 0));
  if (!rows.length) return;
  const last = Math.max(...D.years.map(Number));
  const chg = (B, key) => { const xs = bankSeries(B, key), e = xs.at(-1), o = e && xs.find(x => x[0] === e[0] - 5); return e && o && e[0] === last ? e[1] - o[1] : null; };
  const lb = (title, sub, key, asc, fmt, val = B => chg(B, key)) => {
    const xs = rows.map(([c, B]) => [c, B, val(B)]).filter(x => x[2] != null).sort((a, b) => asc ? a[2] - b[2] : b[2] - a[2]).slice(0, 5);
    return card(title, xs.length ? `<table class="lb"><tbody>${xs.map(([c, B, v], i) => `<tr><td class="muted">${i + 1}</td><td><a href="#/co/IN/${encodeURIComponent(c.s)}"><b>${esc(c.s)}</b></a>
      <span class="muted small">${esc(String(c.n).slice(0, 30))}</span></td><td class="r">${fmt(v, B)}</td></tr>`).join("")}</tbody></table>` : `<div class="muted small">Not enough data.</div>`, sub);
  };
  const now = (B, k) => (bankSeries(B, k).at(-1) || [])[1];
  box.innerHTML = `<section class="box" style="margin-top:14px"><h3>Bank KPIs: the RBI's figures, FY${String(last - 9).slice(2)}–FY${String(last).slice(2)}</h3>
    <div class="sub">Each bank's own annual accounts as compiled by the RBI (Statistical Tables relating to Banks in India), years to March.
      Under each figure: change over 5 years (green = better). Hover a cell for 10 years. Gross NPA % = gross NPAs / gross advances;
      slippage = new NPAs in the year / last year's advances. The RBI publishes once a year, about nine months after March;
      quarterly figures from the results filings follow.</div>
    <div class="grid g2" style="margin:8px 0">
      ${lb("Asset quality improving most", "Fall in gross NPA %, 5 years", "gnpa", true, (v, B) => `${v.toFixed(2)} pts <span class="muted small">→ ${now(B, "gnpa").toFixed(2)}%</span>`)}
      ${lb("CASA rising", "Change in the share of current and savings deposits, 5 years", "casa", false, (v, B) => `${v > 0 ? "+" : ""}${v.toFixed(1)} pts <span class="muted small">→ ${now(B, "casa").toFixed(1)}%</span>`)}
      ${lb("ROA improving most", "Change in return on assets, 5 years", "roa", false, (v, B) => `${v > 0 ? "+" : ""}${v.toFixed(2)} pts <span class="muted small">→ ${now(B, "roa").toFixed(2)}%</span>`)}
      ${lb("Cheapest deposits", `Cost of deposits, FY${String(last).slice(2)}`, "cod", true, v => `${v.toFixed(2)}%`, B => { const e = bankSeries(B, "cod").at(-1); return e && e[0] === last ? e[1] : null; })}
    </div>
    <div class="tablewrap"><table><thead><tr><th>Bank</th>${BANK_KPI.map(x => `<th class="r">${x[1]}</th>`).join("")}</tr></thead><tbody>
    ${rows.map(([c, B]) => `<tr><td><a href="#/co/IN/${encodeURIComponent(c.s)}"><b>${esc(c.s)}</b></a> <div class="tiny muted">${esc(String(c.n).slice(0, 34))}</div></td>
      ${BANK_KPI.map(([k, , low, dp]) => bankCell(B, k, low, dp)).join("")}</tr>`).join("")}
    </tbody></table></div><div class="tiny muted">Source: RBI, data.rbi.org.in; read ${esc(D.read)}.</div></section>`;
}

// the same figures on a bank's own company page
async function bankKpiCard(sym, el) {
  const D = await bankRbi(), B = D && D.banks[sym];
  if (!B || !el) return;
  const last = Math.max(...Object.keys(B).map(Number));
  el.innerHTML = `<section class="box" style="margin-top:14px"><h3>Bank KPIs, FY${String(last - 9).slice(2)}–FY${String(last).slice(2)} (RBI)</h3>
    <div class="sub">Each year to March, from the RBI's bank-wise tables. Hover for the yearly values; change over 5 years beneath (green = better).</div>
    <div class="tablewrap"><table><thead><tr>${BANK_KPI.map(x => `<th class="r">${x[1]}</th>`).join("")}</tr></thead><tbody><tr>${BANK_KPI.map(([k, , low, dp]) => bankCell(B, k, low, dp)).join("")}</tr></tbody></table></div>
    <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>FY</th>${BANK_KPI.map(x => `<th class="r">${x[1]}</th>`).join("")}</tr></thead><tbody>
    ${Object.keys(B).sort().reverse().slice(0, 10).map(y => `<tr><td>FY${y.slice(2)}</td>${BANK_KPI.map(([k, , , dp]) => `<td class="r">${B[y][k] == null ? "—" : B[y][k].toFixed(dp) + "%"}</td>`).join("")}</tr>`).join("")}
    </tbody></table></div></section>`;
}
