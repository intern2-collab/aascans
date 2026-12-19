"""Build the static site in dist/ from the scan feeds, the SGC pages' data and the screener data.

Why: the old site shipped two feeds of 8.8 MB and 10.5 MB (every chart of every stock) that had to download in full
before anything appeared. Here each timeframe gets a small list (symbol, price, patterns - a few hundred KB, about
40 KB compressed) that the page shows at once, and every stock's chart is its own small file, fetched only when its
card scrolls into view.

    python tools/build_site.py --feed webapp/data.json --feed webapp/data_r3000.json \
        --sgc build/sgc --screener build/screener --out dist
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATIC = ["index.html", "style.css", "app.js", "lib.js", "sgc.js", "screener.js", "company.js", "portfolio.js", "news.js", "sectors.js", "world.js", "themes.json"]
TIMEFRAMES = ("weekly", "daily")


def _id(mkt: str, sym: str) -> str:
    """File-safe chart id: market + symbol (an NSE and a US ticker can share a symbol)."""
    return f"{mkt}_{re.sub(r'[^A-Za-z0-9]+', '-', sym)}"


def _write(path: Path, obj) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    s = json.dumps(obj, separators=(",", ":"), ensure_ascii=False)
    path.write_text(s, encoding="utf-8")
    return len(s.encode("utf-8"))


ETF_MKTS = ("EIN", "ECO", "EUS")       # Indian, country and US ETFs (scan_patterns.etf_pass): their own list, every one


def split_feeds(feeds: list[dict], out: Path) -> dict:
    """{tf: rows} lists without chart arrays + one chart file per stock and timeframe. ETFs go to their own list
    (data/scans/etf_{tf}.json) with every ETF in it, pattern or not, and stay out of the company pages."""
    meta = {"generated": [], "universe": 0, "counts": {}, "bytes": {}}
    for f in feeds:
        if f.get("generated"):
            meta["generated"].append(f["generated"])
        meta["universe"] += int(f.get("universe") or 0)
    for tf in TIMEFRAMES:
        rows, seen, etfs = [], set(), []
        for f in feeds:
            for r in (f.get("frames") or {}).get(tf, []):
                mkt = r.get("mkt", "IN")
                fid = _id(mkt, r["symbol"])
                if fid in seen:                                     # the same stock in two feeds: keep the first
                    continue
                seen.add(fid)
                pats = r.get("patterns") or []
                (etfs if mkt in ETF_MKTS else rows).append({"s": r["symbol"], "n": r.get("company", ""), "m": mkt, "cur": r.get("cur", ""),
                             "last": r.get("last"), "brk": r.get("brk", 0), "conf": r.get("conf", 0),
                             "level": r.get("level"), "hi52": r.get("hi52"), "f": fid,
                             "rd": r.get("rsi_d"), "ad": r.get("adx_d"), "rw": r.get("rsi_w"), "aw": r.get("adx_w"),
                             "p": [[p["name"], 1 if p.get("status") == "breakout" else 0, p.get("conf", 0)] for p in pats]})
                _write(out / "data" / "charts" / tf / f"{fid}.json",
                       {"c": r.get("candles", []), "e50": r.get("ema50", []), "e200": r.get("ema200", []),
                        "v": r.get("vol", []), "d": [[p["name"], p.get("detail", "")] for p in pats]})
        # stocks without a pattern: their chart only (company pages)
        plain = meta.setdefault("_plain", {}).setdefault(tf, [])
        for f in feeds:
            for r in (f.get("charts") or {}).get(tf, []):
                fid = _id(r.get("mkt", "IN"), r["symbol"])
                if fid in seen:
                    continue
                seen.add(fid)
                _write(out / "data" / "charts" / tf / f"{fid}.json",
                       {"c": r.get("candles", []), "e50": r.get("ema50", []), "e200": r.get("ema200", []), "v": r.get("vol", []), "d": []})
                if r.get("mkt") in ETF_MKTS:
                    etfs.append({"s": r["symbol"], "n": r.get("company", ""), "m": r["mkt"], "cur": r.get("cur", ""), "last": r.get("last"),
                                 "brk": 0, "conf": 0, "level": None, "hi52": r.get("hi52"), "f": fid, "p": []})
                    continue
                plain.append({"s": r["symbol"], "m": r.get("mkt", "IN"), "f": fid, "cur": r.get("cur", ""), "last": r.get("last"), "hi52": r.get("hi52")})
        rows.sort(key=lambda x: (x["brk"], x["conf"]), reverse=True)
        meta.setdefault("_rows", {})[tf] = rows
        meta["counts"][tf] = len(rows)
        meta["bytes"][tf] = _write(out / "data" / "scans" / f"{tf}.json", rows)
        etfs.sort(key=lambda x: (x["brk"], x["conf"]), reverse=True)
        meta.setdefault("etfs", {})[tf] = len(etfs)
        _write(out / "data" / "scans" / f"etf_{tf}.json", etfs)
    return meta


def company_files(out: Path, scans: dict, plain: dict | None = None) -> dict:
    """One small file per company (data/co/IN_SYM.json, US_SYM.json): its rotation reading (quadrant, scores, 6-week
    tail) and its chart patterns, so the company page needs one request besides the screener table. Plus
    data/index.json - every company's symbol, name, market and industry - for the site-wide search."""
    sgc, scr = out / "data" / "sgc", out / "data" / "screener"
    co: dict[str, dict] = {}
    index: dict[str, list] = {}

    # Keyed by the file id, so class shares spelled BRK.B (rotation, screener) and BRK-B (Yahoo, scanner) are one
    # company with one file and one search entry; the first spelling seen (the rotation/screener one) is kept.
    def entry(mkt, sym):
        return co.setdefault(_id(mkt, sym), {"s": sym, "m": mkt})

    meta = {}
    for key, mkt in (("in", "IN"), ("us", "US")):
        p = sgc / f"rrg_{key}.json"
        if not p.exists():
            continue
        T = json.loads(p.read_text(encoding="utf-8"))
        meta[mkt] = {"as_of": T.get("as_of"), "bench": T.get("bench"), "tail_dates": T.get("tail_dates")}
        for r in T.get("rows", []):
            entry(mkt, r["s"])["rrg"] = {k: r.get(k) for k in ("q", "pq", "x", "y", "sc", "r1m", "r1y", "t", "g", "u")}
            index[_id(mkt, r["s"])] = [r["s"], r.get("n") or "", mkt, r.get("g") or "", "", ""]
    for key, mkt in (("in", "IN"), ("us", "US")):
        p = scr / f"{key}.json"
        if not p.exists():
            continue
        T = json.loads(p.read_text(encoding="utf-8"))
        ix = {c: i for i, c in enumerate(T["cols"])}
        val = lambda r, c: (r[ix[c]] if c in ix and ix[c] < len(r) else None)
        clean = lambda v: "" if v is None or (isinstance(v, str) and v.startswith("n/a")) else str(v)
        for r in T["rows"]:
            sym = str(r[0])
            old = index.get(_id(mkt, sym), [sym, "", mkt, "", "", ""])
            index[_id(mkt, sym)] = [sym, clean(val(r, "Name")) or old[1], mkt, clean(val(r, "Sector")) or old[3],
                                    clean(val(r, "Industry")), clean(val(r, "Sub-industry"))]
            entry(mkt, sym)
    for tf, rows in scans.items():
        for r in rows:
            mkt = "IN" if r["m"] == "IN" else "US"
            e = entry(mkt, r["s"])
            r["s"] = e["s"]                                     # one spelling site-wide (BRK-B -> BRK.B), so links match
            e.setdefault("scans", {})[tf] = {k: r[k] for k in ("p", "conf", "brk", "level", "hi52", "f", "cur", "last")}
            index.setdefault(_id(mkt, r["s"]), [r["s"], r.get("n") or "", mkt, "", "", ""])
            if not r.get("n"):                                  # the scan feed carries no names: take the index's
                r["n"] = index[_id(mkt, r["s"])][1]
    for tf, rows in (plain or {}).items():
        for r in rows:
            mkt = "IN" if r["m"] == "IN" else "US"
            entry(mkt, r["s"]).setdefault("chart", {})[tf] = {k: r[k] for k in ("f", "cur", "last", "hi52")}
    for k, v in co.items():
        _write(out / "data" / "co" / f"{_id(v['m'], v['s'])}.json", v)
    _write(out / "data" / "index.json", {"rrg": meta, "rows": sorted(index.values(), key=lambda x: (x[2], x[0]))})
    return {"companies": len(co), "indexed": len(index)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--feed", action="append", default=[], help="scan feed (data.json / data_r3000.json); repeatable")
    ap.add_argument("--sgc", default="build/sgc", help="ETF scan and rotation data (tools/fetch_sgc.py)")
    ap.add_argument("--screener", default="build/screener", help="screener data (tools/fetch_screener.py)")
    ap.add_argument("--out", default="dist")
    a = ap.parse_args()
    out = (ROOT / a.out) if not Path(a.out).is_absolute() else Path(a.out)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for name in STATIC:
        shutil.copy2(ROOT / "webapp" / name, out / name)
    feeds = []
    for p in a.feed:
        try:
            feeds.append(json.loads(Path(p).read_text(encoding="utf-8")))
        except (FileNotFoundError, json.JSONDecodeError) as e:
            print(f"(feed {p} skipped: {e})")
    meta = split_feeds(feeds, out)
    for src, dst in ((a.sgc, "sgc"), (a.screener, "screener")):
        s = Path(src)
        if s.is_dir():
            shutil.copytree(s, out / "data" / dst)
            meta[dst] = True
    bk = ROOT / "screeners" / "bank_rbi.json"                        # banks' RBI ratios (tools/rbi_banks.py)
    if bk.exists():
        (out / "data").mkdir(exist_ok=True)
        shutil.copy2(bk, out / "data" / "bank_rbi.json")
    scans = meta.pop("_rows", {})
    plain = meta.pop("_plain", {})
    meta.update(company_files(out, scans, plain))
    for tf, rows in scans.items():                                  # rewrite the lists: company_files filled in names
        meta["bytes"][tf] = _write(out / "data" / "scans" / f"{tf}.json", rows)
    _write(out / "data" / "meta.json", meta)
    (out / "_headers").write_text(                                  # Cloudflare Pages: cache rules
        "/data/*\n  Cache-Control: public, max-age=300\n"
        "/*.js\n  Cache-Control: public, max-age=300\n"
        "/*.css\n  Cache-Control: public, max-age=300\n", encoding="utf-8")
    n_files = sum(1 for _ in out.rglob("*") if _.is_file())
    if n_files > 18500:            # Cloudflare Pages takes at most 20,000 files per deployment
        print(f"::warning::the site has {n_files} files; Cloudflare Pages refuses more than 20,000")
    print(f"site built in {out}: {n_files} files; weekly {meta['counts'].get('weekly', 0)} "
          f"({meta['bytes'].get('weekly', 0) / 1024:.0f} KB list), daily {meta['counts'].get('daily', 0)} "
          f"({meta['bytes'].get('daily', 0) / 1024:.0f} KB list); {meta.get('companies', 0)} company files")


if __name__ == "__main__":
    main()
