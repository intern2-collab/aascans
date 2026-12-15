"""Six months of filings and news for the News & filings page (NSE's own feed keeps only the current day).

  concalls + latest filings  Screener.in public company pages, one per NSE company: every concall of the period with
                             its transcript / presentation / recording links, and the company's latest exchange
                             announcements with their one-line description
  order inflows, M&A         Google News RSS searches by month (publisher headlines; India and US)
  corporate actions          dividends and splits from Yahoo Finance (India and US)
  US filings                 SEC filing history of every covered company (orders, M&A, results, presentations...)

Free sources only, no AI. Items land in D1 like the live poll's; SEC filings get their crux from the live poll's
summary queue.

  python tools/news_backfill.py --days 183 [--only screener,gnews,actions,sec] [--limit 50]
"""
from __future__ import annotations

import argparse
import datetime as dt
import html
import re
import sys
import time
import urllib.parse

import requests

sys.path.insert(0, __file__.rsplit("tools", 1)[0] + "tools")
import news_poll as P                     # noqa: E402
import news_summarize as NS               # noqa: E402

log = P.log
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"


def item(**k):
    k.setdefault("detail", "")
    k.setdefault("company", "")
    k.setdefault("symbol", "")
    k.setdefault("sum_model", "rules")
    return k


def importance(section, text):
    imp = NS.BASE_IMP.get(section, 2)
    if section in ("orders", "mna") and NS.crore_value(NS.big_amounts(text)) >= 500:
        imp += 1
    if re.search(r"newspaper|trading window|certificate|duplicate|loss of share|closure of", text, re.I):
        imp = 1
    return min(5, imp)


# ------------------------------------------------------------------ Screener company pages
def screener(ins: dict, since: dt.date, limit=0, sink=None, start=0, progress=None):
    """start: index in the sorted company list to begin at; progress(next_index) after each stored batch returns True
    to stop (time or the day's database-write budget used up)."""
    S = requests.Session()
    S.headers.update({"User-Agent": UA, "Accept": "text/html"})
    out, syms = [], sorted(ins)[: limit or None]
    for n, sym in enumerate(syms, 1):
        if n <= start:
            continue
        for attempt in range(4):
            try:
                r = S.get(f"https://www.screener.in/company/{urllib.parse.quote(sym)}/", timeout=30)
            except Exception:
                time.sleep(5)
                continue
            if r.status_code == 429 or r.status_code >= 500:
                time.sleep(int(r.headers.get("Retry-After", "0") or 0) or 30 * (attempt + 1))
                continue
            break
        else:
            continue
        time.sleep(1.0)
        if r.status_code != 200 or 'id="documents"' not in r.text:
            continue
        name = ins.get(sym) or sym
        doc = r.text[r.text.index('id="documents"'):]
        # announcements: <li><a href=PDF> title <div><time datetime=..>9 Dec</time> - one-line description</div></a></li>
        ann = doc.split("Annual reports", 1)[0]
        for li in re.findall(r"(?is)<li[^>]*>(.*?)</li>", ann):
            href = re.search(r'href="([^"]+)"', li)
            when = re.search(r'datetime="([^"]+)"', li)
            if not href or not when:
                continue
            d = P.parse_time(when.group(1))
            if not d or d.date() < since:
                continue
            title = re.sub(r"\s+\d{1,2} [A-Z][a-z]{2}( \d{4})?$", "", P.clean(re.split(r"(?is)<div", li, maxsplit=1)[0], 250))
            desc = P.clean(re.sub(r"(?is)^.*?</time>\s*-?", "", li), 600)
            title = re.sub(r"^Announcement under Regulation 30 \(LODR\)\s*-?\s*", "", title, flags=re.I).strip() or title
            sec = P.nse_section(title, desc)
            if not sec:
                continue
            out.append(item(id=P.nid("scr", sym, when.group(1), title), section=sec, market="IN", symbol=sym, company=name,
                            title=title, headline=(desc.split(". ")[0][:150] if desc else title), summary=None, detail=desc,
                            sum_model=None, importance=importance(sec, title + " " + desc), url=html.unescape(href.group(1)),
                            source="BSE filing (via Screener)", filed_at=P.iso(d)))
        # concalls: <li> Nov 2026 <a>Transcript</a> <a>PPT</a> <a>REC</a></li>
        cc = doc.split(">Concalls<", 1)[1] if ">Concalls<" in doc else ""
        for li in re.findall(r"(?is)<li[^>]*>(.*?)</li>", cc.split("</ul>", 1)[0]):
            mon = re.search(r"([A-Z][a-z]{2}) (\d{4})", P.clean(li))
            if not mon:
                continue
            d = dt.datetime.strptime(f"15 {mon.group(1)} {mon.group(2)}", "%d %b %Y").replace(tzinfo=dt.timezone.utc)
            if d.date() < since - dt.timedelta(days=15):
                continue
            links = []
            for a in re.findall(r'(?is)<a[^>]+href="(https?://[^"]+)"[^>]*>(.*?)</a>', li):
                lab = P.clean(a[1])
                if lab in ("Transcript", "PPT", "REC", "Notes"):
                    links.append((lab, html.unescape(a[0])))
            if not links:
                continue
            what = {"Transcript": "transcript", "PPT": "investor presentation", "REC": "call recording", "Notes": "notes"}
            have = ", ".join(what[l] for l, _ in links)
            out.append(item(id=P.nid("scrcc", sym, mon.group(0)), section="concalls", market="IN", symbol=sym, company=name,
                            title=f"Earnings call {mon.group(0)}", headline=f"{name}: earnings call, {mon.group(0)}",
                            summary=f"Available: {have}.", detail="\n".join(f"{l}|{u}" for l, u in links),
                            importance=3, url=links[0][1], source="BSE filing (via Screener)", filed_at=P.iso(d)))
        if n % 200 == 0:
            log(f"  Screener: {n}/{len(syms)} companies, {len(out)} items")
            if sink and out:                     # store as it goes, so a time limit never loses the work done
                sink(out)
                out = []
            if progress and progress(n):
                log(f"Screener: stopping at {n}/{len(syms)}; the next run carries on from here")
                return out
    log(f"Screener: {len(out)} items from {len(syms)} companies")
    return out


# ------------------------------------------------------------------ Google News RSS
GN_QUERIES = [
    ("orders", "IN", '("bags order" OR "receives order" OR "wins order" OR "secures order" OR "bags contract" OR "order worth" OR "letter of award" OR "order inflow")'),
    ("mna", "IN", '("to acquire" OR "acquires" OR "acquisition of" OR "merger" OR "amalgamation" OR "demerger" OR "open offer" OR "stake sale") (Ltd OR NSE OR BSE)'),
    ("orders", "US", '("awarded a contract" OR "wins contract" OR "secures contract" OR "contract worth" OR "receives order")'),
    ("mna", "US", '("to acquire" OR "definitive agreement" OR "merger agreement" OR "tender offer" OR "all-cash deal")'),
]


SPORTS = re.compile(r"football|soccer|cricket|\bplayer|\bclub\b|league|ronaldo|messi|\bnfl\b|\bnba\b|\bmlb\b|\bnhl\b|"
                    r"transfer|\bcoach|\bipl\b|athlete|quarterback|pitcher|striker|wwe|ufc|olympi", re.I)


def gnews(since: dt.date):
    out, today = [], dt.date.today()
    for sec, mkt, q in GN_QUERIES:
        geo = "hl=en-IN&gl=IN&ceid=IN:en" if mkt == "IN" else "hl=en-US&gl=US&ceid=US:en"
        start = since
        while start < today:
            end = min(today + dt.timedelta(days=1), start + dt.timedelta(days=10))
            url = (f"https://news.google.com/rss/search?q={urllib.parse.quote(q + f' after:{start} before:{end}')}&{geo}")
            try:
                its = P.items(P.get(url))
            except Exception as e:
                log(f"Google News {sec}/{mkt} {start}: {e}")
                its = []
            for it in its:
                title, link = P.clean(it.get("title"), 300), it.get("link", "")
                src = P.clean(it.get("source") or "", 80) or (title.rsplit(" - ", 1)[-1] if " - " in title else "")
                head = re.sub(r"\s+-\s+[^-]{2,80}$", "", title)
                when = P.parse_time(it.get("pubDate", ""))
                if not when or not link or SPORTS.search(head):
                    continue
                out.append(item(id=P.nid("gn", head.lower()[:120]), section=sec, market=mkt, title=head, headline=head,
                                summary=f"Reported by {src}." if src else "", importance=importance(sec, head),
                                url=link, source=f"Google News · {src}" if src else "Google News", filed_at=P.iso(when)))
            start = end
            time.sleep(2)
    log(f"Google News: {len(out)} headlines")
    return out


# ------------------------------------------------------------------ dividends and splits (Yahoo Finance)
def actions(ins: dict, us: dict, since: dt.date):
    import yfinance as yf
    out = []
    for mkt, names, suffix, cur in (("IN", ins, ".NS", "₹"), ("US", us, "", "$")):
        syms = sorted(names)
        for i in range(0, len(syms), 150):
            part = syms[i:i + 150]
            tick = {(s.replace(".", "-") + suffix): s for s in part}
            try:
                df = yf.download(list(tick), period="7mo", actions=True, progress=False, group_by="ticker", threads=True,
                                 auto_adjust=False)
            except Exception as e:
                log(f"Yahoo actions {mkt} {i}: {e}")
                continue
            for y, s in tick.items():
                try:
                    sub = df[y] if len(tick) > 1 else df
                except KeyError:
                    continue
                for col, kind in (("Dividends", "div"), ("Stock Splits", "split")):
                    if col not in sub:
                        continue
                    ser = sub[col].dropna()
                    for d, v in ser[ser > 0].items():
                        if d.date() < since:
                            continue
                        name = names.get(s) or s
                        if kind == "div":
                            head = f"{name}: dividend {cur}{v:g} per share, ex-date {d:%d %b %Y}"
                        else:
                            r = f"{v:g}:1" if v >= 1 else f"1:{1 / v:g}"
                            head = f"{name}: stock split / bonus adjustment {r}, ex-date {d:%d %b %Y}"
                        out.append(item(id=P.nid("yfa", mkt, s, kind, f"{d:%Y-%m-%d}"), section="actions", market=mkt,
                                        symbol=s, company=name, title=head, headline=head,
                                        summary=("Dividend of " + f"{cur}{v:g} per share; shareholders on record before the ex-date get it."
                                                 if kind == "div" else "Share count changes by this ratio from the ex-date (split or bonus)."),
                                        importance=2, url=f"https://finance.yahoo.com/quote/{y}/history/",
                                        source="Yahoo Finance", filed_at=P.iso(dt.datetime(d.year, d.month, d.day, 4, 0, tzinfo=dt.timezone.utc))))
            time.sleep(1)
    log(f"Yahoo corporate actions: {len(out)}")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=183)
    ap.add_argument("--only", default="screener,gnews,actions,sec")
    ap.add_argument("--limit", type=int, default=0, help="Screener: first N companies only (test)")
    ap.add_argument("--dry", action="store_true", help="print counts, write nothing")
    ap.add_argument("--resume", action="store_true",
                    help="Screener: carry on from where the last run stopped; stop before the day's write budget")
    ap.add_argument("--write-budget", type=int, default=35000,
                    help="D1 rows this run may write (free plan: 100k a day shared with the live poll and the site)")
    a = ap.parse_args()
    since = dt.date.today() - dt.timedelta(days=a.days)
    ins, us, _ = P.companies()
    parts = set(a.only.split(","))
    db = None if a.dry else P.DB()
    if db:
        for s in P.SCHEMA:
            db.q(s)
        have = {r["name"] for r in db.q("PRAGMA table_info(news)")}
        for c in P.NEW_COLS:
            if c.split()[0] not in have:
                db.q(f"ALTER TABLE news ADD COLUMN {c}")

    def save(name, rows):
        import collections
        log(f"{name}: {len(rows)} items {dict(collections.Counter(r['section'] for r in rows))}")
        if db and rows:
            new = P.store(db, rows)
            log(f"{name}: {len(new)} new stored")
        return rows

    if "gnews" in parts:
        save("Google News", gnews(since))
    if "actions" in parts:
        save("Corporate actions", actions(ins, us, since))
    if "sec" in parts:
        rows = P.sec_backfill(set(us), a.days)
        rows = [r for r in rows if not re.fullmatch(r"8-K items (5\.07|3\.02|5\.03|9\.01)(, (5\.07|3\.02|5\.03|9\.01))*", r["title"])]
        save("SEC filings", rows)
    if "screener" in parts:
        start, t_end = 0, time.time() + 300 * 60
        if db and a.resume:
            meta = {r["k"]: r["v"] for r in db.q("SELECT k, v FROM news_meta WHERE k LIKE 'screener-%'")}
            if meta.get("screener-done"):
                log(f"Screener history complete ({meta['screener-done']}); nothing to do")
                parts.discard("screener")
            start = int(meta.get("screener-next") or 0)

        def progress(n):
            db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES ('screener-next', ?)", [str(n)])
            log(f"  D1 this run: {P.DB.reads:,} rows read, {P.DB.writes:,} written")
            return P.DB.writes > a.write_budget or time.time() > t_end
    if "screener" in parts:
        log(f"Screener: starting at company {start + 1}")
        rows = screener(ins, since, a.limit, sink=None if a.dry else (lambda r: save("Screener", r)),
                        start=start, progress=None if a.dry else progress)
        if a.dry:
            for r in rows[:12]:
                print(" ", r["section"], r["symbol"], r["filed_at"][:10], "|", r["headline"][:110])
        save("Screener", rows)
        if db and a.resume and not (P.DB.writes > a.write_budget or time.time() > t_end):
            db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES ('screener-done', ?)", [dt.date.today().isoformat()])
            db.q("INSERT OR REPLACE INTO news_meta (k, v) VALUES ('screener-next', '0')")
            log("Screener history complete")


if __name__ == "__main__":
    main()
