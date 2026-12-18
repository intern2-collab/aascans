"""
us_screener.py  -  US (Russell 3000) screener, mirroring the India one.

Pulls fundamentals from SEC EDGAR (via us_fundamentals.py), price + institutional
ownership from yfinance, computes the SAME multi-year ROCE/ROE/OPM/Sales/Profit
trends + sustained-improvement flags, and writes a Google Sheet with:
  * a main 'screener' tab (every metric, 6 years each + flags)
  * one tab per metric (ROCE Improving, ROE Improving, ...)
  * a combined 'ALL IMPROVING' tab
Institutional ownership is snapshotted each run to build QoQ/YoY going forward.

SETUP (one time):
  1. pip install requests pandas gspread oauth2client yfinance openpyxl
  2. Create a blank Google Sheet, share it (Editor) with your service-account
     email (the one in CREDS_FILE), and paste its ID into SPREADSHEET_ID below.
  3. Put your email in us_fundamentals.SEC_UA (already done for the test).
  4. Universe: either let it download the Russell 3000 from iShares IWV, or set
     UNIVERSE_CSV to a local CSV that has a 'Ticker' column.

RUN:
  python us_screener.py --limit 25      # test on 25 names first
  python us_screener.py                 # full Russell 3000 (long; resumable)
  python us_screener.py --resume        # continue an interrupted run
"""
from __future__ import annotations

import argparse
import datetime as dt
import io
import json
import os
import sys
import time

import pandas as pd
import requests
import gspread
from oauth2client.service_account import ServiceAccountCredentials

import us_fundamentals as F   # the validated SEC data layer

# ========================= CONFIG =========================
CREDS_FILE     = os.environ.get("GOOGLE_CREDS_FILE", os.path.join(os.path.dirname(os.path.abspath(__file__)), "credentials.json"))
# Same workbook as the India screener ("Client Stocks List"); US data goes into
# its own US-prefixed tabs so it never collides with the Indian tabs.
SPREADSHEET_ID = os.environ.get("SCREENER_SHEET_ID", "")   # .env.screener (read by us_fundamentals) / a GitHub secret
TAB_NAME       = "US Screener"
UNIVERSE_CSV   = os.path.join(os.path.dirname(os.path.abspath(__file__)), "russell3000.csv")   # local CSV w/ a 'Ticker' column; "" = download IWV
PROGRESS_FILE  = "us_screener_progress.json"
INST_HISTORY   = "us_inst_history.json"
NYEARS         = F.NYEARS

IWV_URL = ("https://www.ishares.com/us/products/239714/"
           "ishares-russell-3000-etf/1467271812596.ajax"
           "?fileType=csv&fileName=IWV_holdings&dataType=fund")

METRICS = ["ROCE", "ROE", "OPM", "Sales", "Profit"]
# tabs: label -> the row's boolean key
METRIC_TABS = {
    "US ROCE Improving":   "ROCE_improving",
    "US ROE Improving":    "ROE_improving",
    "US OPM Improving":    "OPM_improving",
    "US Sales Improving":  "Sales_improving",
    "US Profit Improving": "Profit_improving",
    "US Inst Improving":   "Inst_improving",
    "US ALL IMPROVING":    "ALL_improving",
}


# ========================= UNIVERSE =========================
def _parse_holdings_text(text):
    """Parse an iShares-style holdings CSV (preamble + header + footer) OR a
    plain CSV with a Ticker/Symbol column. Returns a ticker list, or None if no
    usable header is found."""
    lines = text.splitlines()
    hdr = next((idx for idx, ln in enumerate(lines)
                if ln.lower().lstrip('"').lstrip().startswith(("ticker", "symbol"))),
               None)
    if hdr is None:
        return None
    tbl = pd.read_csv(io.StringIO("\n".join(lines[hdr:])),
                      engine="python", on_bad_lines="skip")
    tbl.columns = [str(c).strip() for c in tbl.columns]
    tcol = next((c for c in tbl.columns if c.lower() in ("ticker", "symbol")), None)
    if not tcol:
        return None
    acol = next((c for c in tbl.columns if c.lower() in ("asset class", "assetclass")), None)
    if acol:                                   # keep only equity holdings
        tbl = tbl[tbl[acol].astype(str).str.strip().str.lower() == "equity"]
    return tbl[tcol].dropna().astype(str).str.strip().str.upper().tolist()


def load_universe():
    if UNIVERSE_CSV and os.path.exists(UNIVERSE_CSV):
        print(f"[UNIV] reading local universe file: {UNIVERSE_CSV}")
        with open(UNIVERSE_CSV, encoding="utf-8-sig", errors="replace") as f:
            text = f.read()
    else:
        print("[UNIV] downloading Russell 3000 (iShares IWV) ...")
        r = requests.get(IWV_URL, headers={"User-Agent": "Mozilla/5.0"}, timeout=60)
        r.raise_for_status()
        text = r.content.decode("utf-8-sig", "replace")

    syms = _parse_holdings_text(text)
    if not syms:
        snippet = text[:200].replace("\n", " \\n ")
        raise RuntimeError(
            "Could not find a 'Ticker'/'Symbol' column in the holdings file.\n"
            f"First 200 chars received: {snippet!r}\n\n"
            "FIX: download the IWV holdings CSV by hand and point the script at it:\n"
            "  1. Open https://www.ishares.com/us/products/239714/ishares-russell-3000-etf\n"
            "  2. Under 'Holdings', click 'Download Holdings' (CSV).\n"
            "  3. Save it in this folder, e.g. IWV_holdings.csv\n"
            "  4. In us_screener.py set:  UNIVERSE_CSV = \"IWV_holdings.csv\"\n"
            "Then re-run. (The parser handles that file's preamble/footer.)")
    # clean: drop cash lines, blanks, class tickers with dots handled as-is
    bad = {"", "-", "CASH", "USD", "MARGIN_USD", "BLK CSH FND TREASURY SL AGENCY"}
    out, seen = [], set()
    for s in syms:
        if s and s not in bad and s not in seen and s.replace(".", "").isalnum():
            out.append(s); seen.add(s)
    print(f"[UNIV] {len(out)} tickers")
    return out


# ========================= yfinance (price + institutions) =========================
def yf_quote(ticker):
    out = {"price": "", "mktcap": "", "pe": "", "pb": "", "inst_pct": "", "name": "", "sector": "", "industry": ""}
    import yfinance as yf          # outside the try: a missing package must stop the run, not blank every company
    try:
        info = yf.Ticker(ticker).get_info()
        out["price"] = info.get("currentPrice") or info.get("regularMarketPrice") or ""
        out["mktcap"] = info.get("marketCap") or ""
        out["pe"] = info.get("trailingPE") or ""
        pb = info.get("priceToBook")
        out["pb"] = round(pb, 2) if isinstance(pb, (int, float)) else ""
        out["name"] = info.get("longName") or info.get("shortName") or ""
        out["sector"] = info.get("sector") or ""
        out["industry"] = info.get("industry") or ""
        hp = info.get("heldPercentInstitutions")
        out["inst_pct"] = round(hp * 100, 2) if isinstance(hp, (int, float)) else ""
    except Exception:
        pass
    return out


def _load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def inst_trend(ticker, inst_pct, hist, today):
    """Snapshot institutional % and compute change vs ~90d and ~365d ago from
    the accumulated history. Returns (qoq, yoy, improving)."""
    rec = hist.setdefault(ticker, {})
    if isinstance(inst_pct, (int, float)):
        rec[today] = inst_pct
    dates = sorted(rec.keys())
    if not dates:
        return "", "", False
    latest = rec[dates[-1]]
    def _closest(days):
        target = (dt.date.fromisoformat(dates[-1]) - dt.timedelta(days=days)).isoformat()
        prior = [d for d in dates if d <= target]
        return rec[prior[-1]] if prior else None
    q = _closest(90); y = _closest(365)
    qoq = round(latest - q, 2) if isinstance(q, (int, float)) else ""
    yoy = round(latest - y, 2) if isinstance(y, (int, float)) else ""
    improving = isinstance(qoq, (int, float)) and qoq > 0
    return qoq, yoy, improving


def _money(v):
    """Format a dollar figure as $X.XXB / $X.XXM (millions if under a billion)."""
    if not isinstance(v, (int, float)):
        return ""
    sign = "-" if v < 0 else ""
    a = abs(v)
    if a >= 1e9:
        return f"{sign}${a/1e9:,.2f}B"
    if a >= 1e6:
        return f"{sign}${a/1e6:,.2f}M"
    if a >= 1e3:
        return f"{sign}${a/1e3:,.2f}K"
    return f"{sign}${a:,.0f}"


# ========================= per-ticker row =========================
def _v(pair):
    """(value, reason) from us_fundamentals -> the cell: the value, else the reason ('n/a: ...'), never a blank."""
    if isinstance(pair, tuple):
        val, why = pair
        return val if val != "" else (why or "n/a")
    return pair


def build_row(ticker, hist, today):
    m = F.metrics_for(ticker)
    q = yf_quote(ticker)
    err = m.get("error")
    why = m.get("why", {})

    def _h(key, idx=0):
        """A year's value from a metric series, else the reason it has none."""
        s = m.get(key)
        if isinstance(s, list) and len(s) > idx and isinstance(s[idx], (int, float)):
            return s[idx]
        if err:
            return f"n/a: {err}"
        w = why.get(key) or []
        return w[idx] if len(w) > idx and w[idx] else "n/a"

    na_err = f"n/a: {err}" if err else "n/a"
    ttm = m.get("TTMProfit")
    pe = q["pe"]
    # Yahoo's P/E is checked against the SEC: a loss over the last four quarters has no P/E (HPK, VOR showed 0.05)
    if isinstance(ttm, (int, float)) and ttm <= 0:
        pe = "n/a: loss-making (SEC TTM)"
    elif isinstance(pe, (int, float)) and pe < 1:
        pe = "n/a: implausible P/E from Yahoo (check)"
    if pe == "":
        pe = ("n/a: loss-making (trailing 12 months)" if isinstance(ttm, (int, float)) and ttm <= 0
              else (round(q["mktcap"] / ttm, 2) if isinstance(ttm, (int, float)) and ttm > 0 and q["mktcap"] else
                    "n/a: no price or earnings"))
    pb = ("n/a: negative shareholders' equity" if m.get("equity_negative") or (isinstance(q["pb"], (int, float)) and q["pb"] <= 0)
          else q["pb"] if q["pb"] != "" else "n/a: no book value")
    inst = q["inst_pct"]
    if isinstance(inst, (int, float)) and inst > 100:
        inst = 100.0          # 13F filings add up to more than 100% (lent shares are reported by two holders)

    row = {
        "Ticker": ticker,
        "Market Cap": _money(q["mktcap"]) if q["mktcap"] else "n/a: no quote (delisted or suspended)",
        "Price": q["price"] if q["price"] != "" else "n/a: no quote (delisted or suspended)",
        "P/E": pe, "P/B": pb,
        "ROE %": _h("ROE"), "ROCE %": _h("ROCE"),
        "D/E": m.get("DE") if m.get("DE") != "" and m.get("DE") is not None else (m.get("DE_why") or na_err),
        "Latest Rev": _money(m["LatestRev"]) if isinstance(m.get("LatestRev"), (int, float)) else (m.get("LatestRevWhy") or na_err),
        "Rev Growth QoQ %": _v(m.get("RevGrowthQoQ", ("", na_err))),
        "Rev Growth YoY %": _v(m.get("RevGrowthYoY", ("", na_err))),
        "Latest Profit": _money(m["LatestProfit"]) if isinstance(m.get("LatestProfit"), (int, float)) else (m.get("LatestProfitWhy") or na_err),
        "Profit Growth QoQ %": _v(m.get("ProfitGrowthQoQ", ("", na_err))),
        "Profit Growth YoY %": _v(m.get("ProfitGrowthYoY", ("", na_err))),
        "OPM %": _h("OPM"),
    }
    for nm in ("Sales", "Profit"):
        for k in ("10", "5", "3", "TTM"):
            row[f"{nm} CAGR {k}{'Y' if k != 'TTM' else ''} %"] = _v(m.get(f"{nm}CAGR{k}", ("", na_err)))
    # 6-year series + trend + improving flag per metric
    flags = {}
    for k in METRICS:
        is_money = k in ("Sales", "Profit")
        for i in range(NYEARS):
            v = _h(k, i)
            row[f"{k} FY{'' if i == 0 else '-' + str(i)}"] = _money(v) if is_money and isinstance(v, (int, float)) else v
        row[f"{k} Trend"] = m.get(f"{k}_trend", "") or na_err
        imp = bool(m.get(f"{k}_improving"))
        row[f"{k} Improving"] = "YES" if imp else ""
        flags[f"{k}_improving"] = imp
    # institutions: change needs ~90 / ~365 days of our own snapshots (yfinance has no history)
    qoq, yoy, inst_imp = inst_trend(ticker, inst, hist, today)
    first = min(hist.get(ticker, {}) or [today])
    row["Inst Own %"] = inst if inst != "" else "n/a: no institutional data"
    row["Inst Chg QoQ"] = qoq if qoq != "" else f"n/a: history starts {first} (first value after 90 days)"
    row["Inst Chg YoY"] = yoy if yoy != "" else f"n/a: history starts {first} (first value after 1 year)"
    row["Inst Improving"] = "YES" if inst_imp else ""
    flags["Inst_improving"] = inst_imp
    core = [flags[f"{k}_improving"] for k in METRICS] + [inst_imp]
    row["Improve Score"] = sum(1 for f in core if f)
    all_imp = all(flags[f"{k}_improving"] for k in METRICS)
    row["ALL IMPROVING"] = "YES" if all_imp else ""
    flags["ALL_improving"] = all_imp
    # where the numbers come from, so any row can be checked against the 10-K / 10-Q
    row["Latest FY"] = m.get("latest_fy", "") or na_err
    row["Latest Quarter"] = m.get("LatestQuarter", "") or na_err
    row["Financial Co"] = "YES" if m.get("financial") else ""
    row["Fetched"] = today
    # classification: Yahoo's sector and industry; the SEC's SIC description as the sub-industry
    sic = F.sic_for(m.get("cik")) if m.get("cik") else ""
    row["Name"] = q["name"] or (sic and m.get("entity")) or ticker
    row["Sector"] = q["sector"] or "n/a: not classified (fund, SPAC or delisted)"
    row["Industry"] = q["industry"] or "n/a: not classified (fund, SPAC or delisted)"
    row["Sub-industry"] = sic or "n/a: no SIC code at the SEC"
    # added Dec 2026: total debt from the latest 10-K (long + short term)
    _d = m.get("Debt")
    row["Debt"] = (_money(_d) if _d else 0) if isinstance(_d, (int, float)) else (
        "n/a: bank / insurer (borrowing is the business)" if m.get("financial") else
        ("n/a: debt not tagged in the latest 10-K" if m.get("latest_fy") else na_err))
    # added Dec 2026: total debt at each year end (who is reducing debt)
    for k, v in enumerate((m.get("DebtS") or [None] * 6)[:6]):
        row[f"Debt FY{'' if k == 0 else '-'}{k}"] = ("" if m.get("financial") else
                                                     (_money(v) if v else 0) if isinstance(v, (int, float)) else "")
    row["_flags"] = flags
    return row


# ========================= Google Sheet =========================
def gs_open():
    scope = ["https://spreadsheets.google.com/feeds", "https://www.googleapis.com/auth/drive"]
    creds = ServiceAccountCredentials.from_json_keyfile_name(CREDS_FILE, scope)
    return gspread.authorize(creds).open_by_key(SPREADSHEET_ID)


def write_tabs(sheet, df):
    # main tab
    try:
        ws = sheet.worksheet(TAB_NAME)
    except gspread.exceptions.WorksheetNotFound:
        ws = sheet.add_worksheet(title=TAB_NAME, rows=4000, cols=max(60, len(df.columns) + 2))
    ws.clear()
    ws.update([df.columns.tolist()] + df.values.tolist())
    # per-metric tabs
    for tab, col in METRIC_TABS.items():
        if col not in df.columns:
            continue
        sub = df[df[col] == True] if df[col].dtype == bool else df[df[col] == "YES"]
        try:
            w = sheet.worksheet(tab)
        except gspread.exceptions.WorksheetNotFound:
            w = sheet.add_worksheet(title=tab, rows=4000, cols=max(60, len(df.columns) + 2))
        w.clear()
        w.update([df.columns.tolist()] + (sub.values.tolist() if len(sub) else []))
        print(f"   [TAB] {tab}: {len(sub)}")


# ========================= main =========================
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="only first N tickers (test)")
    ap.add_argument("--resume", action="store_true", help="skip tickers already done")
    ap.add_argument("--sleep", type=float, default=0.15, help="pause between tickers")
    args = ap.parse_args()

    if SPREADSHEET_ID.startswith("PASTE_"):
        print("!! Set SPREADSHEET_ID (and share the sheet with your service account).")
        return

    if not F.cik_for("AAPL"):
        print("!! The SEC refused the request (HTTP 403?). SEC_USER_AGENT must be a name + real contact email, "
              "e.g. 'Sui Generis screener you@company.com'. Nothing was written.")
        sys.exit(1)
    universe = load_universe()
    if args.limit:
        universe = universe[:args.limit]

    hist = _load_json(INST_HISTORY, {})
    prog = _load_json(PROGRESS_FILE, {"rows": {}})
    rows = prog["rows"]
    today = dt.date.today().isoformat()

    for i, t in enumerate(universe, 1):
        if args.resume and t in rows:
            continue
        try:
            r = build_row(t, hist, today)
            flags = r.pop("_flags")
            r.update({k: v for k, v in flags.items()})   # keep bool cols for tab filter
            rows[t] = r
            tag = "ALL" if r.get("ALL IMPROVING") == "YES" else f"score {r.get('Improve Score')}"
            print(f"[{i}/{len(universe)}] {t:<6} {tag}")
        except Exception as e:
            print(f"[{i}/{len(universe)}] {t}: ERROR {str(e)[:70]}")
        if i % 50 == 0:
            json.dump(prog, open(PROGRESS_FILE, "w"), indent=2)
            json.dump(hist, open(INST_HISTORY, "w"), indent=2)
        time.sleep(args.sleep)

    json.dump(prog, open(PROGRESS_FILE, "w"), indent=2)
    json.dump(hist, open(INST_HISTORY, "w"), indent=2)

    # assemble DataFrame (drop internal bool flag columns from the visible order,
    # but keep them for tab filtering)
    df = pd.DataFrame(list(rows.values())).fillna("")
    bool_cols = ["ROCE_improving", "ROE_improving", "OPM_improving",
                 "Sales_improving", "Profit_improving", "Inst_improving", "ALL_improving"]
    visible = [c for c in df.columns if c not in bool_cols]
    df = df[visible + [c for c in bool_cols if c in df.columns]]

    # never overwrite good data with a failed run: most companies must have SEC figures (normally ~80%)
    ok = sum(isinstance(v, (int, float)) for v in df.get("ROE FY", []))
    if not args.limit and ok < 0.5 * len(df):
        print(f"!! Only {ok} of {len(df)} companies got SEC figures - the sheet was NOT written. "
              "Check SEC access (SEC_USER_AGENT must hold a real contact email).")
        sys.exit(1)
    sheet = gs_open()
    # Yahoo gives the name, sector and industry. When it returns nothing for a company (an outage or a block), keep
    # what the sheet already had, so one bad night never blanks the classification the sector pages are built on.
    na = lambda x: not str(x).strip() or str(x).startswith("n/a")
    kept = 0
    try:
        old = sheet.worksheet(TAB_NAME).get_all_records()
        prev = {str(r.get("Ticker")): r for r in old}
        for i, t in enumerate(df["Ticker"]):
            p = prev.get(str(t))
            if not p:
                continue
            for c in ("Name", "Sector", "Industry"):
                if c in df.columns and (na(df.at[i, c]) or (c == "Name" and df.at[i, c] == t)) and not na(p.get(c)) and p.get(c) != t:
                    df.at[i, c] = p[c]; kept += 1
    except Exception as e:
        print(f"   (could not read the previous sheet to keep classifications: {str(e)[:80]})")
    yahoo = sum(not na(v) for v in df.get("Price", []))
    print(f"   Yahoo quotes for {yahoo} of {len(df)} companies; {kept} names / sectors / industries kept from the last run")
    write_tabs(sheet, df)
    n_all = int((df["ALL IMPROVING"] == "YES").sum()) if "ALL IMPROVING" in df else 0
    print(f"\n[DONE] {len(df)} tickers written. ALL IMPROVING: {n_all}")
    if not args.limit and yahoo < 0.5 * len(df):
        print(f"!! Yahoo answered for only {yahoo} of {len(df)} companies: prices, P/E and institutional holdings are blank "
              "(SEC figures were written; classifications kept from the last run).")
        sys.exit(1)


if __name__ == "__main__":
    main()
