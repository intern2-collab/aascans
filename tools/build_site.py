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
STATIC = ["index.html", "style.css", "app.js", "lib.js", "sgc.js", "screener.js"]
TIMEFRAMES = ("weekly", "daily")


def _id(mkt: str, sym: str) -> str:
    """File-safe chart id: market + symbol (an NSE and a US ticker can share a symbol)."""
    return f"{mkt}_{re.sub(r'[^A-Za-z0-9]+', '-', sym)}"


def _write(path: Path, obj) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    s = json.dumps(obj, separators=(",", ":"), ensure_ascii=False)
    path.write_text(s, encoding="utf-8")
    return len(s.encode("utf-8"))


def split_feeds(feeds: list[dict], out: Path) -> dict:
    """{tf: rows} lists without chart arrays + one chart file per stock and timeframe."""
    meta = {"generated": [], "universe": 0, "counts": {}, "bytes": {}}
    for f in feeds:
        if f.get("generated"):
            meta["generated"].append(f["generated"])
        meta["universe"] += int(f.get("universe") or 0)
    for tf in TIMEFRAMES:
        rows, seen = [], set()
        for f in feeds:
            for r in (f.get("frames") or {}).get(tf, []):
                mkt = r.get("mkt", "IN")
                fid = _id(mkt, r["symbol"])
                if fid in seen:                                     # the same stock in two feeds: keep the first
                    continue
                seen.add(fid)
                pats = r.get("patterns") or []
                rows.append({"s": r["symbol"], "n": r.get("company", ""), "m": mkt, "cur": r.get("cur", ""),
                             "last": r.get("last"), "brk": r.get("brk", 0), "conf": r.get("conf", 0),
                             "level": r.get("level"), "hi52": r.get("hi52"), "f": fid,
                             "p": [[p["name"], 1 if p.get("status") == "breakout" else 0, p.get("conf", 0)] for p in pats]})
                _write(out / "data" / "charts" / tf / f"{fid}.json",
                       {"c": r.get("candles", []), "e50": r.get("ema50", []), "e200": r.get("ema200", []),
                        "v": r.get("vol", []), "d": [[p["name"], p.get("detail", "")] for p in pats]})
        rows.sort(key=lambda x: (x["brk"], x["conf"]), reverse=True)
        meta["counts"][tf] = len(rows)
        meta["bytes"][tf] = _write(out / "data" / "scans" / f"{tf}.json", rows)
    return meta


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
    _write(out / "data" / "meta.json", meta)
    (out / "_headers").write_text(                                  # Cloudflare Pages: cache rules
        "/data/*\n  Cache-Control: public, max-age=300\n"
        "/*.js\n  Cache-Control: public, max-age=300\n"
        "/*.css\n  Cache-Control: public, max-age=300\n", encoding="utf-8")
    n_files = sum(1 for _ in out.rglob("*") if _.is_file())
    print(f"site built in {out}: {n_files} files; weekly {meta['counts'].get('weekly', 0)} "
          f"({meta['bytes'].get('weekly', 0) / 1024:.0f} KB list), daily {meta['counts'].get('daily', 0)} "
          f"({meta['bytes'].get('daily', 0) / 1024:.0f} KB list)")


if __name__ == "__main__":
    main()
