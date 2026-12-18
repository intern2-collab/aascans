"""
us_fundamentals.py  -  STEP 1 of the US (Russell 3000) screener: the data layer.

Pulls multi-year fundamentals for US stocks straight from SEC EDGAR (free, no
API key) and computes the SAME metrics your India screener does -- ROCE, ROE,
OPM, Sales & Profit, each over ~6 years -- plus the sustained-uptrend flags.

Source:
  * ticker -> CIK:  https://www.sec.gov/files/company_tickers.json
  * fundamentals :  https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json

Formulas (match the India script):
  ROCE = Operating Income / (Shareholder Equity + Total Debt)
  ROE  = Net Income       /  Shareholder Equity
  OPM  = Operating Income /  Revenue
  Sales / Profit = annual Revenue / Net Income (trend = consistent growth)

RUN A QUICK TEST (verify the numbers before we build the rest):
  python us_fundamentals.py AAPL MSFT NVDA COST

IMPORTANT: SEC requires a descriptive User-Agent with your contact email.
Put YOUR email in SEC_UA below before running (SEC may block a generic UA).
"""
from __future__ import annotations

import sys
import os
import time
import datetime as dt
import requests

# ---- EDIT THIS: SEC requires a real contact email in the User-Agent ----
def _load_env_file(path):
    try:
        for line in open(path, encoding="utf-8"):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    except FileNotFoundError:
        pass


_load_env_file(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env.screener"))
# SEC asks for a contact in the User-Agent: SEC_USER_AGENT in .env.screener / a GitHub secret
SEC_UA = {"User-Agent": (os.environ.get("SEC_USER_AGENT") or "").strip() or "AASCANS research site https://aascans.pages.dev"}

NYEARS = 6
_SESSION = requests.Session()
_SESSION.headers.update(SEC_UA)

# tag fallback chains (companies tag the same line differently, and change tags over the years: most moved from
# SalesRevenueNet to RevenueFromContractWithCustomer... in 2018). TOTAL-revenue tags only in REVENUE_TAGS; the partial
# ones (lease income, interest income) are used only when a company reports nothing else.
REVENUE_TAGS = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet",
                "RevenueFromContractWithCustomerIncludingAssessedTax", "RevenuesNetOfInterestExpense",
                "RegulatedAndUnregulatedOperatingRevenue", "SalesRevenueGoodsNet", "SalesRevenueServicesNet",
                "ElectricUtilityRevenue", "RealEstateRevenueNet", "RegulatedOperatingRevenue"]
REVENUE_PARTIAL = ["OperatingLeasesIncomeStatementLeaseRevenue", "InterestAndDividendIncomeOperating"]
OPINC_TAGS   = ["OperatingIncomeLoss"]
TAX_TAGS     = ["IncomeTaxExpenseBenefit"]
CONTOPS_TAGS = ["IncomeLossFromContinuingOperations"]          # profit after tax, before discontinued operations
COSTS_TAGS   = ["CostsAndExpenses", "OperatingCostsAndExpenses", "BenefitsLossesAndExpenses"]
PBT_TAGS     = ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
                "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
                "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic"]
INTEXP_TAGS  = ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt", "InterestAndDebtExpense",
                "InterestExpenseOperating", "InterestExpenseLongTermDebt"]
NETINC_TAGS  = ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"]
EQUITY_TAGS  = ["StockholdersEquity",
                "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"]
# debt (Dec 2026 audit: Apple's current portion was counted twice, Progressive's debt read as 0):
DEBT_TOTAL   = ["DebtLongtermAndShorttermCombinedAmount"]                       # everything
DEBT_LT_ALL  = ["LongTermDebt", "DebtInstrumentCarryingAmount",                  # long-term INCLUDING current portion
                "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities"]
DEBT_LT_NC   = ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "SeniorNotes",
                "ConvertibleNotesPayable", "NotesPayable", "LongTermNotesPayable", "SeniorLongTermNotes",
                "UnsecuredDebt", "UnsecuredLongTermDebt", "OtherLongTermDebtNoncurrent", "LongTermLineOfCredit",
                "ConvertibleDebtNoncurrent", "ConvertibleLongTermNotesPayable"]   # convertible notes (Palo Alto, ServiceNow)
DEBT_CUR_LT  = ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent",  # current portion of long-term
                "ConvertibleDebtCurrent", "ConvertibleNotesPayableCurrent"]
DEBT_CURRENT = ["DebtCurrent"]                                                   # current portion + short-term
DEBT_SHORT   = ["ShortTermBorrowings", "CommercialPaper"]
LTDEBT_TAGS  = DEBT_LT_ALL + DEBT_LT_NC
STDEBT_TAGS  = DEBT_CUR_LT + DEBT_CURRENT + DEBT_SHORT
# a bank, broker or insurer: no operating income, ROCE means nothing (as for India's banks / NBFCs)
# fallback only (the SIC code decides when known); the generic "Deposits" tag flagged GE, Keysight and ~90 others
ANNUAL_FORMS = ("10-K", "20-F", "40-F")            # 10-K/A, 10-KT included; never proxy statements (DEF 14A)
QUARTER_FORMS = ANNUAL_FORMS + ("10-Q",)
CIK_OVERRIDE = {"XOM": "0000034088"}               # SEC's ticker list maps XOM to a new holding company with no 10-K
FINANCIAL_TAGS = ["InterestExpenseDeposits", "PremiumsEarnedNet", "LiabilityForFuturePolicyBenefits",
                  "PolicyholderBenefitsAndClaimsIncurredNet"]


def _get(url, tries=3):
    for a in range(tries):
        try:
            r = _SESSION.get(url, timeout=30)
            if r.status_code == 200:
                return r.json()
            if r.status_code in (403, 429):
                time.sleep(1.5 * (a + 1))
                continue
            return None
        except Exception:
            time.sleep(1.0 * (a + 1))
    return None


_CIK_CACHE = None
def cik_for(ticker):
    global _CIK_CACHE
    if _CIK_CACHE is None:
        data = _get("https://www.sec.gov/files/company_tickers.json")
        _CIK_CACHE = {}
        for v in (data or {}).values():
            _CIK_CACHE[v["ticker"].upper()] = str(v["cik_str"]).zfill(10)
    t = ticker.upper().strip()
    if t in CIK_OVERRIDE:
        return CIK_OVERRIDE[t]
    # SEC writes dual-class tickers with a dash (BRK-B); files use a dot (BRK.B).
    for cand in (t, t.replace(".", "-"), t.replace(".", ""), t.replace("-", ".")):
        if cand in _CIK_CACHE:
            return _CIK_CACHE[cand]
    return None


_SUB_CACHE = {}
def _submissions(cik):
    if cik not in _SUB_CACHE:
        _SUB_CACHE[cik] = _get(f"https://data.sec.gov/submissions/CIK{cik}.json") or {}
    return _SUB_CACHE[cik]


def sic_for(cik):
    """The SEC's industry (SIC) description for a filer, e.g. 'Pharmaceutical Preparations'."""
    return _submissions(cik).get("sicDescription") or ""


def sic_code_for(cik):
    try:
        return int(_submissions(cik).get("sic") or 0)
    except (TypeError, ValueError):
        return 0


def is_financial_sic(code):
    """Banks, brokers, insurers: SIC 6000-6399. Not health insurers (6324: they have real operating margins);
    REITs (6798) and insurance agents (6411) fall outside the range anyway."""
    return 6000 <= code <= 6399 and code != 6324


def company_facts(cik):
    return _get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json")


def _annual_one_tag(facts, tag):
    """{fiscal_year:int -> value} for ONE us-gaap tag, from 10-K filings.
    Handles duration (income statement, full-year fp=FY) and instant (balance
    sheet) concepts. Latest filing wins on restatements."""
    node = (facts.get("us-gaap") or {}).get(tag)
    if not node:
        return {}
    units = node.get("units", {})
    arr = units.get("USD") or (next(iter(units.values()), []) if units else [])
    best = {}   # year -> (filed, val)
    for u in arr:
        form = u.get("form", "")
        if not form.startswith(ANNUAL_FORMS):
            continue
        end = u.get("end", "")
        if len(end) < 4:
            continue
        is_duration = bool(u.get("start"))
        if is_duration:
            if u.get("fp") != "FY":
                continue            # skip quarterly slices of a duration concept
            # a 10-K also carries a Q4 (~3-month) fact tagged fp=FY; keep only
            # the real full-year period, else revenue/opinc get understated.
            try:
                d0 = dt.date.fromisoformat(u["start"])
                d1 = dt.date.fromisoformat(u["end"])
                if (d1 - d0).days < 300:
                    continue
            except Exception:
                pass
        # fiscal year = the year the period (mostly) falls in: a 52/53-week year ending 2 Jan 2026 is fiscal 2025
        try:
            yr = (dt.date.fromisoformat(end) - dt.timedelta(days=7)).year
        except ValueError:
            yr = int(end[:4])
        filed = u.get("filed", "")
        if yr not in best or filed > best[yr][0]:
            best[yr] = (filed, u.get("val"))
    return {y: v for y, (f, v) in best.items()}


def _annual_series(facts, tags, prefer_recent=True, fill_older=True, largest=False):
    """Merge the tag fallback chain into one {year: value} series.

    The base is the tag whose series reaches the MOST RECENT year (then the most complete): a company that stopped
    using a tag leaves it frozen years back (VeriSign's NetIncomeLoss ends in 2012; NextEra's Revenues in 2012).
    Years BEFORE the base starts are taken from the other tags of the same concept (the 2018 revenue-tag switch),
    never years inside it, so two definitions are not mixed in one stretch."""
    cands = [d for d in (_annual_one_tag(facts, t) for t in tags) if d]
    if not cands:
        return {}
    if largest:      # several tags reach the latest year: the largest is the total (REITs: lease + other revenue)
        top = max(max(d) for d in cands)
        live = [d for d in cands if max(d) == top and isinstance(d[top], (int, float))]
        base = dict(max(live, key=lambda d: d[top]) if live else max(cands, key=lambda d: (max(d), len(d))))
    else:
        base = dict(max(cands, key=lambda d: (max(d), len(d))) if prefer_recent else cands[0])
    if fill_older:
        first = min(base)
        for d in cands:
            for y, v in d.items():
                if y < first and y not in base:
                    base[y] = v
    # years missing INSIDE the base (a year tagged differently): from another tag that agrees with the base where both
    # have a value (within 20%), so a partial tag never fills a total
    lo, hi = min(base), max(base)
    for d in cands:
        both = [y for y in d if y in base and isinstance(d[y], (int, float)) and isinstance(base[y], (int, float)) and base[y]]
        if not both or not all(0.8 <= d[y] / base[y] <= 1.25 for y in both):
            continue
        for y, v in d.items():
            if lo < y < hi and y not in base:
                base[y] = v
    return base


def _debt_series(facts, tags):
    """Debt per year: of the tags reaching the latest year, the one with the LARGEST amount then (a total, not a
    component such as Realty Income's $0.04B secured debt beside its $25B notes); older years filled as usual."""
    cands = [d for d in (_annual_one_tag(facts, t) for t in tags) if d]
    if not cands:
        return {}
    top = max(max(d) for d in cands)
    live = [d for d in cands if max(d) == top and isinstance(d[top], (int, float))]
    base = dict(max(live, key=lambda d: d[top]) if live else max(cands, key=lambda d: (max(d), len(d))))
    first = min(base)
    for d in cands:
        for y, v in d.items():
            if y < first and y not in base:
                base[y] = v
    return base


def _debt_by_year(facts):
    """{year: total debt or None (unknown)} from the debt tag families, without double counting."""
    fam = lambda tags: [d for d in (_annual_one_tag(facts, t) for t in tags) if d]
    tot, lt_all, lt_nc, cur_lt, cur, short = (fam(x) for x in (DEBT_TOTAL, DEBT_LT_ALL, DEBT_LT_NC, DEBT_CUR_LT, DEBT_CURRENT, DEBT_SHORT))
    def big(ds, y):
        v = [d[y] for d in ds if isinstance(d.get(y), (int, float))]
        return max(v) if v else None
    lt_years = sorted({y for d in lt_all + lt_nc + tot for y in d})
    years = sorted({y for ds in (tot, lt_all, lt_nc, cur_lt, cur, short) for d in ds for y in d})
    out = {}
    for y in years:
        s = big(short, y) or 0
        if big(tot, y) is not None:
            out[y] = big(tot, y)
        elif big(lt_all, y) is not None:
            out[y] = big(lt_all, y) + s
        elif big(lt_nc, y) is not None:
            c = big(cur, y)
            out[y] = big(lt_nc, y) + (c if c is not None else (big(cur_lt, y) or 0) + s)
        elif lt_years and min(lt_years) < y:
            out[y] = None      # long-term debt tagged in earlier years, not this one: unknown, not zero
        else:
            c = big(cur, y)
            out[y] = c if c is not None else (big(cur_lt, y) or 0) + s
    return out


def _years_from_quarters(facts, annual, tags):
    """Full years missing from the 10-K facts, added as the sum of that year's four quarters. Some companies tag
    total revenue for the 4th quarter only and the full year by segment alone. L3Harris 2025 instead files the full
    year ($21.86B) under the 4th quarter's dates: a "quarter" that large is taken as the year. Fiscal years are taken from the profit tags' full-year periods; a year is added only when
    exactly four quarters fall inside it and the total is within half to double of a neighbouring year."""
    if not annual:
        return annual
    ends = set()
    for t in NETINC_TAGS:
        ends |= {e for (_, e) in _annual_periods(facts, t)}
    q = {}
    for t in tags:                                  # direct quarterly facts, 10-Q and 10-K, any of the total tags
        for e, v in _quarterly_one_tag(facts, t).items():
            if isinstance(v, (int, float)) and (e not in q or v > q[e]):
                q[e] = v
    out = dict(annual)
    for e in sorted(ends):
        d1 = dt.date.fromisoformat(e)
        y = (d1 - dt.timedelta(days=7)).year
        if y in out:
            continue
        inside = sorted((k, v) for k, v in q.items() if 0 <= (d1 - dt.date.fromisoformat(k)).days < 340)
        near = [out[x] for x in (y - 1, y + 1) if isinstance(out.get(x), (int, float)) and out[x] > 0]
        if len(inside) != 4 or not near or inside[-1][0] != e:
            continue
        vals = [v for _, v in inside]
        first3 = sum(vals[:3]) / 3
        if first3 > 0 and vals[3] > 2.5 * first3 and all(0.8 <= vals[3] / n <= 1.25 for n in near):
            out[y] = vals[3]          # the full year filed with the last quarter's dates (L3Harris 2025)
            continue
        if min(vals) <= 0 or max(vals) > 3 * min(vals):
            continue                  # not four comparable quarters: leave the year missing
        tot = sum(vals)
        if all(0.5 <= tot / n <= 2 for n in near):
            out[y] = tot
    return out


def _series_newest_first(d, years, anchor=None):
    """Dict {year:val} -> list for the fiscal years anchor, anchor-1, ... (None where that year has no value).
    Anchored on the company's latest fiscal year, so a missing year shows as missing instead of an older year
    sliding into its place (that showed VeriSign's 2012 ROE as its latest)."""
    if not d:
        return [None] * years
    a = anchor if anchor is not None else max(d)
    return [d.get(a - i) for i in range(years)]


def _trend(ser_newest_first):
    """(up_steps, total_steps, improving). Improving = rose in most YoY steps
    and net higher than the window start (allows one dip)."""
    vals = [v for v in reversed(ser_newest_first) if isinstance(v, (int, float))]
    n = len(vals) - 1
    if n < 2:
        return (0, max(n, 0), False)
    ups = sum(1 for a, b in zip(vals, vals[1:]) if b > a)
    return (ups, n, (ups >= (n - 1)) and (vals[-1] > vals[0]))


def _ratio_series(num_by_yr, den_by_yr):
    out = {}
    for y, num in num_by_yr.items():
        den = den_by_yr.get(y)
        if isinstance(num, (int, float)) and isinstance(den, (int, float)) and den > 0:
            out[y] = round(num / den * 100, 2)
    return out


# ---- quarterly series (for QoQ + TTM) : reuses the same companyfacts JSON ----
QTR_MIN, QTR_MAX = 80, 100            # day-span that counts as "one quarter"


def _quarterly_one_tag(facts, tag):
    """{period_end_iso -> value} for ONE tag's ~quarterly (80-100 day) duration
    facts across 10-Q/10-K. Latest filing wins per period end."""
    node = (facts.get("us-gaap") or {}).get(tag)
    if not node:
        return {}
    units = node.get("units", {})
    arr = units.get("USD") or (next(iter(units.values()), []) if units else [])
    best = {}
    for u in arr:
        if not u.get("start") or not str(u.get("form", "")).startswith(QUARTER_FORMS):
            continue
        try:
            d0 = dt.date.fromisoformat(u["start"])
            d1 = dt.date.fromisoformat(u["end"])
        except Exception:
            continue
        if not (QTR_MIN <= (d1 - d0).days <= QTR_MAX):
            continue
        end, filed = u["end"], u.get("filed", "")
        if end not in best or filed > best[end][0]:
            best[end] = (filed, u.get("val"))
    return {e: v for e, (f, v) in best.items()}


def _annual_periods(facts, tag):
    """{(start, end) -> value} of ~1-year duration facts (10-K full years), latest filing wins."""
    node = (facts.get("us-gaap") or {}).get(tag)
    if not node:
        return {}
    units = node.get("units", {})
    arr = units.get("USD") or (next(iter(units.values()), []) if units else [])
    best = {}
    for u in arr:
        if not u.get("start") or not str(u.get("form", "")).startswith(ANNUAL_FORMS):
            continue
        try:
            days = (dt.date.fromisoformat(u["end"]) - dt.date.fromisoformat(u["start"])).days
        except Exception:
            continue
        if 350 <= days <= 380:
            k = (u["start"], u["end"])
            if k not in best or u.get("filed", "") > best[k][0]:
                best[k] = (u.get("filed", ""), u.get("val"))
    return {k: v for k, (f, v) in best.items()}


def _quarters_with_q4(facts, tag, chain=()):
    """Quarterly values {end -> value}, with the 4th quarter added: companies file Q1-Q3 as 3-month facts but Q4
    only inside the full year, so Q4 = full year - (Q1 + Q2 + Q3). Without it every QoQ / TTM figure skipped a
    quarter."""
    q = _quarterly_one_tag(facts, tag)
    if not q:
        return {}
    out = dict(q)
    # full years from this tag, else from the other tags of the same concept (VeriSign tags quarterly profit as
    # NetIncomeLoss but the full year only as ProfitLoss in its 10-K)
    years = {}
    for t2 in reversed([x for x in chain if x != tag] + [tag]):
        years.update(_annual_periods(facts, t2))
    for (s, e), fy in years.items():
        if e in out or not isinstance(fy, (int, float)):
            continue
        d0, d1 = dt.date.fromisoformat(s), dt.date.fromisoformat(e)
        inside = [v for k, v in q.items() if d0 < dt.date.fromisoformat(k) < d1 - dt.timedelta(days=60)]
        if len(inside) == 3 and all(isinstance(v, (int, float)) for v in inside):
            out[e] = fy - sum(inside)
    return out


def _quarterly_series(facts, tags, prefer_recent=True, largest=False):
    """Quarterly series from the tag chain: the tag whose quarters reach the most recent end date (then the most
    complete), so a stale tag can't freeze QoQ / TTM years behind."""
    cands = [d for d in (_quarters_with_q4(facts, t, tags) for t in tags) if d]
    if not cands:
        return {}
    if not prefer_recent:
        return cands[0]
    if largest:
        top = max(max(d) for d in cands)
        live = [d for d in cands if max(d) == top and isinstance(d[top], (int, float))]
        if live:
            return max(live, key=lambda d: d[top])
    return max(cands, key=lambda d: (max(d), len(d)))


def _year_ago(ends, end):
    """The quarter end ~1 year before `end` (+-20 days), or None."""
    d = dt.date.fromisoformat(end)
    for e in ends:
        if abs((d - dt.date.fromisoformat(e)).days - 365) <= 20:
            return e
    return None


def _pct(cur, base):
    """(growth %, None) or ('', reason). Growth from a loss or zero base is not a percentage."""
    if not (isinstance(cur, (int, float)) and isinstance(base, (int, float))):
        return "", "n/a: no figure for the comparison period"
    if base <= 0:
        return "", "n/a: comparison period was a loss or zero"
    return round((cur / base - 1) * 100, 2), None


def _cagr(by_year, years, anchor):
    """(CAGR %, None) or ('', reason): latest fiscal year vs `years` earlier."""
    if not by_year:
        return "", "n/a: not reported"
    e, s = by_year.get(anchor), by_year.get(anchor - years)
    if s is None:
        first = min(by_year)
        return "", (f"n/a: SEC figures start {first}" if anchor - first < years else "n/a: year missing in filings")
    if not isinstance(e, (int, float)):
        return "", "n/a: latest year not reported"
    if s <= 0 or e <= 0:
        return "", "n/a: loss in start or latest year"
    return round(((e / s) ** (1.0 / years) - 1) * 100, 2), None


def _ttm(by_end):
    """(trailing-4-quarter sum, previous trailing-4-quarter sum) or None."""
    ends = sorted(by_end)
    if len(ends) < 8:
        return None
    span = (dt.date.fromisoformat(ends[-1]) - dt.date.fromisoformat(ends[-8])).days
    if span > 700:                       # gaps: not 8 consecutive quarters
        return None
    return sum(by_end[e] for e in ends[-4:]), sum(by_end[e] for e in ends[-8:-4])


def metrics_for(ticker):
    cik = cik_for(ticker)
    if not cik:
        return {"ticker": ticker, "error": "not an SEC filer (not in SEC's ticker list: delisted or foreign)"}
    facts = company_facts(cik)
    if not facts:
        return {"ticker": ticker, "cik": cik, "error": "no financial statements at the SEC"}
    g = facts.get("facts", {}).get("us-gaap", {})
    if not g:
        return {"ticker": ticker, "cik": cik, "error": "no annual report filed with the SEC yet (new listing)"}
    facts = {"us-gaap": g}

    rev = _annual_series(facts, REVENUE_TAGS, largest=True) or _annual_series(facts, REVENUE_PARTIAL)
    rev = _years_from_quarters(facts, rev, REVENUE_TAGS)
    opinc = _annual_series(facts, OPINC_TAGS)
    pbt = _annual_series(facts, PBT_TAGS[:2]) or _annual_series(facts, PBT_TAGS[2:])
    intexp = _annual_series(facts, INTEXP_TAGS)
    netinc = _annual_series(facts, NETINC_TAGS)
    equity = _annual_series(facts, EQUITY_TAGS)
    debt_y = _debt_by_year(facts)
    sic = sic_code_for(cik)
    financial = is_financial_sic(sic) if sic else any(t in g for t in FINANCIAL_TAGS)
    years_seen = [max(d) for d in (rev, netinc) if d]
    if not years_seen:
        return {"ticker": ticker, "cik": cik, "error": "no annual figures at the SEC yet (new listing)"}
    anchor = max(years_seen)
    first_year = min(min(d) for d in (rev, netinc) if d)

    tax = _annual_series(facts, TAX_TAGS)
    contops = _annual_series(facts, CONTOPS_TAGS)
    costs = _annual_series(facts, COSTS_TAGS, largest=True)
    # operating profit: reported operating income, else EBIT = pre-tax profit + interest (as India's ROCE),
    # else profit after tax + tax + interest, else sales - total costs (+ interest when the costs include it)
    # interest missing in a year when the company tagged it before: unknown (counting 0 halved Realty Income's margin)
    ebit = dict(opinc)
    # (only when it stopped within 3 years: GE last tagged interest in 2012, so its pre-tax profit is used as before)
    int_first = min(intexp) if intexp else None
    int_last = max(intexp) if intexp else None
    def _int(y):
        """Interest of a year; not tagged that year but within 3 years of a tagged year: the nearest earlier year's
        (an estimate; counting 0 halved Realty Income's margin); never or not for years tagged: 0."""
        if isinstance(intexp.get(y), (int, float)):
            return intexp[y]
        if int_first is None or y < int_first or y - int_last > 3:
            return 0
        prev = [k for k in intexp if k < y and isinstance(intexp[k], (int, float))]
        return intexp[max(prev)] if prev else None
    for y, v in pbt.items():
        if y in ebit or not isinstance(v, (int, float)):
            continue
        if _int(y) is not None:
            ebit[y] = v + _int(y)
    for y in set(contops) | set(netinc):
        if y in ebit:
            continue
        p_, tx, it = contops.get(y, netinc.get(y)), tax.get(y), _int(y)
        if isinstance(p_, (int, float)) and isinstance(tx, (int, float)) and it is not None:
            ebit[y] = p_ + tx + it            # Phillips 66, Casey's, NVR: no operating-income or pre-tax tag
    for y, c in costs.items():
        if y in ebit or not isinstance(c, (int, float)) or not isinstance(rev.get(y), (int, float)):
            continue
        it = _int(y)
        ebit[y] = rev[y] - c + (it or 0)      # REITs: total costs include interest; add it back

    # debt of a year: known when that year's 10-K tags it; a company that never tags debt has none. One that
    # tagged debt before but not in that year moved it to a tag we do not read: unknown, never counted as zero.
    # Exception: when the last debt it reported was zero (Palantir, Vertex repaid theirs) and nothing since, it is zero.
    def debt(y):
        if y in debt_y:
            return debt_y[y]
        if not debt_y or y < min(debt_y):
            return 0
        known = [k for k in debt_y if k < y and isinstance(debt_y[k], (int, float))]
        if y > max(debt_y) and known and debt_y[max(known)] == 0 and max(known) == max(debt_y):
            return 0
        return None

    roce, roe, opm = {}, {}, {}
    for y in set(ebit) | set(equity) | set(rev) | set(netinc):
        eq = equity.get(y)
        if isinstance(eq, (int, float)) and eq > 0:
            if isinstance(netinc.get(y), (int, float)):
                roe[y] = round(netinc[y] / eq * 100, 2)
            if not financial and isinstance(ebit.get(y), (int, float)) and debt(y) is not None:
                roce[y] = round(ebit[y] / (eq + debt(y)) * 100, 2)
        r_ = rev.get(y)
        if not isinstance(r_, (int, float)) and isinstance(ebit.get(y), (int, float)) and isinstance(costs.get(y), (int, float)):
            r_ = ebit[y] + costs[y]           # revenue not tagged (APA): operating profit + total costs
        if not financial and isinstance(ebit.get(y), (int, float)) and isinstance(r_, (int, float)) and r_ > 0:
            opm[y] = round(ebit[y] / r_ * 100, 2)

    S = lambda d: _series_newest_first(d, NYEARS, anchor)
    roce_s, roe_s, opm_s, sales_s, prof_s = S(roce), S(roe), S(opm), S(rev), S(netinc)

    def year_reason(metric, y):
        """Why a year has no value (written in the sheet instead of a blank)."""
        eq = equity.get(y)
        if metric in ("ROCE", "OPM") and financial:
            return "n/a: bank / insurer (no operating income)"
        if metric == "OPM" and not (isinstance(rev.get(y), (int, float)) and rev[y] > 0):
            if not rev or all(not (isinstance(v, (int, float)) and v > 0) for v in rev.values()):
                return "n/a: no revenue reported (pre-revenue)"
            if y > max(rev):
                return f"n/a: revenue not tagged since {max(rev)} (reported only by segment)"
            return "n/a: no revenue in that year's 10-K"
        if metric in ("OPM", "ROCE") and isinstance(pbt.get(y), (int, float)) and _int(y) is None:
            return "n/a: interest cost not tagged in that year's 10-K"
        if metric in ("ROCE", "ROE") and isinstance(eq, (int, float)) and eq <= 0:
            return "n/a: negative shareholders' equity"
        if metric == "ROCE" and debt(y) is None:
            return "n/a: debt not tagged in that year's 10-K"
        if y < first_year:
            return f"n/a: SEC figures start {first_year}"
        return "n/a: not in that year's 10-K"
    why = {k: [None if isinstance(v, (int, float)) else year_reason(k, anchor - i) for i, v in enumerate(ser)]
           for k, ser in (("ROCE", roce_s), ("ROE", roe_s), ("OPM", opm_s), ("Sales", sales_s), ("Profit", prof_s))}

    rc, re_, op, sl, pf = (_trend(s) for s in (roce_s, roe_s, opm_s, sales_s, prof_s))

    # quarterly: latest quarter vs the previous quarter and vs the same quarter a year earlier (as India)
    rev_q = _quarterly_series(facts, REVENUE_TAGS, largest=True) or _quarterly_series(facts, REVENUE_PARTIAL)
    ni_q = _quarterly_series(facts, NETINC_TAGS)
    q = {}
    for name, ser in (("Rev", rev_q), ("Profit", ni_q)):
        ends = sorted(ser)
        if not ends:
            q[name] = {"val": "", "end": "", "qoq": ("", "n/a: no quarterly figures"),
                       "yoy": ("", "n/a: no quarterly figures"), "ttm": None}
            continue
        last = ends[-1]
        prev = ends[-2] if len(ends) > 1 else None
        if prev and (dt.date.fromisoformat(last) - dt.date.fromisoformat(prev)).days > 100:
            prev = None
        ya = _year_ago(ends, last)
        q[name] = {"val": ser[last], "end": last, "qoq": _pct(ser[last], ser.get(prev) if prev else None),
                   "yoy": _pct(ser[last], ser.get(ya) if ya else None), "ttm": _ttm(ser)}

    # a quarterly series far behind the other (BNY's revenue tag stopped in 2018) is stale, not the latest quarter
    ends = [q[n]["end"] for n in q if q[n]["end"]]
    newest = max(ends) if ends else ""
    for name, label in (("Rev", "revenue"), ("Profit", "profit")):
        e = q[name]["end"]
        if e and newest and (dt.date.fromisoformat(newest) - dt.date.fromisoformat(e)).days > 200:
            why_q = f"n/a: quarterly {label} last tagged {e} (stale)"
            q[name] = {"val": "", "end": e, "why": why_q, "qoq": ("", why_q), "yoy": ("", why_q), "ttm": None}

    de, de_why = "", None
    eq_last = equity.get(anchor)
    if financial:
        de_why = "n/a: bank / insurer (borrowing is the business)"
    elif not isinstance(eq_last, (int, float)):
        de_why = "n/a: equity not reported"
    elif eq_last <= 0:
        de_why = "n/a: negative shareholders' equity"
    elif debt(anchor) is None:
        de_why = "n/a: debt not tagged in the latest 10-K"
    else:
        de = round(debt(anchor) / eq_last, 2)

    out = {
        "ticker": ticker, "cik": cik, "latest_fy": anchor, "financial": financial, "why": why,
        "equity_negative": isinstance(eq_last, (int, float)) and eq_last <= 0,
        "ROCE": roce_s, "ROE": roe_s, "OPM": opm_s, "Sales": sales_s, "Profit": prof_s,
        "ROCE_improving": rc[2], "ROE_improving": re_[2], "OPM_improving": op[2],
        "Sales_improving": sl[2], "Profit_improving": pf[2],
        "ROCE_trend": f"{rc[0]}/{rc[1]}", "ROE_trend": f"{re_[0]}/{re_[1]}",
        "OPM_trend": f"{op[0]}/{op[1]}", "Sales_trend": f"{sl[0]}/{sl[1]}",
        "Profit_trend": f"{pf[0]}/{pf[1]}",
        "DE": de, "DE_why": de_why, "Debt": debt(anchor) if anchor else None,
        "DebtS": [debt(anchor - k) if anchor else None for k in range(NYEARS)],   # total debt at each year end, newest first
        "LatestQuarter": newest,
        "LatestRevWhy": q["Rev"].get("why"), "LatestProfitWhy": q["Profit"].get("why"),
        "sic": sic,
        "LatestRev": q["Rev"]["val"], "LatestProfit": q["Profit"]["val"],
        "RevGrowthQoQ": q["Rev"]["qoq"], "RevGrowthYoY": q["Rev"]["yoy"],
        "ProfitGrowthQoQ": q["Profit"]["qoq"], "ProfitGrowthYoY": q["Profit"]["yoy"],
        "TTMProfit": q["Profit"]["ttm"][0] if q["Profit"]["ttm"] else None,
    }
    for nm, ser, qk in (("Sales", rev, "Rev"), ("Profit", netinc, "Profit")):
        for yrs in (10, 5, 3):
            out[f"{nm}CAGR{yrs}"] = _cagr(ser, yrs, anchor)
        t = q[qk]["ttm"]
        out[f"{nm}CAGRTTM"] = _pct(*t) if t else ("", "n/a: fewer than 8 quarters reported")
    return out


def _fmt(ser):
    return "  ".join(f"{v:>8.2f}" if isinstance(v, (int, float)) else f"{'--':>8}"
                     for v in ser)


def main():
    tickers = [t.upper() for t in sys.argv[1:]] or ["AAPL", "MSFT", "NVDA", "COST"]
    for t in tickers:
        m = metrics_for(t)
        if m.get("error"):
            print(f"{t}: {m['error']}\n"); continue
        print(f"=== {t}  (CIK {m['cik']})  latest FY {m['latest_fy']}  financial={m['financial']} ===")
        for k in ("ROCE", "ROE", "OPM", "Sales", "Profit"):
            print(f"  {k:<7} {_fmt(m[k])}   trend {m[f'{k}_trend']}{'  <IMPROVING>' if m[f'{k}_improving'] else ''}")
        print(f"  D/E {m['DE']} {m['DE_why'] or ''} | latest quarter {m['LatestQuarter']} rev {m['LatestRev']} profit {m['LatestProfit']}")
        for k in ("RevGrowthQoQ", "RevGrowthYoY", "ProfitGrowthQoQ", "ProfitGrowthYoY", "SalesCAGR10", "SalesCAGR5",
                  "SalesCAGR3", "SalesCAGRTTM", "ProfitCAGR10", "ProfitCAGR5", "ProfitCAGR3", "ProfitCAGRTTM"):
            print(f"    {k:<16} {m[k]}")
        print()
        time.sleep(0.2)   # be gentle on SEC (limit ~10 req/s)


if __name__ == "__main__":
    main()
