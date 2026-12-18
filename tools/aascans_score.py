"""The AASCANS score and the top 3 per group, worked out the same way as webapp/screener.js (scAugment, scTests,
groupRows), so the model portfolios the build saves are exactly the top 3 the screener page shows.
Keep the two in step: a change to the tests in screener.js must be made here too (tools/check_score_parity.md)."""
from __future__ import annotations

import math
import re

IMP_MAX = {"in": 7, "us": 6}
MIN_TESTS = 7
_YOUNG = re.compile(r"results only from|SEC figures start")


def _num(x):
    return x if isinstance(x, (int, float)) and not isinstance(x, bool) else None


def _js_str(x) -> str:
    return "undefined" if x is _MISSING else "null" if x is None else ("true" if x is True else "false" if x is False else str(x))


_MISSING = object()


def _round1(x: float) -> float:          # JS Math.round(x * 10) / 10
    return math.floor(x * 10 + 0.5) / 10


def tests(k: str):
    def fin(v):
        return v("Financial Co") in ("YES", True)

    def is_bank(v):
        return re.search(r"bank", _js_str(v("Industry")) if v("Industry") not in (None, _MISSING, "") else "", re.I) is not None

    def years(v):
        y = 0
        for i in range(6):
            x = v(f"Sales FY{-i if i else 0}")
            if _num(x) is not None:
                y += 1
            elif _YOUNG.search(_js_str(x)):
                break
        return y

    def recent(v):
        return years(v) < 4 and bool(_YOUNG.search(_js_str(v("Sales FY-3"))))

    def rising3(m):
        def f(v):
            s = [_num(v(f"{m} FY{-i if i else 0}")) for i in range(4)]
            if recent(v):
                a = []
                for x in s:
                    if x is None:
                        break
                    a.append(x)
                if len(a) < 2:
                    return None
                ups = sum(1 for i in range(len(a) - 1) if a[i] > a[i + 1])
                return ups >= math.ceil((len(a) - 1) / 2) and a[0] > a[-1]
            if any(x is None for x in s):
                return False
            ups = sum(1 for i in range(3) if s[i] > s[i + 1])
            return ups >= 2 and s[0] > s[3]
        return f

    def gt(c, lim):
        return lambda v: _num(v(c)) is not None and v(c) > lim

    def need_years(col, f):
        return lambda v: None if (recent(v) and _num(v(col)) is None) else f(v)

    own = "FII Chg YoY" if k == "in" else "Inst Chg YoY"
    roa_min = lambda v: 1.2 if is_bank(v) else 2.5

    def roa_rising(v):
        if fin(v):
            x = v("ROA FY0")
            if _num(x) is None and (x in (None, _MISSING, "", 0) or x is False):
                return None
            return rising3("ROA")(v)
        return rising3("ROCE")(v)

    def roa_above(v):
        if fin(v):
            x = v("ROA %")
            if x is None or x is _MISSING:
                return None
            return _num(x) is not None and x > roa_min(v)
        return gt("ROCE %", 15)(v)

    def pb_de(v):
        if fin(v):
            return _num(v("P/B")) is not None and v("P/B") > 0 and v("P/B") <= 2.5
        return _num(v("D/E")) is not None and v("D/E") < 0.5

    def opm(v):
        return None if (fin(v) or _js_str(v("OPM %")).startswith("n/a: bank")) else gt("OPM %", 15)(v)

    # (label, test, column that must exist somewhere for the test to count)
    return [
        ("ROE rising over 3 years", rising3("ROE"), None),
        ("ROCE rising over 3 years", roa_rising, None),
        ("ROE above 15%", gt("ROE %", 15), None),
        ("ROCE above 15%", roa_above, None),
        ("P/E up to 40", lambda v: _num(v("P/E")) is not None and v("P/E") > 0 and v("P/E") <= 40, None),
        ("Ownership up over 1 year", lambda v: None if re.search("a year earlier", _js_str(v(own))) else gt(own, 0)(v), own),
        ("Sales CAGR TTM above 15%", gt("Sales CAGR TTM %", 15), None),
        ("Sales CAGR 3Y above 15%", need_years("Sales CAGR 3Y %", gt("Sales CAGR 3Y %", 15)), None),
        ("Profit CAGR TTM above 15%", gt("Profit CAGR TTM %", 15), None),
        ("Profit CAGR 3Y above 15%", need_years("Profit CAGR 3Y %", gt("Profit CAGR 3Y %", 15)), None),
        ("D/E under 0.5", pb_de, None),
        ("PEG under 1", need_years("PEG", lambda v: _num(v("PEG")) is not None and v("PEG") > 0 and v("PEG") < 1), None),
        ("OPM above 15%", opm, None),
    ]


def augment(k: str, cols: list, rows: list, themes: dict) -> list[dict]:
    """Rows as dicts with the site's computed columns: Market Cap Category, Theme, PEG, AASCANS Score, Tests Met."""
    R = [dict(zip(cols, r)) for r in rows]
    mc = "Market Cap (Cr)" if k == "in" else "Market Cap"
    ranked = sorted((r for r in R if _num(r.get(mc)) is not None), key=lambda r: -r[mc])
    rank = {id(r): i + 1 for i, r in enumerate(ranked)}
    th = {}
    for name, syms in ((themes or {}).get(k) or {}).items():
        for s in syms:
            th[s] = th[s] + ", " + name if s in th else name
    for r in R:
        v = r.get(mc)
        if "Market Cap Category" not in cols:
            if _num(v) is None:
                r["Market Cap Category"] = "n/a: no market cap"
            elif k == "in":
                n = rank[id(r)]
                r["Market Cap Category"] = "Large" if n <= 100 else "Mid" if n <= 250 else "Small" if n <= 500 else "Micro"
            else:
                r["Market Cap Category"] = "Large" if v >= 1e10 else "Mid" if v >= 2e9 else "Small" if v >= 3e8 else "Micro"
        if "Theme" not in cols:
            r["Theme"] = th.get(r["Symbol"], "")
        if "PEG" not in cols:
            # 3-year profit CAGR; the 5-year one when there is no 3-year figure (a loss 3 years ago) - as webapp/screener.js
            pe, g3, g5 = r.get("P/E"), r.get("Profit CAGR 3Y %"), r.get("Profit CAGR 5Y %")
            g = g3 if _num(g3) is not None else g5
            if _num(pe) is None or pe <= 0:
                r["PEG"] = "n/a: no P/E"
            elif _num(g) is None:
                r["PEG"] = "n/a: no 3- or 5-year profit growth figure"
            elif g <= 0:
                r["PEG"] = "n/a: profit fell over 3 years" if _num(g3) is not None else "n/a: profit fell over 5 years"
            else:
                r["PEG"] = math.floor(pe / g * 100 + 0.5) / 100
    T = [t for t in tests(k) if not t[2] or any(_num(r.get(t[2])) is not None for r in R)]
    for r in R:
        v = lambda c, r=r: r.get(c, _MISSING)
        res = [t[1](v) for t in T]
        app = [x for x in res if x is not None]
        met = sum(1 for x in app if x)
        imp = r.get("Improve Score") if _num(r.get("Improve Score")) is not None else 0
        r["AASCANS Score"] = _round1(80 * met / len(app) + 20 * min(imp, IMP_MAX[k]) / IMP_MAX[k]) if app else 0
        r["_met"], r["_app"] = met, len(app)
        r["Tests Met"] = f"{met} / {len(app)}"
    return R


def top3(rows: list[dict], level: str) -> dict[str, list[dict]]:
    """Top 3 per group by AASCANS score (ties: more tests met, higher Improve Score, higher ROCE); 7+ tests needed."""
    groups: dict[str, list] = {}
    for r in rows:
        gs = [g for g in str(r.get(level) or "").split(", ") if g] if level == "Theme" else [r.get(level)]
        for g in gs:
            if g and not str(g).startswith("n/a"):
                groups.setdefault(g, []).append(r)
    num = lambda r, c: r[c] if _num(r.get(c)) is not None else -1e9
    out = {}
    for g, rs in groups.items():
        ok = [r for r in rs if r["_app"] >= MIN_TESTS]
        ok.sort(key=lambda r: (-num(r, "AASCANS Score"), -r["_met"], -num(r, "Improve Score"), -num(r, "ROCE %")))
        picked = []
        for r in ok:                                  # one share class per company (GOOGL / GOOG)
            if not any(r.get("Name") and x.get("Name") == r.get("Name") for x in picked):
                picked.append(r)
            if len(picked) == 3:
                break
        out[g] = picked
    return out
