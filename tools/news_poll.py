"""News and filings poller (GitHub Actions; one run loops every minute for ~55 minutes): reads official and publisher feeds, sorts every item
into a section, and stores new ones in the D1 table `news`; the site reads them live through /api/news.

Sections: orders (order inflows / material contracts), concalls (concall transcripts, investor meets, presentations),
results, actions (corporate actions), mna (mergers & acquisitions), updates (other company filings), global (market
news), macro (central banks, economy).

Sources (all published for automated reading):
  India  NSE RSS feeds: announcements, financial results, corporate actions (nsearchives.nseindia.com/content/RSS)
  US     SEC EDGAR live filings (8-K, 425, SC TO-T), with a declared User-Agent (SEC_USER_AGENT secret, else the site name)
  News   publisher RSS: headline and link only (CNBC, MarketWatch, BBC, Economic Times, Mint, Business Standard)
  Macro  RBI press releases, Federal Reserve press releases, CNBC Economy, Economic Times Economy
Each item keeps the time the source stamped on it and the time we first saw it, so the delay is visible.
Then each item's crux is extracted from the filing or feed itself (tools/news_summarize.py: rules, no AI, no cost).

  python tools/news_poll.py                       one pass
  python tools/news_poll.py --loop 3300           every minute for 55 minutes
  python tools/news_poll.py --backfill-days 7     also US filings of the last 7 days (SEC filing history)
  tools/news_backfill.py                          6 months of history from other sources
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf

import datetime as dt
import email.utils
import hashlib
import html
import json
import os
import re
import sys
import time
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

import requests

API = "https://api.cloudflare.com/client/v4/accounts/{acct}/d1/database"
IST = ZoneInfo("Asia/Kolkata")
ET_TZ = ZoneInfo("America/New_York")
UA_READER = "Mozilla/5.0 (compatible; AASCANS news reader)"
# SEC asks automated readers to identify themselves; the SEC_USER_AGENT secret wins, else the site's own name
SEC_UA = os.environ.get("SEC_USER_AGENT", "").strip() or "AASCANS research site https://aascans.pages.dev"
KEEP_DAYS = 200          # history page shows 6 months

NSE = "https://nsearchives.nseindia.com/content/RSS/"
NEWS_FEEDS = [  # (section, source label, url)
    ("global", "CNBC", "https://www.cnbc.com/id/100003114/device/rss/rss.html"),
    ("global", "MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories"),
    ("global", "BBC Business", "https://feeds.bbci.co.uk/news/business/rss.xml"),
    ("global", "Economic Times Markets", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"),
    ("global", "Mint Markets", "https://www.livemint.com/rss/markets"),
    ("global", "Business Standard Markets", "https://www.business-standard.com/rss/markets-106.rss"),
    ("macro", "RBI", "https://www.rbi.org.in/pressreleases_rss.xml"),
    ("macro", "Federal Reserve", "https://www.federalreserve.gov/feeds/press_all.xml"),
    ("macro", "CNBC Economy", "https://www.cnbc.com/id/20910258/device/rss/rss.html"),
    ("macro", "Economic Times Economy", "https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms"),
]

# NSE announcement subjects -> section (first match wins); noise is dropped
NSE_RULES = [
    ("orders", r"bagging|receiving of orders|order|contract|letter of award|\bloa\b|work order"),
    ("mna", r"acquisition|amalgamation|merger|scheme of arrangement|demerger|open offer|takeover|substantial acquisition|disinvestment"),
    ("concalls", r"con\.? ?call|conference call|earnings call|transcript|analysts?/institutional investor meet|investor presentation|investor meet|analyst meet"),
    ("actions", r"dividend|bonus|split|sub-division|buy ?back|rights issue|record date|book closure|reduction of capital"),
    ("results", r"financial result|outcome of board meeting"),
]
NSE_NOT_ORDER = re.compile(r"initiated or orders passed|action\(s\) initiated|court|tribunal|nclt|sebi|penalt|gst|tax|demand|arbitra|insolvency", re.I)
NSE_NOISE = re.compile(r"security cover|trading window|loss of share certificate|duplicate share|newspaper publication|"
                       r"compliance certificate|regulation 74|74\(5\)|certificate under|esop|esos|allotment of equity shares under", re.I)
# SEC 8-K items -> section
SEC_ITEMS = [("mna", ("2.01",)), ("orders", ("1.01",)), ("results", ("2.02",)), ("actions", ("3.03", "5.03")),
             ("concalls", ("7.01",))]
PR_RULES = [("mna", r"\bacquir|\bmerger\b|to be acquired|definitive agreement|tender offer"),
            ("orders", r"\bcontract\b|\baward(ed|s)?\b|purchase order|\border\b.*\$|\$[\d.]+ ?(million|billion) (order|contract)")]


def log(*a):
    print(*a, flush=True)


# ------------------------------------------------------------------ D1
def _cf(method, path="", **kw):
    url = API.format(acct=os.environ["CLOUDFLARE_ACCOUNT_ID"]) + path
    r = requests.request(method, url, headers={"Authorization": f"Bearer {os.environ['CLOUDFLARE_API_TOKEN']}"}, timeout=60, **kw)
    j = r.json()
    if not j.get("success"):
        raise RuntimeError(f"Cloudflare D1 {method} {path}: {j.get('errors')}")
    return j["result"]


class DB:
    def __init__(self):
        found = [d for d in _cf("GET", params={"name": "aascans"}) if d["name"] == "aascans"]
        if not found:
            raise SystemExit("no D1 database 'aascans' yet (the site build creates it)")
        self.id = found[0]["uuid"]

    reads = writes = 0                                   # D1 rows read / written by this process (free plan: 5M / 100k a day)

    def q(self, sql, params=None):
        for attempt in range(2):
            try:
                res = _cf("POST", f"/{self.id}/query", json={"sql": sql, "params": params or []})
                break
            except RuntimeError as e:
                if "exceeded" in str(e) and "limit" in str(e):
                    raise D1Limit(str(e)) from None
                if attempt:
                    raise
                time.sleep(3)
        for r in res or []:
            m = r.get("meta") or {}
            DB.reads += m.get("rows_read", 0) or 0
            DB.writes += m.get("rows_written", 0) or 0
        return res[-1]["results"] if res else []


class D1Limit(RuntimeError):
    """Cloudflare's free daily D1 allowance is used up: wait for midnight UTC instead of failing."""


SCHEMA = [
    """CREATE TABLE IF NOT EXISTS news (id TEXT PRIMARY KEY, section TEXT NOT NULL, market TEXT, symbol TEXT, company TEXT,
       title TEXT, detail TEXT, url TEXT, source TEXT, filed_at TEXT, seen_at TEXT)""",
    "CREATE INDEX IF NOT EXISTS news_section ON news (section, filed_at)",
    "CREATE INDEX IF NOT EXISTS news_symbol ON news (market, symbol, filed_at)",
    "CREATE INDEX IF NOT EXISTS news_filed ON news (filed_at)",
    "CREATE TABLE IF NOT EXISTS news_meta (k TEXT PRIMARY KEY, v TEXT)",       # one-off clean-ups already done
    # company events for the sector pages (launch, market, capacity, approval, order, mna): news_summarize.event_tags
    "CREATE TABLE IF NOT EXISTS news_tags (id TEXT NOT NULL, tag TEXT NOT NULL, market TEXT, symbol TEXT, filed_at TEXT, PRIMARY KEY (id, tag))",
    "CREATE INDEX IF NOT EXISTS news_tags_mkt ON news_tags (market, filed_at)",
]
# Indexes the page and the summary queue need. Building one writes a row per table row (~45k), so at most one is
# built per UTC day (D1 free plan: 100k rows written a day), first the small summary-queue one.
LATER_INDEXES = [
    ("news_pending", "CREATE INDEX IF NOT EXISTS news_pending ON news (filed_at) WHERE summary IS NULL"),
    ("news_market", "CREATE INDEX IF NOT EXISTS news_market ON news (market, filed_at)"),
]
MAX_SUMMARIES_PER_RUN = 300       # the backlog (items older than FRESH_DAYS) per run, ~3 rows written each
FRESH_DAYS = 2                    # items this new are summarised on every pass, outside that cap


def build_indexes(db):
    have = {r["name"] for r in db.q("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'news'")}
    today = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    built = {r["v"] for r in db.q("SELECT v FROM news_meta WHERE k LIKE 'index-%'")}
    for name, sql in LATER_INDEXES:
        if name in have:
            continue
        if today in built and name != "news_pending":
            log(f"index {name}: waiting for tomorrow (one big index a day)")
            return
        db.q(sql)
        db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES (?, ?)", [f"index-{name}", today])
        log(f"index {name} built; D1 rows written so far {DB.writes:,}")
        if name != "news_pending":
            return
NEW_COLS = ["headline TEXT", "summary TEXT", "importance INTEGER", "sum_tries INTEGER", "summarized_at TEXT", "sum_model TEXT"]


# ------------------------------------------------------------------ helpers
def get(url, ua=UA_READER, timeout=25):
    r = requests.get(url, headers={"User-Agent": ua, "Accept": "application/rss+xml, application/xml, text/xml, */*"}, timeout=timeout)
    r.raise_for_status()
    return r.content


def items(xml: bytes):
    """RSS <item> or Atom <entry> elements as dicts of tag -> text (namespaces dropped)."""
    root = ET.fromstring(xml.lstrip(b"\xef\xbb\xbf").strip())
    out = []
    for el in root.iter():
        tag = el.tag.split("}")[-1]
        if tag in ("item", "entry"):
            d = {}
            for c in el:
                t = c.tag.split("}")[-1]
                if t == "link" and c.get("href"):
                    d["link"] = c.get("href")
                elif c.text is not None and t not in d:
                    d[t] = c.text.strip()
            out.append(d)
    return out


def clean(s, n=400):
    s = html.unescape(re.sub(r"<[^>]+>", " ", s or ""))
    return re.sub(r"\s+", " ", s).strip()[:n]


def iso(when) -> str:
    return when.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_time(s: str, tz=dt.timezone.utc):
    s = (s or "").strip()
    for f in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y"):
        try:
            return dt.datetime.strptime(s, f).replace(tzinfo=tz)
        except ValueError:
            pass
    try:
        return email.utils.parsedate_to_datetime(s)
    except (TypeError, ValueError):
        pass
    try:
        return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def nid(*parts) -> str:
    return hashlib.sha1("|".join(str(p) for p in parts).encode()).hexdigest()[:20]


def norm_name(s: str) -> str:
    s = re.sub(r"\b(limited|ltd|inc|corp|corporation|co|company|plc|the|holdings?)\b\.?", " ", (s or "").lower())
    return re.sub(r"[^a-z0-9]+", "", s)


# ------------------------------------------------------------------ companies (from the site's own search index)
def companies():
    try:
        rows = requests.get("https://aascans.pages.dev/data/index.json", timeout=40).json()["rows"]
    except Exception as e:
        log(f"company index unavailable ({e}) - symbols matched by name only")
        rows = []
    ins = {r[0]: r[1] for r in rows if r[2] == "IN"}
    us = {r[0]: r[1] for r in rows if r[2] == "US"}
    by_name = {norm_name(n): s for s, n in ins.items() if n}
    return ins, us, by_name


# ------------------------------------------------------------------ India: NSE RSS
def nse_section(subject: str, desc: str):
    text = f"{subject} {desc}"
    if NSE_NOISE.search(text):
        return None
    for sec, pat in NSE_RULES:
        if re.search(pat, subject or desc, re.I):
            if sec == "orders" and NSE_NOT_ORDER.search(text):
                continue
            return sec
    return "updates"


def india(ins, by_name, seen):
    out = []
    for feed, kind in (("Online_announcements.xml", "ann"), ("Financial_Results.xml", "res"), ("Corporate_action.xml", "act")):
        try:
            its = items(get(NSE + feed))
        except Exception as e:
            log(f"NSE {feed}: {e}")
            continue
        for it in its:
            title, desc, link = clean(it.get("title"), 200), clean(it.get("description"), 1200), it.get("link", "")
            when = parse_time(it.get("pubDate", ""), IST) or dt.datetime.now(dt.timezone.utc)
            company = re.sub(r"\s+-\s+Ex-Date:.*$", "", title).strip()
            m = re.search(r"/([A-Z0-9&\-]+)_\d{8,}", link)
            sym = m.group(1) if m and m.group(1) in ins else by_name.get(norm_name(company), "")
            if kind == "ann":
                subj = (re.search(r"SUBJECT:\s*(.+)$", desc) or [None, ""])[1].strip()
                sec = nse_section(subj, desc)
                if not sec:
                    continue
                headline, detail = subj or "Announcement", re.sub(r"\s*\|SUBJECT:.*$", "", desc)
            elif kind == "res":
                sec = "results"
                period = (re.search(r"PERIOD ENDED:\s*([\w-]+)", desc) or [None, ""])[1]
                basis = "Consolidated" if "CONSOLIDATED/NON-CONSOLIDATED:Consolidated" in desc else "Standalone"
                headline, detail = f"Financial results, period ended {period} ({basis})", desc
            else:
                sec = "actions"
                purpose = (re.search(r"PURPOSE:\s*([^|]+)", desc) or [None, ""])[1].strip()
                exd = (re.search(r"Ex-Date:\s*([\w-]+)", title) or [None, ""])[1]
                headline, detail = f"{purpose.title()}" + (f" (ex-date {exd})" if exd else ""), desc
            out.append(dict(id=nid("nse", kind, company, headline, it.get("pubDate", ""), link), section=sec, market="IN",
                            symbol=sym, company=company, title=headline[:300], detail=detail[:1200], url=link,
                            source="NSE", filed_at=iso(when)))
    return out


# ------------------------------------------------------------------ US: SEC EDGAR live filings
def sec_tickers(ua):
    try:
        j = requests.get("https://www.sec.gov/files/company_tickers.json", headers={"User-Agent": ua}, timeout=40).json()
        return {int(v["cik_str"]): v["ticker"] for v in j.values()}
    except Exception as e:
        log(f"SEC tickers: {e}")
        return {}


def us(us_syms):
    ua = SEC_UA
    tick = sec_tickers(ua)
    out = []
    for form in ("8-K", "425", "SC TO-T"):
        url = ("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=" + requests.utils.quote(form) +
               "&company=&dateb=&owner=include&start=0&count=100&output=atom")
        try:
            its = items(get(url, ua=ua))
        except Exception as e:
            log(f"SEC {form}: {e}")
            continue
        time.sleep(0.2)
        for it in its:
            t = clean(it.get("title"), 300)
            m = re.match(r"(.+?) - (.+?) \((\d{10})\) \((\w+)\)", t)
            if not m or m.group(4) not in ("Filer", "Subject"):
                continue
            ftype, name, cik = m.group(1), m.group(2), int(m.group(3))
            sym = tick.get(cik, "")
            if not sym or (sym not in us_syms and sym.replace("-", ".") not in us_syms):
                continue                                   # only companies the site covers
            summ = clean(it.get("summary"), 2000)
            itemno = re.findall(r"Item (\d\.\d\d)", summ)
            if ftype in ("425", "SC TO-T"):
                sec = "mna"
                headline = "Merger communication (Form 425)" if ftype == "425" else "Tender offer (Schedule TO)"
            else:
                sec = next((s for s, nums in SEC_ITEMS if any(n in itemno for n in nums)), "updates")
                labels = re.findall(r"Item \d\.\d\d: ([^<]+?)(?= Item \d\.\d\d:|$)", summ)
                headline = "8-K: " + "; ".join(l.strip() for l in labels)[:250] if labels else "8-K filing"
            when = parse_time(it.get("updated", "")) or dt.datetime.now(dt.timezone.utc)
            acc = (re.search(r"accession-number=([\d-]+)", it.get("id", "")) or [None, t])[1]
            out.append(dict(id=nid("sec", acc, ftype), section=sec, market="US", symbol=sym.replace("-", "."), company=name,
                            title=headline[:300], detail=summ[:1200], url=it.get("link", ""), source="SEC EDGAR",
                            filed_at=iso(when)))
    return out


# ------------------------------------------------------------------ news and macro: publisher RSS (headline + link only)
def news():
    out = []
    for sec, src, url in NEWS_FEEDS:
        try:
            its = items(get(url))
        except Exception as e:
            log(f"{src}: {e}")
            continue
        for it in its[:40]:
            title, link = clean(it.get("title"), 300), it.get("link") or it.get("guid") or ""
            if not title or not link:
                continue
            when = parse_time(it.get("pubDate") or it.get("updated") or it.get("published") or "") or dt.datetime.now(dt.timezone.utc)
            mkt = "IN" if any(k in src for k in ("Economic Times", "Mint", "Business Standard", "RBI")) else "GLOBAL"
            out.append(dict(id=nid("rss", link), section=sec, market=mkt, symbol="", company="", title=title,
                            detail=clean(it.get("description") or it.get("summary"), 800), url=link, source=src,
                            filed_at=iso(when)))
    return out


def us_press_releases():
    """PR Newswire: only releases about acquisitions or contract wins (order inflows), headline and link only."""
    out = []
    try:
        its = items(get("https://www.prnewswire.com/rss/news-releases-list.rss"))
    except Exception as e:
        log(f"PR Newswire: {e}")
        return out
    for it in its:
        title, link = clean(it.get("title"), 300), it.get("link", "")
        sec = next((s for s, pat in PR_RULES if re.search(pat, title, re.I)), None)
        if not sec or not link:
            continue
        when = parse_time(it.get("pubDate", "")) or dt.datetime.now(dt.timezone.utc)
        out.append(dict(id=nid("rss", link), section=sec, market="US", symbol="", company="", title=title, detail="",
                        url=link, source="PR Newswire", filed_at=iso(when)))
    return out


# ------------------------------------------------------------------ US back-fill: each company's SEC filing history
def sec_backfill(us_syms, days):
    """8-K, 425 and tender-offer filings of the covered US companies in the last `days` days, from
    data.sec.gov/submissions (official; one request per company, kept under 8 a second)."""
    ua = SEC_UA
    if days <= 0:
        return []
    try:
        j = requests.get("https://www.sec.gov/files/company_tickers.json", headers={"User-Agent": ua}, timeout=40).json()
    except Exception as e:
        log(f"SEC tickers: {e}")
        return []
    ciks = {}
    for v in j.values():
        t = v["ticker"]
        if t in us_syms or t.replace("-", ".") in us_syms:
            ciks.setdefault(int(v["cik_str"]), t)
    since = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days)).strftime("%Y-%m-%d")
    S = requests.Session()
    S.headers["User-Agent"] = ua

    def one(cik):
        time.sleep(0.8)                                   # 6 workers x 0.8 s = under 8 requests a second
        try:
            r = S.get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json", timeout=30).json()
        except Exception:
            return []
        f, out = r.get("filings", {}).get("recent", {}), []
        for i, form in enumerate(f.get("form", [])):
            if f["filingDate"][i] < since:
                break
            if form not in ("8-K", "425", "SC TO-T", "SC TO-C"):
                continue
            acc = f["accessionNumber"][i]
            items = [x.strip() for x in (f.get("items", [""] * len(f["form"]))[i] or "").split(",") if x.strip()]
            sec = "mna" if form != "8-K" else next((s for s, nums in SEC_ITEMS if any(n in items for n in nums)), "updates")
            when = f.get("acceptanceDateTime", [""] * len(f["form"]))[i] or f["filingDate"][i] + "T21:00:00.000Z"
            out.append(dict(id=nid("sec", acc, form), section=sec, market="US", symbol=ciks[cik].replace("-", "."),
                            company=r.get("name", ""), title=f"{form}" + (f" items {', '.join(items)}" if items else ""),
                            detail="", url=f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc.replace('-', '')}/{acc}-index.htm",
                            source="SEC EDGAR", filed_at=iso(parse_time(when) or dt.datetime.now(dt.timezone.utc))))
        return out

    with cf.ThreadPoolExecutor(6) as ex:
        found = [x for part in ex.map(one, list(ciks)) for x in part]
    log(f"SEC back-fill: {len(found)} filings from {len(ciks)} covered companies since {since}")
    return found


# ------------------------------------------------------------------ clock for the scan jobs
# GitHub fires this repo's cron schedules once a day, hours late. The poll runs around the clock, so it starts the
# scan jobs itself at these India times (a slot is skipped if that job already started since the slot began).
SLOTS = [  # (workflow file, IST weekdays (0 = Monday), "HH:MM" IST, why)
    ("aascans.yml", (0, 1, 2, 3, 4), "10:00", "India intraday"),
    ("aascans.yml", (0, 1, 2, 3, 4), "12:30", "India intraday"),
    ("aascans.yml", (0, 1, 2, 3, 4), "14:30", "India intraday + SGC 14:00 ETF scan / rotation"),
    ("aascans.yml", (0, 1, 2, 3, 4), "16:15", "India close (final daily bar)"),
    ("aascans.yml", (0, 1, 2, 3, 4), "18:45", "SGC 18:00 ETF scan / rotation"),
    ("aascans_r3000.yml", (1, 2, 3, 4, 5), "04:00", "US close (S&P 500 + Russell 3000)"),
    ("aascans.yml", (5,), "09:00", "Saturday: Friday's India and US closes for every stock and ETF (user decision 20-Dec-2026)"),
    ("aascans.yml", (5,), "10:00", "Saturday: the SGC 09:00 run (world markets, FII & macro, rotation, ETF scan)"),
    ("news_backfill.yml", (0, 1, 2, 3, 4, 5, 6), "05:45", "6-month Screener history, resumed (exits at once when complete)"),
]
SLOT_INPUTS = {"news_backfill.yml": {"only": "screener", "resume": "yes"}}
_clock_checked = {}


def clock():
    tok, repo = os.environ.get("GH_TOKEN", ""), os.environ.get("GITHUB_REPOSITORY", "")
    if not tok or not repo:
        return
    now = dt.datetime.now(IST)
    h = {"Authorization": f"Bearer {tok}", "Accept": "application/vnd.github+json"}
    for wf, days, hhmm, why in SLOTS:
        hh, mm = map(int, hhmm.split(":"))
        start = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
        if now.weekday() not in days or not (start <= now < start + dt.timedelta(minutes=90)):
            continue
        key = (wf, start.isoformat())
        if _clock_checked.get(key):
            continue
        try:
            since = start.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            r = requests.get(f"https://api.github.com/repos/{repo}/actions/workflows/{wf}/runs",
                             params={"created": f">={since}", "per_page": 1}, headers=h, timeout=30).json()
            if r.get("total_count", 0) == 0:
                d = requests.post(f"https://api.github.com/repos/{repo}/actions/workflows/{wf}/dispatches",
                                  json={"ref": "main", **({"inputs": SLOT_INPUTS[wf]} if wf in SLOT_INPUTS else {})},
                                  headers=h, timeout=30)
                log(f"clock: started {wf} for the {hhmm} IST slot ({why}) -> HTTP {d.status_code}")
            _clock_checked[key] = True
        except Exception as e:
            log(f"clock: {wf} {hhmm}: {e}")


# ------------------------------------------------------------------ main
KNOWN: set = set()      # ids this run already knows are stored: the feeds repeat the same items minute after minute


def store(db, found):
    now = iso(dt.datetime.now(dt.timezone.utc))
    for x in found:                    # never stamp an item later than when we first saw it
        x["filed_at"] = min(x["filed_at"], now)
    have = set()
    ids = [i for i in {x["id"] for x in found} if i not in KNOWN]
    for i in range(0, len(ids), 90):
        part = ids[i:i + 90]
        have |= {r["id"] for r in db.q(f"SELECT id FROM news WHERE id IN ({','.join('?' * len(part))})", part)}
    KNOWN.update(have)
    new = [x for x in {x["id"]: x for x in found}.values() if x["id"] not in have and x["id"] not in KNOWN]
    cols = ["id", "section", "market", "symbol", "company", "title", "detail", "url", "source", "filed_at", "seen_at",
            "headline", "summary", "importance", "sum_model"]
    per = 100 // len(cols)                                  # D1 takes at most 100 bound values per statement
    for i in range(0, len(new), per):
        part = new[i:i + per]
        db.q("INSERT OR IGNORE INTO news (" + ",".join(cols) + ") VALUES " + ",".join(["(" + ",".join("?" * len(cols)) + ")"] * len(part)),
             [({"headline": None, "summary": None, "importance": None, "sum_model": None, **x, "seen_at": now})[c] for x in part for c in cols])
    KNOWN.update(x["id"] for x in new)
    return new


def store_tags(db, nid, section, market, symbol, filed_at, title, headline, summary, importance):
    import news_summarize as NS
    tags = NS.event_tags(section, title, headline, summary, importance, market) if symbol else []
    for t in tags:
        db.q("INSERT OR IGNORE INTO news_tags (id, tag, market, symbol, filed_at) VALUES (?, ?, ?, ?, ?)", [nid, t, market, symbol, filed_at])
    return len(tags)


def tag_backlog(db, days=KEEP_DAYS, step=7):
    """Tag the items already summarised (once): a week at a time, newest first, using the filed_at index."""
    import news_summarize as NS
    now, rows = dt.datetime.now(dt.timezone.utc), []
    for i in range(0, days, step):
        hi, lo = now - dt.timedelta(days=i), now - dt.timedelta(days=i + step)
        for r in db.q("SELECT id, section, market, symbol, filed_at, title, headline, substr(summary, 1, 300) AS summary, importance FROM news "
                      "WHERE filed_at > ? AND filed_at <= ? AND symbol IS NOT NULL AND symbol != '' AND summary IS NOT NULL", [iso(lo), iso(hi)]):
            rows += [[r["id"], t, r["market"], r["symbol"], r["filed_at"]]
                     for t in NS.event_tags(r["section"], r["title"], r["headline"], r["summary"], r["importance"], r["market"])]
    for k in range(0, len(rows), 20):                 # 20 rows x 5 values: D1 allows 100 values per statement
        part = rows[k:k + 20]
        db.q("INSERT OR IGNORE INTO news_tags (id, tag, market, symbol, filed_at) VALUES " + ", ".join(["(?, ?, ?, ?, ?)"] * len(part)),
             [v for x in part for v in x])
    return len(rows)


def summarise_pending(db, limit, deadline, fresh):
    """The crux of items without one, newest first (3 tries each): fresh = only items from the last FRESH_DAYS,
    else only older ones (the backlog, e.g. the concall history load)."""
    if limit <= 0:
        return 0
    import news_summarize as NS
    now = dt.datetime.now(dt.timezone.utc)
    lo, hi = (now - dt.timedelta(days=FRESH_DAYS), now + dt.timedelta(days=1)) if fresh else (now - dt.timedelta(days=200), now - dt.timedelta(days=FRESH_DAYS))
    rows = db.q("SELECT id, section, market, symbol, company, title, detail, url, source, sum_tries, filed_at FROM news "
                "WHERE summary IS NULL AND COALESCE(sum_tries, 0) < 3 AND filed_at > ? AND filed_at <= ? ORDER BY filed_at DESC LIMIT ?",
                [iso(lo), iso(hi), limit])
    ua = SEC_UA
    done = 0

    def one(r):
        if time.time() > deadline:
            return r, None, "out of time"
        try:
            return r, NS.summarise(r, ua), None
        except Exception as e:
            return r, None, f"{type(e).__name__}: {str(e)[:160]}"

    with cf.ThreadPoolExecutor(6) as ex:
        for r, d, err in ex.map(one, rows):
            if err == "out of time":
                continue
            if not d:
                log(f"  summary failed {r['id']} {r['source']}: {err or 'refused'}")
                db.q("UPDATE news SET sum_tries = COALESCE(sum_tries, 0) + 1 WHERE id = ?", [r["id"]])
                continue
            db.q("UPDATE news SET headline=?, summary=?, importance=?, section=?, company=CASE WHEN company IS NULL OR company='' "
                 "THEN ? ELSE company END, summarized_at=?, sum_model=? WHERE id=?",
                 [d["headline"], d["summary"], d["importance"], d["section"], d["company"][:120],
                  iso(dt.datetime.now(dt.timezone.utc)), NS.MODEL, r["id"]])
            store_tags(db, r["id"], d["section"], r["market"], r["symbol"], r["filed_at"], r["title"], d["headline"], d["summary"], d["importance"])
            done += 1
    return done


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--loop", type=int, default=0, help="keep polling every --every seconds for this many seconds")
    ap.add_argument("--every", type=int, default=60)
    ap.add_argument("--backfill-days", type=int, default=0)
    ap.add_argument("--max-summaries", type=int, default=int(os.environ.get("NEWS_MAX_SUMMARIES", "60")),
                    help="summaries extracted per pass")
    a = ap.parse_args()
    if not os.environ.get("CLOUDFLARE_API_TOKEN"):
        sys.exit("CLOUDFLARE_API_TOKEN not set")
    end = time.time() + a.loop
    while True:                       # the database may be over its free daily allowance: keep the scan clock going
        try:
            db = DB()
            for s in SCHEMA:
                db.q(s)
            have_cols = {r["name"] for r in db.q("PRAGMA table_info(news)")}
            for c in NEW_COLS:
                if c.split()[0] not in have_cols:
                    db.q(f"ALTER TABLE news ADD COLUMN {c}")
            build_indexes(db)
            break
        except D1Limit as e:
            log(f"D1 free daily allowance used up - waiting (resets 00:00 UTC): {str(e)[:100]}")
            if time.time() + 300 > end:
                return
            clock()
            time.sleep(300)
    ins, us_syms, by_name = companies()
    if a.backfill_days:
        new = store(db, sec_backfill(set(us_syms), a.backfill_days))
        log(f"back-fill: {len(new)} new")
    n = summed = 0
    while True:
        t0 = time.time()
        n += 1
        clock()
        try:
            found = india(ins, by_name, None) + us(set(us_syms)) + news() + us_press_releases()
            new = store(db, found)
            by = {}
            for x in new:
                by[x["section"]] = by.get(x["section"], 0) + 1
            dl = max(end, t0 + 240) - 20
            done = summarise_pending(db, a.max_summaries, dl, fresh=True)          # today's news first, every pass
            old = summarise_pending(db, min(a.max_summaries - done, MAX_SUMMARIES_PER_RUN - summed), dl, fresh=False)
            summed += old; done += old
            db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES ('polled', ?)", [iso(dt.datetime.now(dt.timezone.utc))])
            if n == 1 or new or done:
                log(f"[{dt.datetime.now(IST):%H:%M:%S} IST] {len(found)} read, {len(new)} new {by}, {done} summarised, "
                    f"{time.time() - t0:.0f}s; D1 so far {DB.reads:,} rows read, {DB.writes:,} written")
            if n == 1:
                one_off_cleanups(db)
        except D1Limit as e:
            log(f"D1 free daily allowance used up - waiting (resets 00:00 UTC): {str(e)[:120]}")
            if time.time() + 300 > end:
                break
            time.sleep(300)
            continue
        except Exception as e:            # one bad feed or a passing network error must not end the run
            log(f"pass failed: {type(e).__name__}: {str(e)[:200]}")
        if time.time() + a.every > end:
            break
        time.sleep(max(5, a.every - (time.time() - t0)))
    log(f"run total: D1 {DB.reads:,} rows read, {DB.writes:,} written; {summed} summarised")


def one_off_cleanups(db):
    """Re-reads and deletions that only need doing once per reader version (each scans the whole table, so they
    are recorded in news_meta and never repeated). Pruning old rows uses the filed_at index and runs every time."""
    import news_summarize as NS
    db.q("DELETE FROM news WHERE filed_at < ?", [iso(dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=KEEP_DAYS))])
    db.q("DELETE FROM news_tags WHERE filed_at < ?", [iso(dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=KEEP_DAYS))])
    done = {r["k"] for r in db.q("SELECT k FROM news_meta")}
    if "rereads-xml-2026-12-15" not in done:     # other structured (XML) filings: readable fields instead of raw ones
        db.q("UPDATE news SET summary = NULL, sum_tries = 0 WHERE source = 'NSE' AND url LIKE '%.xml' AND section != 'orders' "
             "AND summary IS NOT NULL")
        db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES ('rereads-xml-2026-12-15', ?)", [iso(dt.datetime.now(dt.timezone.utc))])
    if "rereads-empty-2026-12-15" not in done:   # meeting schedules, RBI tables and subject-only letters now read
        db.q("UPDATE news SET summary = NULL, sum_tries = 0 WHERE summary = '' AND filed_at > ?",
             [iso(dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=45))])
        db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES ('rereads-empty-2026-12-15', ?)", [iso(dt.datetime.now(dt.timezone.utc))])
    if "tags-v1" not in done:                     # company events for the sector pages: tag the last KEEP_DAYS once
        log(f"event tags: {tag_backlog(db)} tagged")
        db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES ('tags-v1', ?)", [iso(dt.datetime.now(dt.timezone.utc))])
    if "tags-v2-us-orders" not in done:           # US order wins: loans, notes and mergers filed as material agreements removed
        db.q("DELETE FROM news_tags WHERE market = 'US' AND tag = 'order'")
        log(f"event tags v2: {tag_backlog(db)} checked")
        db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES ('tags-v2-us-orders', ?)", [iso(dt.datetime.now(dt.timezone.utc))])
    if "tags-v4" not in done:                     # M&A / JVs read from any filing, covering-letter openings skipped: re-tag all
        db.q("DELETE FROM news_tags")
        log(f"event tags v4: {tag_backlog(db)} tagged")
        db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES ('tags-v4', ?)", [iso(dt.datetime.now(dt.timezone.utc))])
    key = f"rereads-{NS.MODEL}"
    if key in done:
        return
    # India filings summarised by an older reader: read again (the Screener one-liner is kept as the description)
    db.q("UPDATE news SET detail = CASE WHEN detail IS NULL OR detail = '' THEN summary ELSE detail END, summary = NULL, "
         "sum_tries = 0 WHERE (source = 'NSE' OR source LIKE 'BSE filing%') AND section != 'concalls' "
         "AND summary IS NOT NULL AND COALESCE(sum_model, '') != ?", [NS.MODEL])
    db.q("UPDATE news SET section = 'updates', summary = NULL, sum_tries = 0 WHERE section = 'orders' AND title LIKE '%initiated or orders passed%'")
    # order / M&A news written before the article reader: read the article now; failed reads get another go
    db.q("UPDATE news SET detail = CASE WHEN detail IS NULL OR detail = '' THEN summary ELSE detail END, summary = NULL, "
         "sum_tries = 0 WHERE source LIKE 'Google News%' AND section IN ('orders', 'mna') AND summary IS NOT NULL "
         "AND COALESCE(sum_model, '') != ?", [NS.MODEL])
    db.q("UPDATE news SET sum_tries = 0 WHERE summary IS NULL AND sum_tries >= 3 AND COALESCE(sum_model, '') != ?", [NS.MODEL])
    db.q("UPDATE news SET summary = NULL, sum_tries = 0 WHERE section = 'actions' AND source = 'NSE' "
         "AND COALESCE(summary, '') = '' AND COALESCE(sum_model, '') != ?", [NS.MODEL])
    for w in ("football", "soccer", "cricket", "Ronaldo", "Messi", " NFL", " NBA", " MLB", " IPL", "athlete", "player", " club", "league"):
        db.q("DELETE FROM news WHERE source LIKE 'Google News%' AND title LIKE ?", [f"%{w}%"])
    db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES (?, ?)", [key, iso(dt.datetime.now(dt.timezone.utc))])
    log(f"one-off clean-ups {key} done")


if __name__ == "__main__":
    main()
