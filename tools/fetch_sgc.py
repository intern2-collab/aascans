"""Copy the ETF scan and the India / US rotation data from the SGC site into build/sgc/.

Only market-wide data is copied: the scan readings of each ETF (quadrant, score, stage, state), the rotation
tables, the world-markets block (country indices / ETFs, their rotation and fund flows) and the FII & macro series
with the six market stress lights. Nothing about the fund - holdings, weights, NAV, trades, proposals - is taken.

    python tools/fetch_sgc.py            (SGC_BASE overrides the source site)
"""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import requests

BASE = os.environ.get("SGC_BASE", "https://sgc-rms.pages.dev").rstrip("/")
OUT = Path(__file__).resolve().parents[1] / "build" / "sgc"
SCAN_KEEP = ("symbol", "index", "category", "quadrant", "score", "rsr", "rsm", "m1", "m6", "y1", "stage", "state", "buy_ok", "buy_fails")
ETF_KEEP = ("symbol", "index", "category", "measures_from", "weekly")
S = requests.Session()
S.headers["User-Agent"] = "aascans-site-build"


def get(name):
    for attempt in range(3):
        try:
            r = S.get(f"{BASE}/data/{name}", timeout=60)
            if r.status_code == 404:
                return None
            r.raise_for_status()
            return r.json()
        except (requests.RequestException, ValueError) as e:
            if attempt == 2:
                print(f"  {name}: {e}")
                return None
            time.sleep(5 * (attempt + 1))


def save(rel, obj):
    p = OUT / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")


def main():
    dash = get("api_dash.json")
    if not dash:
        print("SGC site unreachable - the ETF scan and rotation pages keep their last data")
        return 1
    rows = [{k: r.get(k) for k in SCAN_KEEP} for r in dash.get("scan", []) if not r.get("note")]
    save("scan.json", {"as_of": dash.get("as_of"), "built": dash.get("built"), "rows": rows})
    if dash.get("markets") and not dash["markets"].get("error"):
        save("world.json", {"as_of": dash.get("as_of"), "built": dash.get("built"), **dash["markets"]})
    stress = ((dash.get("policy") or {}).get("stress") or {})
    lights = [{k: w.get(k) for k in ("week", "light_usd", "light_yield", "light_brent", "light_fii", "light_vix", "light_breadth",
                                       "lights_on_frac")} for w in (dash.get("weekly") or [])]
    if dash.get("fii") or dash.get("macro"):
        save("macro.json", {"as_of": dash.get("as_of"), "built": dash.get("built"), "fii": dash.get("fii"), "macro": dash.get("macro"),
                            "lights": lights[-60:], "stress": {k: v for k, v in stress.items() if k != "effect"}})
    n_etf = 0
    for r in rows:
        e = get(f"api_etf_{r['symbol']}.json")
        if e and not e.get("error"):
            save(f"etf/{r['symbol']}.json", {k: e.get(k) for k in ETF_KEEP})
            n_etf += 1
    n_rrg = 0
    for key in ("in", "us", "etf"):
        t = get(f"api_rrg_{key}.json")
        if t:
            save(f"rrg_{key}.json", t)
            n_rrg += 1
    print(f"SGC data: scan of {len(rows)} ETFs (as of {dash.get('as_of')}), {n_etf} ETF histories, {n_rrg}/3 rotation tables")
    return 0


if __name__ == "__main__":
    sys.exit(main())
