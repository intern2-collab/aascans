"""Bank-by-bank ratios for every listed Indian bank, year by year, from the RBI's "Statistical Tables relating to Banks
in India" (the RBI's own figures from each bank's annual accounts, published once a year, about nine months after March).

Download from https://data.rbi.org.in -> Publications -> Time-Series Publications -> Statistical Tables Relating to
Banks in India -> Tables based on Annual Accounts:
    11. Select Ratios of Scheduled Commercial Banks             (CASA, NIM, ROA, ROE, cost of deposits / funds, CRAR ...)
    6.  Movement of Non Performing Assets (NPAs) ...             (gross / net NPA amounts, additions, write-offs)
    1.  Liabilities and Assets of Scheduled Commercial Banks     (advances: turns the NPA amounts into ratios)
then:
    python tools/rbi_banks.py --t11 "<11.xlsx>" --t6 "<6.xlsx>" --t1 "<1.xlsx>"
It writes screeners/bank_rbi.json, which the site build copies to data/bank_rbi.json. Run it again each December.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# RBI's name for each bank -> NSE symbol (listed banks only; RBI also lists foreign and unlisted banks)
NAMES = {
    "AU SMALL FINANCE BANK": "AUBANK", "AXIS BANK": "AXISBANK", "BANDHAN BANK": "BANDHANBNK", "BANK OF BARODA": "BANKBARODA",
    "BANK OF INDIA": "BANKINDIA", "CANARA BANK": "CANBK", "CAPITAL SMALL FINANCE BANK": "CAPITALSFB",
    "CENTRAL BANK OF INDIA": "CENTRALBK", "CSB BANK": "CSBBANK", "CATHOLIC SYRIAN BANK": "CSBBANK", "CITY UNION BANK": "CUB",
    "DCB BANK": "DCBBANK", "DHANLAXMI BANK": "DHANBANK", "EQUITAS SMALL FINANCE BANK": "EQUITASBNK",
    "ESAF SMALL FINANCE BANK": "ESAFSFB", "FEDERAL BANK": "FEDERALBNK", "FINO PAYMENTS BANK": "FINOPB", "HDFC BANK": "HDFCBANK",
    "ICICI BANK": "ICICIBANK", "IDBI BANK": "IDBI", "IDFC FIRST BANK": "IDFCFIRSTB", "IDFC BANK": "IDFCFIRSTB",
    "INDIAN BANK": "INDIANB", "INDUSIND BANK": "INDUSINDBK", "INDIAN OVERSEAS BANK": "IOB", "JAMMU & KASHMIR BANK": "J&KBANK",
    "JAMMU AND KASHMIR BANK": "J&KBANK", "JANA SMALL FINANCE BANK": "JSFB", "KARUR VYSYA BANK": "KARURVYSYA",
    "KOTAK MAHINDRA BANK": "KOTAKBANK", "KARNATAKA BANK": "KTKBANK", "BANK OF MAHARASHTRA": "MAHABANK",
    "PUNJAB NATIONAL BANK": "PNB", "PUNJAB AND SIND BANK": "PSB", "PUNJAB & SIND BANK": "PSB", "RBL BANK": "RBLBANK",
    "RATNAKAR BANK": "RBLBANK", "STATE BANK OF INDIA": "SBIN", "SOUTH INDIAN BANK": "SOUTHBANK",
    "SURYODAY SMALL FINANCE BANK": "SURYODAY", "TAMILNAD MERCANTILE BANK": "TMB", "UCO BANK": "UCOBANK",
    "UJJIVAN SMALL FINANCE BANK": "UJJIVANSFB", "UNION BANK OF INDIA": "UNIONBANK", "UTKARSH SMALL FINANCE BANK": "UTKARSHBNK",
    "YES BANK": "YESBANK",
}
# table 11 column (by its number) -> key
T11 = {1: "cash_dep", 2: "cd", 6: "casa", 7: "psl", 12: "nim", 13: "nii_assets", 14: "cost_assets", 21: "roa", 22: "roe",
       23: "cod", 24: "cob", 25: "cof", 26: "yoa", 28: "spread", 30: "bpe", 31: "ppe", 32: "crar", 33: "tier1"}


def norm(name: str) -> str:
    s = re.sub(r"[.,*#@$]|\(\w\)|\$", " ", str(name).upper())            # footnote marks: 'STATE BANK OF INDIA*' 
    s = re.sub(r"\b(LIMITED|LTD|THE)\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def sym_of(name):
    n = norm(name)
    return NAMES.get(n)


def rows(path):
    import openpyxl
    import warnings
    warnings.simplefilter("ignore")
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
    return list(ws.iter_rows(values_only=True))


def header_cols(rs, want):
    """{column number in the RBI table -> sheet column index}, from the header row ('21.  Return on assets')."""
    for i, r in enumerate(rs[:20]):
        cells = [str(c or "") for c in r]
        if any(c.strip() == "Bank" for c in cells):
            out = {}
            for j, c in enumerate(cells):
                m = re.match(r"\s*(\d{1,2})\.\s", c)
                if m and int(m.group(1)) in want:
                    out[int(m.group(1))] = j
            return i, cells.index("Bank"), out
    raise SystemExit("no header row with 'Bank' found: is this the right table?")


def read_t11(path, db):
    rs = rows(path)
    h, bank_col, cols = header_cols(rs, T11)
    year, n = None, 0
    for r in rs[h + 1:]:
        y = r[bank_col - 1] if bank_col else None
        if isinstance(y, (int, float)) and 1990 < y < 2100:
            year = int(y)
        name = r[bank_col]
        s = sym_of(name) if name else None
        if not (s and year):
            continue
        rec = db.setdefault(s, {}).setdefault(str(year), {})
        for num, j in cols.items():
            v = r[j]
            if isinstance(v, (int, float)):
                rec[T11[num]] = round(float(v), 2)
        n += 1
    return n


def by_bank_year(path, header_test):
    """[(symbol, year, row, header cells)] for a bank-wise RBI table: the year is written once per block."""
    rs = rows(path)
    hdr = next(i for i, r in enumerate(rs[:25]) if header_test([str(c or "").strip() for c in r]))
    cells = [str(c or "").strip() for c in rs[hdr]]
    bank_col = next(j for j, c in enumerate(cells) if c in ("Bank", "Banks"))
    year, out = None, []
    for r in rs[hdr + 1:]:
        y = r[bank_col - 1]
        if isinstance(y, (int, float)) and 1990 < y < 2100:
            year = int(y)
        s = sym_of(r[bank_col]) if r[bank_col] else None
        if s and year:
            out.append((s, year, r, cells, bank_col))
    return out


def num(v):
    return float(v) if isinstance(v, (int, float)) else None


def read_npa(t1, t6, db):
    """Gross / net NPA ratios from table 6 (NPA amounts) and table 1 (advances):
       NNPA % = net NPAs / net advances; GNPA % = gross NPAs / (net advances + gross NPAs - net NPAs);
       slippage % = NPAs added in the year / last year's gross advances."""
    adv = {}
    for s, y, r, cells, b in by_bank_year(t1, lambda c: "Banks" in c or "Bank" in c):
        j = next(k for k, c in enumerate(cells) if re.match(r"7\.\s+Advances", c))
        if num(r[j]):
            adv[(s, y)] = num(r[j])
    n = 0
    for s, y, r, cells, b in by_bank_year(t6, lambda c: "Bank" in c and "Gross NPAs" in c):
        v = [num(x) for x in r[b + 1:b + 8]]   # gross: opening, added, reduced, written off, closing; net: opening, closing
        if len(v) < 7 or v[4] is None or v[6] is None or (s, y) not in adv:
            continue
        a = adv[(s, y)]
        rec = db.setdefault(s, {}).setdefault(str(y), {})
        gross_adv = a + v[4] - v[6]
        rec["gnpa"] = round(v[4] / gross_adv * 100, 2) if gross_adv > 0 else None
        rec["nnpa"] = round(v[6] / a * 100, 2) if a > 0 else None
        rec["gnpa_cr"], rec["nnpa_cr"] = round(v[4]), round(v[6])
        if v[3] is not None:
            rec["writeoff_cr"] = round(v[3])
        prev = adv.get((s, y - 1))
        if v[1] is not None and prev:
            rec["slip"] = round(v[1] / prev * 100, 2)
        n += 1
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--t11", required=True)
    ap.add_argument("--t6", help="table 6 (NPA amounts); needs --t1")
    ap.add_argument("--t1", help="table 1 (liabilities and assets: advances)")
    ap.add_argument("--out", default=str(ROOT / "screeners" / "bank_rbi.json"))
    a = ap.parse_args()
    out = Path(a.out)
    old = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
    db = {}
    print("table 11:", read_t11(a.t11, db), "bank-years")
    if a.t6 and a.t1:
        print("tables 1 + 6:", read_npa(a.t1, a.t6, db), "bank-years with NPA ratios")
    elif old.get("banks"):                                  # keep NPA ratios read earlier
        for s, ys in old["banks"].items():
            for y, rec in ys.items():
                for k in ("gnpa", "nnpa", "gnpa_cr", "nnpa_cr", "writeoff_cr", "slip"):
                    if k in rec:
                        db.setdefault(s, {}).setdefault(y, {})[k] = rec[k]
    years = sorted({y for s in db.values() for y in s})
    missing = sorted(set(NAMES.values()) - set(db))
    res = {"source": "RBI, Statistical Tables relating to Banks in India (Tables based on Annual Accounts)",
           "years": years, "read": dt.date.today().isoformat(), "banks": {s: dict(sorted(v.items())) for s, v in sorted(db.items())}}
    out.write_text(json.dumps(res, separators=(",", ":")), encoding="utf-8")
    print(f"{len(db)} listed banks, years {years[0]}-{years[-1]} -> {out}")
    if missing:
        print("not in the RBI table (new or renamed):", ", ".join(missing))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
