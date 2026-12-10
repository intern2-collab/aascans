"""Read the India and US screener tabs of the Google Sheet into build/screener/ (read-only).

Only the two screener tabs are read ('screener' and 'US Screener'); the metric tabs (ROCE Improving, ...) are just
filters of them, so the site rebuilds those as filters. Holdings, client and other tabs are never read.

Environment (set as GitHub secrets in the workflow):
    GOOGLE_SA_JSON      the service account's JSON key (the account the sheet is shared with)
    SCREENER_SHEET_ID   the Google Sheet's id
Locally, GOOGLE_SA_FILE can point to the key file instead.
"""
from __future__ import annotations

import json
import os
import re
import sys
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

from google.auth.transport.requests import AuthorizedSession
from google.oauth2 import service_account

OUT = Path(__file__).resolve().parents[1] / "build" / "screener"
TABS = {"in": "screener", "us": "US Screener"}
SCOPES = ["https://www.googleapis.com/auth/spreadsheets.readonly"]


def creds():
    raw = os.environ.get("GOOGLE_SA_JSON", "").strip()
    if raw:
        return service_account.Credentials.from_service_account_info(json.loads(raw), scopes=SCOPES)
    path = os.environ.get("GOOGLE_SA_FILE", "")
    if path:
        return service_account.Credentials.from_service_account_file(path, scopes=SCOPES)
    return None


MONEY_RE = re.compile(r"^(-)?\$([\d,]*\.?\d+)([KMB])?$")
SCALE = {"K": 1e3, "M": 1e6, "B": 1e9, None: 1.0}
DROP = {"note", "ROCE_improving", "ROE_improving", "OPM_improving", "Sales_improving", "Profit_improving",
        "Inst_improving", "ALL_improving"}


def _money(v):
    """'$716.92B' -> 716920000000.0 (the US tab stores money as text, which cannot be sorted)."""
    if not isinstance(v, str):
        return v
    m = MONEY_RE.match(v.replace(" ", ""))
    if not m:
        return v
    x = float(m.group(2).replace(",", "")) * SCALE[m.group(3)]
    return -x if m.group(1) else x


def normalize(cols, rows):
    """Same column names for India and US ('Ticker' -> 'Symbol', 'ROCE FY' -> 'ROCE FY0'); money text -> numbers;
    the sheet's helper columns (ROCE_improving, ...) dropped - the site filters on the YES columns."""
    ren = {"Ticker": "Symbol"}
    for m in ("ROCE", "ROE", "OPM", "Sales", "Profit"):
        ren[f"{m} FY"] = f"{m} FY0"
    keep = [i for i, c in enumerate(cols) if c not in DROP]
    cols = [ren.get(cols[i], cols[i]) for i in keep]
    out = []
    for r in rows:
        out.append([_money(r[i]) if i < len(r) else None for i in keep])
    return cols, out


def main():
    sheet = os.environ.get("SCREENER_SHEET_ID", "").strip()
    c = creds()
    if not (sheet and c):
        print("screener: GOOGLE_SA_JSON / SCREENER_SHEET_ID not set - the screener pages keep their last data")
        return 0
    s = AuthorizedSession(c)
    ranges = "&".join("ranges=" + urllib.parse.quote(f"'{t}'") for t in TABS.values())
    r = s.get(f"https://sheets.googleapis.com/v4/spreadsheets/{sheet}/values:batchGet?{ranges}"
              "&valueRenderOption=UNFORMATTED_VALUE&majorDimension=ROWS", timeout=120)
    r.raise_for_status()
    OUT.mkdir(parents=True, exist_ok=True)
    for (key, tab), vr in zip(TABS.items(), r.json().get("valueRanges", [])):
        vals = vr.get("values", [])
        if not vals:
            print(f"screener: tab '{tab}' is empty")
            continue
        cols = [str(h).strip() for h in vals[0]]
        rows = []
        for v in vals[1:]:
            if not v or not str(v[0]).strip():
                continue
            v = list(v) + [""] * (len(cols) - len(v))
            rows.append([None if x == "" else x for x in v[:len(cols)]])
        cols_n, rows = normalize(cols, rows)
        (OUT / f"{key}.json").write_text(json.dumps({
            "tab": tab, "read": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
            "cols": cols_n, "rows": rows}, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
        print(f"screener: '{tab}' -> {len(rows)} companies, {len(cols_n)} columns")
    return 0


if __name__ == "__main__":
    sys.exit(main())
