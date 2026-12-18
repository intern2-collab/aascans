"""Model portfolios, user portfolios and logins - the build step (GitHub Actions, after build_site.py).

    python tools/portfolios.py --dist dist      prints the D1 database id (for wrangler.toml) as its last line

1. Makes sure the Cloudflare D1 database 'aascans' exists and has the tables in fnlib/schema.sql.
2. First admin: AASCANS_ADMIN_EMAIL + AASCANS_ADMIN_PASSWORD (GitHub secrets) create the admin login once, if that
   email has none yet. The password is stored only as a PBKDF2 hash; later changes are made on the site.
3. Every six months (cycles start 1 June and 1 December; saved from the 3rd, after the monthly screener refresh on the
   1st), saves the AASCANS model portfolios: the top 3 by AASCANS score of every market-cap band, sector and theme,
   India and US - the same top 3 the screener page shows (tools/aascans_score.py).
4. Entry prices: each model pick and each user holding is bought at the close of its start day (the first close on or
   after it). User holdings get whole shares: floor(amount / price); the rest stays as cash.
5. Records the daily closes of every stock held and every benchmark in D1 (Yahoo keeps no history for some NSE
   indices, so the site keeps its own), and writes dist/data/portfolio/{models,prices}.json for the pages.
Needs CLOUDFLARE_API_TOKEN (with D1 edit rights) and CLOUDFLARE_ACCOUNT_ID; without them it only notes that.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import re
import sys
import time
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT)); sys.path.insert(0, str(ROOT / "tools"))
import aascans_score as SC                       # noqa: E402
from pwhash import pbkdf2                         # noqa: E402
from ipo_momentum import data as D               # noqa: E402

DB_NAME = "aascans"
API = "https://api.cloudflare.com/client/v4/accounts/{acct}/d1/database"
TZ = {"in": ZoneInfo("Asia/Kolkata"), "us": ZoneInfo("America/New_York")}
SNAPSHOT_FROM_DAY = 3                            # cycles start on the 1st; the snapshot waits for the screener refresh

MAIN = {"in": ("Nifty 50", "^NSEI"), "us": ("S&P 500", "^GSPC")}
CAP_BENCH = {
    "in": {"Large": ("Nifty 100", "^CNX100"), "Mid": ("Nifty Midcap 150", "NIFTYMIDCAP150.NS"),
           "Small": ("Nifty Smallcap 250", "NIFTYSMLCAP250.NS"), "Micro": ("Nifty Microcap 250", "NIFTY_MICROCAP250.NS")},
    "us": {"Large": ("Russell 1000", "^RUI"), "Mid": ("S&P MidCap 400", "^MID"), "Small": ("Russell 2000", "^RUT"),
           "Micro": ("iShares Micro-Cap ETF (IWC)", "IWC")}}
SECTOR_BENCH = {
    "in": {"Financial Services": ("Nifty Financial Services", "NIFTY_FIN_SERVICE.NS"), "Healthcare": ("Nifty Healthcare", "NIFTY_HEALTHCARE.NS"),
           "Fast Moving Consumer Goods": ("Nifty FMCG", "^CNXFMCG"), "Information Technology": ("Nifty IT", "^CNXIT"),
           "Automobile and Auto Components": ("Nifty Auto", "^CNXAUTO"), "Realty": ("Nifty Realty", "^CNXREALTY"),
           "Media, Entertainment & Publication": ("Nifty Media", "^CNXMEDIA"), "Metals & Mining": ("Nifty Metal", "^CNXMETAL"),
           "Oil, Gas & Consumable Fuels": ("Nifty Oil & Gas", "NIFTY_OIL_AND_GAS.NS"), "Consumer Durables": ("Nifty Consumer Durables", "NIFTY_CONSR_DURBL.NS"),
           "Chemicals": ("Nifty Chemicals", "NIFTY_CHEMICALS.NS"), "Power": ("Nifty Energy", "^CNXENERGY"), "Utilities": ("Nifty Energy", "^CNXENERGY"),
           "Construction": ("Nifty Infrastructure", "^CNXINFRA"), "Construction Materials": ("Nifty Infrastructure", "^CNXINFRA"),
           "Services": ("Nifty Services Sector", "^CNXSERVICE"), "Consumer Services": ("Nifty Services Sector", "^CNXSERVICE")},
    "us": {"Technology": ("Technology (XLK)", "XLK"), "Financial Services": ("Financials (XLF)", "XLF"), "Healthcare": ("Health Care (XLV)", "XLV"),
           "Energy": ("Energy (XLE)", "XLE"), "Industrials": ("Industrials (XLI)", "XLI"), "Consumer Cyclical": ("Consumer Discretionary (XLY)", "XLY"),
           "Consumer Defensive": ("Consumer Staples (XLP)", "XLP"), "Utilities": ("Utilities (XLU)", "XLU"), "Basic Materials": ("Materials (XLB)", "XLB"),
           "Real Estate": ("Real Estate (XLRE)", "XLRE"), "Communication Services": ("Communication Services (XLC)", "XLC")}}
BROAD = {"in": ("Nifty 500", "^CRSLDX"), "us": ("Russell 3000 (IWV)", "IWV")}
KINDS = [("cap", "Market Cap Category"), ("sector", "Sector"), ("theme", "Theme")]
# model portfolios only take companies of at least Rs 1,000 Cr (US: $120 m, about the same); the screener's own top 3
# and users' own portfolios have no such limit
MIN_CAP = {"in": ("Market Cap (Cr)", 1000), "us": ("Market Cap", 120e6)}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ------------------------------------------------------------------ Cloudflare D1 (REST)
def _cf(method, path="", **kw):
    url = API.format(acct=os.environ["CLOUDFLARE_ACCOUNT_ID"]) + path
    r = requests.request(method, url, headers={"Authorization": f"Bearer {os.environ['CLOUDFLARE_API_TOKEN']}"}, timeout=60, **kw)
    try:
        j = r.json()
    except ValueError:
        raise RuntimeError(f"Cloudflare D1 {method} {path}: HTTP {r.status_code}")
    if not j.get("success"):
        raise RuntimeError(f"Cloudflare D1 {method} {path}: {j.get('errors')}")
    return j["result"]


class DB:
    def __init__(self):
        found = [d for d in _cf("GET", params={"name": DB_NAME}) if d["name"] == DB_NAME]
        self.id = found[0]["uuid"] if found else _cf("POST", json={"name": DB_NAME})["uuid"]

    def q(self, sql, params=None) -> list[dict]:
        res = _cf("POST", f"/{self.id}/query", json={"sql": sql, "params": params or []})
        return res[-1]["results"] if res else []

    def many(self, head, rows, width):
        """Multi-row INSERT in chunks (D1 binds at most 100 parameters per statement)."""
        per = max(1, 100 // width)
        for i in range(0, len(rows), per):
            part = rows[i:i + per]
            self.q(head + ", ".join(["(" + ", ".join(["?"] * width) + ")"] * len(part)), [x for r in part for x in r])


def ensure_schema(db: DB):
    sql = (ROOT / "fnlib" / "schema.sql").read_text(encoding="utf-8")
    for st in re.sub(r"--[^\n]*", "", sql).split(";"):
        st = st.strip()
        if not st:
            continue
        try:
            db.q(st)
        except Exception as e:                       # a column added by an earlier run: ALTER ... ADD COLUMN is not repeatable
            if st.upper().startswith("ALTER TABLE") and "duplicate column" in str(e).lower():
                continue
            raise




def bootstrap_admin(db: DB):
    email = (os.environ.get("AASCANS_ADMIN_EMAIL") or "").strip().lower()
    pw = os.environ.get("AASCANS_ADMIN_PASSWORD") or ""
    if not email or not pw:
        log("first admin: AASCANS_ADMIN_EMAIL / AASCANS_ADMIN_PASSWORD secrets not set - skipped")
        return
    if len(pw) < 10:
        log("first admin: the password secret is shorter than 10 characters - not created")
        return
    if db.q("SELECT id FROM users WHERE email = ?", [email]):
        return
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    db.q("INSERT INTO users (email, name, pass, role, active, created_at, updated_at) VALUES (?, ?, ?, 'admin', 1, ?, ?)",
         [email, "Admin", pbkdf2(pw), now, now])
    log("first admin: login created")


# ------------------------------------------------------------------ six-monthly model portfolios
def cycle_of(d: dt.date) -> dt.date:
    if d.month == 12:
        return dt.date(d.year, 12, 1)
    if d.month >= 6:
        return dt.date(d.year, 6, 1)
    return dt.date(d.year - 1, 12, 1)


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40]


def bench_for(k: str, kind: str, grp: str) -> list:
    second = (CAP_BENCH[k].get(grp) if kind == "cap" else SECTOR_BENCH[k].get(grp) if kind == "sector" else None) or BROAD[k]
    return [list(MAIN[k]), list(second)]


def snapshot(db: DB, dist: Path):
    themes = json.loads((dist / "themes.json").read_text(encoding="utf-8")) if (dist / "themes.json").exists() else {}
    for k in ("in", "us"):
        today = dt.datetime.now(TZ[k]).date()
        cyc = cycle_of(today)
        if today < cyc + dt.timedelta(days=SNAPSHOT_FROM_DAY - 1):
            continue
        key = cyc.strftime("%Y-%m")
        have = db.q("SELECT id, picks FROM models WHERE cycle = ? AND market = ?", [key, k])
        started = any(p.get("entry_price") is not None for m in have for p in json.loads(m["picks"]))
        if have and started:
            continue
        f = dist / "data" / "screener" / f"{k}.json"
        if not f.exists():
            log(f"model portfolios {k}: no screener data - not saved")
            continue
        d = json.loads(f.read_text(encoding="utf-8"))
        R = SC.augment(k, d["cols"], d["rows"], themes)
        if len(R) < 500:
            log(f"model portfolios {k}: only {len(R)} companies in the screener data - not saved")
            continue
        col, lim = MIN_CAP[k]
        R = [r for r in R if isinstance(r.get(col), (int, float)) and r[col] >= lim]
        now = dt.datetime.now(dt.timezone.utc).isoformat()
        rows = []
        for kind, level in KINDS:
            for grp, picks in sorted(SC.top3(R, level).items()):
                if not picks:
                    continue
                pk = [{"symbol": r["Symbol"], "name": r.get("Name") or "", "score": r["AASCANS Score"], "tests": r["Tests Met"]} for r in picks]
                rows.append([f"{key}-{k}-{kind}-{slug(grp)}", key, k, kind, grp, now, today.isoformat(),
                             json.dumps(pk), json.dumps(bench_for(k, kind, grp)), d.get("read", "")])
        if have:        # saved but not bought yet: the picks follow the current rules and data until the first close
            if sorted((r[0], r[7]) for r in rows) == sorted((m["id"], m["picks"]) for m in have):
                continue
            db.q("DELETE FROM models WHERE cycle = ? AND market = ?", [key, k])
            log(f"model portfolios {k}: not started yet - replaced with picks under the current rules")
        db.many("INSERT OR IGNORE INTO models (id, cycle, market, kind, grp, created_at, start_date, picks, bench, data_read) VALUES ",
                rows, 10)
        log(f"model portfolios {k}: {len(rows)} saved for the {cyc:%b %Y} cycle (start {today})")


# ------------------------------------------------------------------ prices
def ysym(k: str, s: str) -> str:
    if s.startswith("^") or s.endswith(".NS") or s.endswith(".BO"):
        return s
    return s + ".NS" if k == "in" else s.replace(".", "-")


def _suffix(y: str) -> str:
    return ".NS" if y.endswith(".NS") or y.endswith(".BO") or y in ("^NSEI", "^CNX100", "^CRSLDX") or y.startswith("^CNX") or y == "^NSEBANK" else ""


def fetch_closes(y: str, since: dt.date) -> list[tuple[str, float]]:
    """Daily closes since a day. An NSE SME-board stock is listed on Yahoo as SYMBOL-SM.NS (latest close only, so the
    site's own record builds its history); it is still saved under SYMBOL.NS."""
    out = _closes(y, since)
    if not out and y.endswith(".NS") and not y.startswith("^") and "_" not in y and not y.startswith("NIFTY"):
        out = _closes(y[:-3] + "-SM.NS", since)
    return out


def _closes(y: str, since: dt.date) -> list[tuple[str, float]]:
    days = (dt.date.today() - since).days
    rng = next(r for lim, r in ((25, "1mo"), (85, "3mo"), (175, "6mo"), (360, "1y"), (720, "2y"), (1800, "5y"), (10 ** 6, "10y")) if days <= lim)
    df = D._to_frame(D._chart(y, rng=rng))
    if df is None or not len(df):
        return []
    df = D.drop_unfinished_bar(df, _suffix(y))
    out = [(i.date().isoformat(), round(float(c), 4)) for i, c in df["close"].items() if c == c and i.date() >= since]
    return out


def record_prices(db: DB, need: dict[str, dt.date]) -> dict[str, list]:
    have = {r["sym"]: r["last"] for r in db.q("SELECT sym, MAX(d) AS last FROM closes GROUP BY sym")}
    new = []
    for y, start in sorted(need.items()):
        since = start if y not in have else max(start, dt.date.fromisoformat(have[y]) - dt.timedelta(days=7))
        try:
            bars = fetch_closes(y, since)
        except Exception as e:                              # one symbol failing never stops the rest
            log(f"prices: {y} failed ({str(e)[:80]})")
            bars = []
        new += [[y, d, c] for d, c in bars]
        time.sleep(0.25)
    if new:
        db.many("INSERT OR REPLACE INTO closes (sym, d, close) VALUES ", new, 3)
    series: dict[str, list] = {}
    syms = sorted(need)
    for i in range(0, len(syms), 90):
        part = syms[i:i + 90]
        for r in db.q(f"SELECT sym, d, close FROM closes WHERE sym IN ({','.join('?' * len(part))}) ORDER BY sym, d", part):
            series.setdefault(r["sym"], []).append([r["d"], r["close"]])
    log(f"prices: {len(new)} closes recorded for {len(need)} symbols")
    return series


def first_close_on_or_after(series: list, day: str):
    for d, c in series or []:
        if d >= day:
            return d, c
    return None, None


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", default="dist")
    a = ap.parse_args()
    dist = Path(a.dist)
    out = dist / "data" / "portfolio"
    out.mkdir(parents=True, exist_ok=True)
    if not os.environ.get("CLOUDFLARE_API_TOKEN") or not os.environ.get("CLOUDFLARE_ACCOUNT_ID"):
        log("portfolios: no Cloudflare token - skipped")
        (out / "models.json").write_text(json.dumps({"models": [], "note": "not set up"}), encoding="utf-8")
        return
    db = DB()
    ensure_schema(db)
    bootstrap_admin(db)
    try:
        snapshot(db, dist)
    except Exception as e:
        log(f"model portfolios: failed ({e})")
    models = db.q("SELECT * FROM models ORDER BY cycle DESC, market, kind, grp")
    holds = db.q("SELECT h.id, h.symbol, h.entry_date, h.entry_price, h.amount, p.market FROM holdings h JOIN portfolios p ON p.id = h.portfolio_id")
    need: dict[str, dt.date] = {}

    def want(y, day):
        d0 = dt.date.fromisoformat(day) - dt.timedelta(days=7)      # a week before the start: the chart's first point
        need[y] = min(need.get(y, d0), d0)
    for m in models:
        for p in json.loads(m["picks"]):
            want(ysym(m["market"], p["symbol"]), m["start_date"])
        for _, y in json.loads(m["bench"]):
            want(y, m["start_date"])
    for h in holds:
        want(ysym(h["market"], h["symbol"]), h["entry_date"])
    for k in ("in", "us"):                                          # the main benchmarks are always kept up to date
        for b in [MAIN[k], BROAD[k], *CAP_BENCH[k].values(), *SECTOR_BENCH[k].values()]:
            want(b[1], "2026-12-01")
    series = record_prices(db, need)

    # entry prices: the first close on or after the start day
    for m in models:
        picks, changed = json.loads(m["picks"]), False
        for p in picks:
            if p.get("entry_price") is None:
                d, c = first_close_on_or_after(series.get(ysym(m["market"], p["symbol"])), m["start_date"])
                if c is not None:
                    p["entry_date"], p["entry_price"], changed = d, c, True
        if changed:
            db.q("UPDATE models SET picks = ? WHERE id = ?", [json.dumps(picks), m["id"]])
            m["picks"] = json.dumps(picks)
    for h in holds:
        if h["entry_price"] is None:
            d, c = first_close_on_or_after(series.get(ysym(h["market"], h["symbol"])), h["entry_date"])
            if c:
                db.q("UPDATE holdings SET entry_date = ?, entry_price = ?, shares = ? WHERE id = ?",
                     [d, c, math.floor(h["amount"] / c), h["id"]])

    (out / "models.json").write_text(json.dumps({
        "generated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "models": [{**{k: m[k] for k in ("id", "cycle", "market", "kind", "grp", "start_date", "data_read")},
                    "picks": json.loads(m["picks"]), "bench": json.loads(m["bench"])} for m in models],
        "bench_all": {k: [MAIN[k], BROAD[k]] for k in ("in", "us")}}, separators=(",", ":")), encoding="utf-8")
    (out / "prices.json").write_text(json.dumps({
        "generated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), "series": series},
        separators=(",", ":")), encoding="utf-8")
    log(f"portfolios: {len(models)} model portfolios, {len(holds)} user holdings, {len(series)} price series")
    print(db.id)


if __name__ == "__main__":
    main()
