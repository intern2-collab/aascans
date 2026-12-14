// News & filings: live from /api/news (D1, filled every ~5 minutes by tools/news_poll.py)
const NEWS_SECTIONS = [
  ["all", "Everything"], ["orders", "Order inflows"], ["concalls", "Concalls & presentations"], ["results", "Results"],
  ["actions", "Corporate actions"], ["mna", "Mergers & acquisitions"], ["updates", "Company updates"],
  ["global", "Global news"], ["macro", "Macro"]];
const NEWS_LABEL = Object.fromEntries(NEWS_SECTIONS);
const NEWS = { section: "all", market: "", q: "", imp: 0, timer: null };

function newsAgo(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!isFinite(s)) return "";
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
function newsTime(iso) {
  const d = new Date(iso);
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) + " IST";
}
function newsLag(it) {   // how long after the source's own time we first saw it
  const m = (Date.parse(it.seen_at) - Date.parse(it.filed_at)) / 60000;
  if (!isFinite(m) || m < 0) return "";
  return m < 1 ? "seen < 1 min after filing" : m < 120 ? `seen ${Math.round(m)} min after filing` : "";
}
function newsItem(it, showSection = true) {
  const co = it.symbol ? `<a class="tag" href="#/co/${it.market === "US" ? "US" : "IN"}/${encodeURIComponent(it.symbol)}">${esc(it.symbol)}</a>`
    : it.company ? `<span class="tag">${esc(it.company)}</span>` : "";
  const mk = it.market === "IN" ? "India" : it.market === "US" ? "US" : "Global";
  const imp = it.importance ? `<span class="imp imp${it.importance}" title="How much it matters, 1 (routine) to 5 (likely to move the stock or market)">${"●".repeat(it.importance)}${"○".repeat(5 - it.importance)}</span>` : "";
  const lines = (it.summary || "").split("\n").filter(Boolean);
  const links = (it.links || "").split("\n").map(l => l.split("|")).filter(x => x.length === 2 && /^https?:/.test(x[1]));
  const LAB = { Transcript: "Transcript", PPT: "Presentation", REC: "Recording", Notes: "Notes" };
  const body = (lines.length ? `<ul class="news-sum">${lines.map(l => `<li>${esc(l)}</li>`).join("")}</ul>`
    : `<div class="tiny muted">Reading the filing…</div>`)
    + (links.length ? `<div class="chips" style="margin:2px 0 4px">${links.map(([l, u]) => `<a class="chip" href="${esc(u)}" target="_blank" rel="noopener">${esc(LAB[l] || l)} ↗</a>`).join("")}</div>` : "");
  return `<div class="news-it">
    <div class="news-t">${co} <b>${esc(it.headline || it.title)}</b> ${imp}</div>
    ${body}
    <div class="tiny muted">${mk} · ${showSection ? `${esc(NEWS_LABEL[it.section] || it.section)} · ` : ""}<span title="${esc(newsTime(it.filed_at))}">${newsAgo(it.filed_at)}</span>
      · ${esc(newsTime(it.filed_at))}${newsLag(it) ? ` · <span title="Delay between the source's time stamp and our first read">${newsLag(it)}</span>` : ""}
      · <a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.source)}${it.company && it.symbol ? " · " + esc(it.company) : ""} ↗</a></div>
  </div>`;
}
async function newsFetch(params) {
  const r = await fetch("api/news?" + new URLSearchParams(params), { credentials: "same-origin" });
  if (!r.ok) throw new Error(r.status === 503 ? "the news service is not set up yet" : `HTTP ${r.status}`);
  return r.json();
}

async function newsPage() {
  clearInterval(NEWS.timer);
  view.innerHTML = `
    <div class="section-title" style="margin-top:0">News & filings <span class="tiny muted" id="news-poll"></span></div>
    <div class="seg" id="news-sec" style="flex-wrap:wrap">${NEWS_SECTIONS.map(([k, t]) => `<button data-s="${k}">${t}</button>`).join("")}</div>
    <div class="row" style="margin:10px 0;gap:8px;display:flex;flex-wrap:wrap;align-items:center">
      <div class="seg" id="news-mkt"><button data-m="">All markets</button><button data-m="IN">India</button><button data-m="US">US</button><button data-m="GLOBAL">Global</button></div>
      <div class="seg" id="news-imp"><button data-i="0">All items</button><button data-i="3">Important</button><button data-i="4">Market-moving</button></div>
      <input id="news-q" placeholder="Company, symbol or word" style="min-width:220px" value="${esc(NEWS.q)}">
    </div>
    <div id="news-list" class="box"></div>
    <div style="margin-top:8px"><button id="news-more" hidden>Older</button></div>
    <div class="tiny muted" style="margin-top:10px">Sources: NSE announcements, results and corporate actions (official RSS); SEC EDGAR live filings (8-K: material contracts, results, M&A; Form 425 and tender offers); RBI and Federal Reserve press releases; headlines from CNBC, MarketWatch, BBC, Economic Times, Mint and Business Standard.
      Feeds are read every minute; each item shows the source's own time and how long after it we saw it. Summaries are taken from the filing itself (the company's own description, its key sentences and the amounts it states) or the publisher's feed teaser, by fixed rules, not AI; open the source before acting. History (6 months): concalls and each company's latest filings via Screener.in company pages, order and M&A headlines via Google News, dividends and splits via Yahoo Finance, US filings via SEC.</div>`;
  let oldest = null;
  const paint = async (more) => {
    const p = { limit: 60 };
    if (NEWS.section !== "all") p.section = NEWS.section;
    if (NEWS.market) p.market = NEWS.market;
    if (NEWS.q) p.q = NEWS.q;
    if (NEWS.imp) p.min_importance = NEWS.imp;
    if (more && oldest) p.before = oldest;
    document.querySelectorAll("#news-sec button").forEach(b => b.classList.toggle("on", b.dataset.s === NEWS.section));
    document.querySelectorAll("#news-mkt button").forEach(b => b.classList.toggle("on", b.dataset.m === NEWS.market));
    document.querySelectorAll("#news-imp button").forEach(b => b.classList.toggle("on", Number(b.dataset.i) === NEWS.imp));
    try {
      const j = await newsFetch(p);
      const list = $("#news-list");
      const html = j.items.map(it => newsItem(it, NEWS.section === "all")).join("");
      if (more) list.insertAdjacentHTML("beforeend", html); else list.innerHTML = html || `<div class="muted">Nothing in this section yet. Company filings arrive during market days; NSE's feed starts empty each midnight.</div>`;
      if (j.items.length) oldest = j.items[j.items.length - 1].filed_at;
      $("#news-more").hidden = j.items.length < 60;
      $("#news-poll").textContent = j.polled ? `· feeds last read ${newsAgo(j.polled)} (${newsTime(j.polled)})` : "";
    } catch (e) { $("#news-list").innerHTML = `<div class="note warn">News unavailable: ${esc(e.message)}</div>`; }
  };
  document.querySelectorAll("#news-sec button").forEach(b => b.onclick = () => { NEWS.section = b.dataset.s; oldest = null; paint(); });
  document.querySelectorAll("#news-mkt button").forEach(b => b.onclick = () => { NEWS.market = b.dataset.m; oldest = null; paint(); });
  document.querySelectorAll("#news-imp button").forEach(b => b.onclick = () => { NEWS.imp = Number(b.dataset.i); oldest = null; paint(); });
  let t; $("#news-q").oninput = e => { clearTimeout(t); t = setTimeout(() => { NEWS.q = e.target.value.trim(); oldest = null; paint(); }, 350); };
  $("#news-more").onclick = () => paint(true);
  await paint();
  // refresh the first page every minute while it is open
  NEWS.timer = setInterval(() => { if (!location.hash.startsWith("#/news")) return clearInterval(NEWS.timer); if (!oldest || $("#news-more").hidden) paint(); }, 60000);
}

// company page card: this company's filings and news
async function newsForCompany(el, mkt, sym) {
  try {
    const j = await newsFetch({ market: mkt === "US" ? "US" : "IN", symbol: sym, limit: 25 });
    el.innerHTML = j.items.length ? j.items.map(it => newsItem(it, true)).join("")
      : `<div class="muted small">No filings or news for ${esc(sym)} in the last 120 days of our feed (it started on 14 Dec 2026).</div>`;
  } catch (e) { el.innerHTML = `<div class="muted small">News unavailable: ${esc(e.message)}</div>`; }
}
