"""The crux of each news item or filing, without any AI service (no cost): a plain headline, up to 5 lines taken
from the filing itself, the amounts it mentions, the section and a 1-5 importance score from simple rules.

  NSE filing   the exchange's one-line description + the key sentences of the PDF (after the "Subject" line,
               letter boilerplate removed) + the amounts found (Rs / crore / million ...)
  SEC filing   the 8-K items + the opening sentences of the press release (EX-99.x) or the 8-K body
  News         the publisher's own feed description (RSS teaser), nothing copied from the article page
"""
from __future__ import annotations

import html as htmllib
import io
import re
import time

import threading
import urllib.parse

import requests

_sec_lock, _sec_last = threading.Lock(), [0.0]


def sec_get(url, ua):
    """SEC fair access: at most ~7 requests a second across all threads."""
    with _sec_lock:
        wait = _sec_last[0] + 0.15 - time.time()
        if wait > 0:
            time.sleep(wait)
        _sec_last[0] = time.time()
    return requests.get(url, headers={"User-Agent": ua}, timeout=30)

UA_READER = "Mozilla/5.0 (compatible; AASCANS news reader)"
MAX_PDF_BYTES = 40_000_000      # results PDFs run to 15+ MB; a cut-off PDF cannot be read at all
MODEL = "rules3"          # stored in sum_model: these summaries are extracted, not written by a model

BOILER = re.compile(
    r"dear sir|dear madam|ref:|scrip code|symbol:|pursuant to regulation|regulation 30|sebi \(listing|listing obligations|"
    r"this is for your (kind )?information|please take (the same )?on record|kindly take|thanking you|yours (faithfully|truly|sincerely)|"
    r"for and on behalf|company secretary|compliance officer|encl|the manager|listing department|bse limited|national stock exchange|"
    r"phiroze jeejeebhoy|bandra|dalal street|exchange plaza|corporate relationship|cin:|e-?mail|website|www\.|tel:|fax|"
    r"in terms of|we wish to inform|we hereby inform|this is to inform|we would like to inform|please find (enclosed|attached)|"
    r"with reference to|further to our|is enclosed|are enclosed|annexure", re.I)
KEY = re.compile(r"order|contract|award|worth|valu|crore|lakh|million|billion|₹|rs\.?\s?\d|inr|usd|\$|acqui|merger|amalgam|"
                 r"demerg|stake|dividend|bonus|split|buy ?back|record date|revenue|profit|ebitda|margin|growth|guidance|"
                 r"capacity|plant|launch|approv|appoint|resign|rating|fund rais|qip|preferential|allot", re.I)
AMOUNT = re.compile(r"(?:₹|rs\.?|inr|usd|us\$|\$|eur|€)\s?[\d,]+(?:\.\d+)?\s*(?:crores?|cr\.?|lakhs?|million|mn|billion|bn)?"
                    r"|[\d,]+(?:\.\d+)?\s*(?:crores?|lakhs?)\b", re.I)
SEC_ITEM_TEXT = {"1.01": "Material agreement", "1.02": "Agreement ended", "2.01": "Acquisition or sale of assets completed",
                 "2.02": "Results of operations", "2.03": "New debt", "3.01": "Listing notice", "3.02": "Unregistered share sale",
                 "3.03": "Shareholder rights changed", "5.02": "Director / officer change", "5.03": "Charter / bylaw change",
                 "5.07": "Shareholder vote results", "7.01": "Investor communication (Reg FD)", "8.01": "Other events",
                 "9.01": "Exhibits"}
BASE_IMP = {"orders": 3, "mna": 4, "results": 3, "concalls": 3, "actions": 2, "updates": 2, "global": 2, "macro": 3}


# ------------------------------------------------------------------ text helpers
def clean(s: str) -> str:
    return re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def html_text(raw: str) -> str:
    raw = re.sub(r"(?is)<(script|style|noscript|svg|header|footer|nav|form)\b.*?</\1>", " ", raw)
    raw = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</tr>|</li>", "\n", raw)
    return "\n".join(clean(l) for l in re.sub(r"<[^>]+>", " ", raw).splitlines() if clean(l))


def pdf_text(data: bytes) -> str:
    try:
        from pypdf import PdfReader
        r = PdfReader(io.BytesIO(data))
        return "\n".join((p.extract_text() or "") for p in r.pages[:8])
    except Exception:
        return ""


ABBR = re.compile(r"(?:\b(?:inc|ltd|co|corp|no|nos|mr|mrs|ms|dr|rs|st|vs|viz|etc|approx|govt|dept|pvt|u\.s|u\.k|j\.p|l\.p|n\.a|s\.a|i\.e|e\.g)|\b[A-Z])\.$", re.I)


def sentences(text: str):
    """Sentences, with lines a PDF or page broke mid-sentence joined back and no split after Inc. / Rs. / J.P."""
    text = re.sub(r"[\u0900-\u0DFF]+", " ", text)              # Hindi / regional-script parts of bilingual filings
    lines = [re.sub(r"\s+", " ", l).strip() for l in text.splitlines()]
    paras, cur = [], ""
    for l in lines:
        if not l:
            if cur:
                paras.append(cur)
            cur = ""
            continue
        cur = f"{cur} {l}".strip() if cur and not re.search(r"[.:!?]$", cur) else (paras.append(cur) or l if cur else l)
    if cur:
        paras.append(cur)
    out = []
    for para in paras:
        parts, buf = re.split(r"(?<=[.!?])\s+", para), ""
        for s in parts:
            buf = f"{buf} {s}".strip() if buf else s
            if ABBR.search(buf) or not re.search(r"[.!?]$", buf):
                continue
            out.append(buf)
            buf = ""
        if buf:
            out.append(buf)
    keep = []
    for s in out:
        s = s.strip(" -•*\t")
        if len(s) > 420:                                     # a run-on paragraph: keep its opening
            s = s[:400].rsplit(" ", 1)[0] + "…"
        if len(s) >= 50 and (s[0].isupper() or s[0] in "₹(\"'"):
            keep.append(s)
    return keep


def key_lines(text: str, n=3, skip=()):
    """Up to n of the most informative sentences of the first part of a document, kept in document order:
    letter boilerplate dropped, sentences with amounts and business words preferred."""
    m = re.search(r"(?im)^\s*(sub(ject)?|re)\s*[:.\-]", text)
    if m:
        text = text[m.start():]
        text = text.split("\n", 1)[1] if "\n" in text else text
    cand = []
    for i, s in enumerate(sentences(text)[:60]):
        if (BOILER.search(s) and not AMOUNT.search(s)) or re.match(r"(?i)(item \d\.\d\d|pursuant to|in accordance with|"
                                                                  r"if you engage|the information (in|furnished)|forward-looking)", s):
            continue
        tok = s.split()
        if tok and sum(1 for x in tok if re.fullmatch(r"[(\-]?[\d,.]+[)%]?", x)) / len(tok) > 0.25:
            continue                                           # rows of a financial table, not a sentence
        score = len(KEY.findall(s)) + 3 * bool(big_amounts(s)) - (i / 30)
        if score > 0.5:
            cand.append((score, i, re.sub(r"^(we|the company) (are|is) pleased to (inform|announce|share) (you )?that\s*", "", s, flags=re.I)))
    best = sorted(cand, reverse=True)[:n * 2]
    out = []
    for _, _, s in sorted(best, key=lambda x: x[1]):
        if any(s[:50].lower() in k.lower() or k[:50].lower() in s.lower() for k in list(skip) + out):
            continue
        out.append(s[0].upper() + s[1:])
        if len(out) >= n:
            break
    return out


def big_amounts(text: str):
    """Amounts worth showing: with a unit (crore, million...) or at least 1,000; dollar figures put in million / bn."""
    seen, out = set(), []
    for m in AMOUNT.finditer(text):
        a = re.sub(r"\s+", " ", m.group(0)).strip(" ,.")
        num = re.search(r"[\d,]+(?:\.\d+)?", a)
        if not num:
            continue
        v = float(num.group(0).replace(",", "") or 0)
        unit = re.search(r"crore|cr\b|lakh|million|mn\b|billion|bn\b", a, re.I)
        if not unit and v < 1000:
            continue
        if not unit and v >= 1e6:
            cur = re.match(r"\D*", a).group(0).strip()
            a = f"{cur}{v / 1e9:.1f} bn" if v >= 1e9 else f"{cur}{v / 1e6:.0f} million"
        k = re.sub(r"[^0-9a-z.]", "", a.lower())
        if k not in seen:
            seen.add(k)
            out.append(a)
    return out[:3]


amounts = big_amounts


def crore_value(amts):
    """The largest amount in rupees crore (dollars at about 85 per dollar), for the importance score."""
    best = 0.0
    for a in amts:
        m = re.search(r"([\d,]+(?:\.\d+)?)\s*(crores?|cr|lakhs?|million|mn|billion|bn)?", a, re.I)
        if not m:
            continue
        v = float(m.group(1).replace(",", "") or 0)
        u = (m.group(2) or "").lower()
        usd = "$" in a or "usd" in a.lower()
        v = v if u.startswith("cr") else v / 100 if u.startswith("lakh") else v * (8.5 if usd else 10) if u in ("million", "mn") \
            else v * (8500 if usd else 10000) if u in ("billion", "bn") else v / 1e7
        best = max(best, v)
    return best


# ------------------------------------------------------------------ per source
def sec_docs(index_url: str, ua: str):
    idx = sec_get(index_url, ua).text
    docs = []
    for r in re.findall(r"(?is)<tr[^>]*>(.*?)</tr>", idx):
        m = re.search(r'href="(?:/ix\?doc=)?(/Archives/edgar/data/[^"]+\.htm)"', r)
        tds = re.findall(r"(?is)<td[^>]*>(.*?)</td>", r)
        typ = clean(tds[3]) if len(tds) > 3 else ""
        if m and typ.startswith(("8-K", "EX-99", "425", "SC TO")):
            docs.append((0 if typ.startswith("EX-99") else 1, typ, "https://www.sec.gov" + m.group(1)))
    out = []
    for _, typ, u in sorted(docs)[:2]:
        try:
            out.append((typ, html_text(sec_get(u, ua).text)))
        except Exception:
            pass
    return out


# ------------------------------------------------------------------ Indian filings: SEBI order table, press releases
MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December"


class Unreadable(Exception):
    """The filing's document could not be read this time: try again later instead of storing a thin summary."""


def fetch(url: str) -> bytes:
    last = None
    for attempt in range(3):
        try:
            r = requests.get(url, headers={"User-Agent": UA_READER, "Accept": "*/*"}, timeout=60)
            if r.ok and r.content:
                return r.content[:MAX_PDF_BYTES]
            last = f"HTTP {r.status_code}"
        except Exception as e:
            last = type(e).__name__
        time.sleep(2 + 3 * attempt)
    raise Unreadable(last)


def xml_fields(data: bytes) -> dict:
    """Plain fields of an NSE XBRL filing (the structured version of a Regulation 30 disclosure)."""
    s = data.decode("utf-8", "ignore")
    out = {}
    for m in re.finditer(r"<(?:[\w-]+:)?([A-Za-z]+)\b[^>]*>([^<]{1,4000})</", s):
        v = clean(m.group(2))
        if v and m.group(1) not in out:
            out[m.group(1)] = v
    return out


def xml_lines(f: dict, n=5):
    """Readable lines from an NSE XBRL disclosure: what kind of event, by whom, the amount, then the filing's own
    longer explanations. Plumbing (contexts, '...Domain1' members, codes, yes/no flags, dates) is skipped."""
    junk = re.compile(r"domain$|member$|identifier|instant|measure|symbol|isin|scripcode|nameofthecompany|^whether|"
                      r"^dateof|^timeof|typeofannouncement|signator|numberof", re.I)
    out, seen = [], []

    def add(line):
        key = re.sub(r"\W+", "", line.lower())[:70]
        if line and not any(key[:50] in s or s[:50] in key for s in seen):
            seen.append(key)
            out.append(line)
    items = [(k, v) for k, v in f.items() if not junk.search(k) and not re.fullmatch(r"\w*Domain\d*|true|false|NA|-|NOTLISTED", v)]
    kinds = [v.rstrip(".") for k, v in items if re.match(r"TypeOf(?!Event)", k) and len(v) <= 100]
    kinds = kinds or [v.rstrip(".") for k, v in items if k == "TypeOfEvent"]
    who = next((v for k, v in items if re.search(r"NameOfAuthority|NameOfTheCounterparty", k) and len(v) <= 160), "") or \
        next((v for k, v in items if k.endswith("By") and len(v) <= 80), "")
    amt = next((float(v) for k, v in items if re.search(r"Amount|Consideration|Value", k) and re.fullmatch(r"[\d.]+", v)
                and float(v) >= 1000), None)
    first = "; ".join(dict.fromkeys(kinds)) + (f" by {who}" if who else "") + (f" - {crore_text(amt)}" if amt else "")
    if first.strip():
        add(first[0].upper() + first[1:] + ".")
    for k, v in items:
        if len(v) >= 40 and not re.fullmatch(r"[\d.\s-]+", v) and v != who:
            add(("Impact: " if "Impact" in k else "") + v)
    return [l if len(l) <= 300 else l[:297].rsplit(" ", 1)[0] + "…" for l in out[:n]]


def crore_text(v_inr: float) -> str:
    cr = v_inr / 1e7
    return f"₹{cr:,.0f} crore" if cr >= 100 else f"₹{cr:,.1f} crore" if cr >= 1 else f"₹{v_inr / 1e5:,.1f} lakh"


def value_in_crore(text: str):
    """'Rs. 10,737.37 Million' / 'INR 45 Cr' / '₹ 2.3 billion' -> rupees (float), else None."""
    m = re.search(r"(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)\s*(crores?|cr\b|lakhs?|million|mn\b|billion|bn\b)?", text, re.I)
    if not m:
        return None
    v = float(m.group(1).replace(",", "") or 0)
    u = (m.group(2) or "").lower()
    mult = 1e7 if u.startswith("cr") else 1e5 if u.startswith("lakh") else 1e6 if u in ("million", "mn") else \
        1e9 if u in ("billion", "bn") else 1
    return v * mult if v * mult >= 1e5 else None


OC = r"(?:order\s*\(?s?\)?\s*/?\s*(?:or\s*)?contract\s*\(?s?\)?|contract\s*\(?s?\)?|order\s*\(?s?\)?)"
PDF_ORDER_KEYS = [   # (key, how the row's label starts, where the label ends)
    ("client", r"name of the (?:entity|party|customer|client)", OC + r"(?:\s*is awarded)?"),
    ("scope", r"significant terms", r"in brief|awarded"),
    ("where", r"whether[^.]{0,80}domestic", r"international\s*(?:entity)?"),
    ("nature", r"nature of", OC),
    ("time", r"time period", r"executed|completed|execution|associated"),
    ("size", r"broad (?:commercial )?consideration|size of the", OC),
]


def pdf_order_fields(text: str) -> dict:
    """The SEBI order-disclosure table as it comes out of a PDF: rows split on their serial numbers, each row's label
    recognised and cut off, the rest kept as the value."""
    flat = re.sub(r"\s+", " ", text)
    start = re.search(r"name of the (?:entity|party|customer|client)", flat, re.I)
    if not start:
        return {}
    table = flat[max(0, start.start() - 6):start.start() + 4000]
    rows = re.split(r"(?:^|\s)(?:\d{1,2}|[a-h])\s?[.)]\s+", table)
    out = {}
    for row in rows:
        row = row.strip()
        for key, lab, end in PDF_ORDER_KEYS:
            if key in out or not re.match(lab, row, re.I):
                continue
            m = None
            for m in re.finditer(end, row[:160], re.I):
                if key in ("where", "time"):
                    break                                 # first ending for these; last for "...order(s)/contract(s)"
            v = row[m.end():] if m else ""
            v = re.split(r"(?i)\s(?:whether the promoter|whether the order|sr\.? no|for [A-Z][\w ]+ limited|yours)", v, 1)[0]
            v = v.strip(" :-–|.?")
            if 2 <= len(v) <= 700:
                out[key] = v
            break
    return out


def order_summary(company: str, f: dict):
    """(headline, paragraph, value in rupees) from SEBI order fields (XML names or PDF labels)."""
    client = f.get("NameOfTheEntityToWhichOrdersOrContractsIsAwarded") or f.get("NameOfTheEntityAwardingTheOrdersOrContracts") or f.get("client", "")
    scope = f.get("SignificantTermsAndConditionsOfOrdersOrContractsIsAwarded") or f.get("scope", "") or f.get("nature", "")
    where = f.get("WhetherOrdersOrContractsIsAwardedToDomesticOrInternationalEntity") or f.get("where", "")
    when = f.get("TimePeriodToWhichOrdersOrContractsIsAssociated") or f.get("time", "")
    size = f.get("BroadCommercialConsiderationOrSizeOfTheOrdersOrContracts") or f.get("size", "")
    try:
        amount = float(f.get("AmountOfTheOrdersOrContracts") or 0) or None
    except ValueError:
        amount = None
    amount = amount or value_in_crore(size)
    country = f.get("NameOfTheCountryInWhichCounterpartyIsExists", "")
    date = f.get("DateOfAwardOfOrdersOrContracts", "")
    rp = f.get("WhetherTheOrderOrContractWouldFallWithinRelatedPartyTransactions", "")
    if not (client or scope or size or amount):
        return None
    who = re.sub(r"\s+(limited|ltd\.?)$", "", company or "The company", flags=re.I)
    val = crore_text(amount) if amount else ""
    parts = [f"{who} has received an order" + (f" worth {val}" if val else "") +
             (f" ({size})" if size and val and size.lower() not in val.lower() else (f" of {size}" if size and not val else "")) +
             (f" from {client}" if client else "") +
             (f" ({where.lower()}{', ' + country if country and country.lower() != 'india' else ''})" if where else "") +
             (f", awarded on {date}" if date else "") + "."]
    if scope:
        parts.append(f"Scope: {scope.rstrip('.')}.")
    if when:
        parts.append(f"Execution / completion: {when.rstrip('.')}.")
    if rp.lower() == "true":
        parts.append("It is a related-party contract.")
    head = f"{who} wins {val + ' ' if val else ''}order" + (f" from {client}" if client else "")
    if scope:
        head += f": {scope[:90].rsplit(' ', 1)[0] if len(scope) > 90 else scope}"
    return head, " ".join(parts), amount


def press_release(text: str):
    """(title, lead sentences) of a press release attached to a filing, else None."""
    title = ""
    m = re.search(r"titled\s*[“\"']\s*(.+?)\s*[”\"']", re.sub(r"\s+", " ", text))
    if m and len(m.group(1)) <= 250:
        title = m.group(1)
    dl = re.search(r"(?m)^[ \t]*[A-Z][A-Za-z .]{2,40},\s*(?:\w+ \d{1,2}(?:st|nd|rd|th)?|\d{1,2}(?:st|nd|rd|th)? \w+),?\s*\d{4}\s*[:\-–—]", text)
    if not dl:
        dl = re.search(rf"(?m)^.{{0,60}}(?:{MONTHS})\s+\d{{1,2}},?\s+\d{{4}}\s*[:\-–—]", text)
    if not dl:
        return None
    body = text[dl.end():]
    body = re.split(r"(?im)^\s*(about [A-Z][\w .&]+|disclaimer|safe harbou?r|for (further|more) (information|details)|media contact|investor contact)", body)[0]
    if not title:
        before = [l.strip() for l in text[:dl.start()].splitlines() if l.strip()][-3:]
        title = " ".join(l for l in before if not re.match(r"(?i)press (note|release)|for immediate", l))[:200]
    lead = [s for s in sentences(body) if not re.match(r"[“\"]", s) and not re.search(r"\b(said|says|commented|added)\b", s)][:4]
    return (title, lead) if lead else None


# ------------------------------------------------------------------ news: the article itself, not only the headline
_bing_lock, _bing_last = threading.Lock(), [0.0]


def _words(s):
    return set(re.findall(r"[a-z0-9₹$]+", (s or "").lower())) - {"the", "a", "of", "to", "in", "for", "and", "on", "from", "with", "its", "by"}


def bing_lookup(title: str):
    """(teaser, publisher URL) of the same story from Bing News' public RSS feed, matched on the headline."""
    q = re.sub(r"\s+-\s+[^-]{2,60}$", "", title)[:180]
    with _bing_lock:
        wait = 1.5 - (time.time() - _bing_last[0])
        if wait > 0:
            time.sleep(wait)
        _bing_last[0] = time.time()
    try:
        r = requests.get("https://www.bing.com/news/search", params={"q": q, "format": "rss"},
                         headers={"User-Agent": UA_READER}, timeout=30)
    except Exception:
        return None
    if not r.ok:
        return None
    want = _words(q)
    best = None
    for it in re.findall(r"<item>(.*?)</item>", r.text, re.S):
        tt = htmllib.unescape(re.sub(r"<[^>]+>", "", (re.search(r"<title>(.*?)</title>", it, re.S) or [None, ""])[1]))
        have = _words(tt)
        score = len(want & have) / max(1, len(want))
        if score >= 0.6 and (not best or score > best[0]):
            d = htmllib.unescape(re.sub(r"<[^>]+>", "", (re.search(r"<description>(.*?)</description>", it, re.S) or [None, ""])[1]))
            link = htmllib.unescape((re.search(r"<link>(.*?)</link>", it, re.S) or [None, ""])[1])
            m = re.search(r"[?&]url=([^&]+)", link)
            best = (score, clean(d), urllib.parse.unquote(m.group(1)) if m else "")
    return best[1:] if best else None


def article_lines(url: str, n=4):
    """The story's own opening paragraphs from the publisher's page (no paywall / script workarounds: plain HTML only)."""
    try:
        r = requests.get(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "text/html"}, timeout=25)
    except Exception:
        return []
    if not r.ok or "html" not in r.headers.get("content-type", ""):
        return []
    s = r.text
    out = []
    m = re.search(r'<meta[^>]+(?:property|name)=["\'](?:og:description|description)["\'][^>]+content=["\']([^"\']{60,600})', s, re.I)
    if m:
        out.append(clean(htmllib.unescape(m.group(1))))
    for p in re.findall(r"<p[^>]*>(.*?)</p>", s, re.S | re.I):
        p = clean(htmllib.unescape(re.sub(r"<[^>]+>", "", p)))
        if len(p) >= 80 and not BOILER.search(p) and not re.search(r"(?i)subscribe|sign up|newsletter|cookie|all rights reserved|"
                                                                    r"download the app|follow us|also read|disclaimer|click here", p):
            out.append(p)
        if len(out) >= n + 2:
            break
    lines = []
    for l in out:
        l = re.sub(r"^(?:(?:save|print|comment|share|synopsis|listen to this article)\s*)+", "", l, flags=re.I).strip()
        w = l.split()
        if (len(w) < 12 or len(re.findall(r"[a-z][A-Z][a-z]", l)) >= 3                       # menus run together
                or sum(1 for x in w if x[:1].isupper()) / len(w) > 0.55                     # lists of section names
                or re.search(r"(?i)published on|last updated|\bby:|information contained in|does not constitute|"
                             r"copyright|terms of use|privacy policy|read more|trending|recommended|every care has been taken|"
                             r"as is\"|at your own risk|not (be )?liable|responsib(le|ility) for|^discussion\b|https?://", l)):
            continue
        if not any(l[:60] in x or x[:60] in l for x in lines):
            lines.append(l)
    return lines[:n]


def meeting_lines(text: str, n=4):
    """Rows of an analyst / investor meeting schedule (date, firm, type, venue, time), which key_lines drops as a table."""
    t = re.sub(r"[ \t]+", " ", text)
    m = re.search(r"(?is)\n[^\n]*\bdate\b[^\n]*\n(.*?)(?:\n\s*\n|\bthe above\b|\bduring\b|\bnote\b|\bplease\b|\bkindly\b|\bthis is\b|\byours\b)", t)
    if not m:
        return []
    body = " ".join(m.group(1).split())
    rows = re.split(r"(?:^|\s)(?=\d{1,3}\.?\s+\d{1,2}(?:st|nd|rd|th)?[-/ .][A-Za-z0-9])", body)
    rows = [re.sub(r"^\d{1,3}\.?\s+", "", r.strip()) for r in rows if re.search(r"\d", r) and len(r.strip()) > 8]
    return ["Meeting: " + r for r in rows[:n]]


def rbi_lines(url: str, n=5):
    """An RBI press release: its paragraphs, and table rows (e.g. auction results) as 'cell | cell' lines."""
    s = fetch(url).decode("utf-8", "replace")
    i = s.find('class="tablecontent1"')
    if i < 0:
        return []
    s = s[s.find(">", i) + 1:]
    j = s.find("Press Release:")
    s = s[:j] if j > 0 else s[:40000]
    s = re.sub(r"(?is)<(script|style).*?</\1>", " ", s)
    s = re.sub(r"(?i)</t[dh]>", " | ", s)
    s = re.sub(r"(?i)<br\s*/?>", " ", s)
    s = re.sub(r"(?i)</tr>|</p>|</li>|</h\d>", "\n", s)
    s = htmllib.unescape(re.sub(r"<[^>]+>", " ", s))
    out = []
    for l in s.splitlines():
        l = re.sub(r"\s+", " ", l).strip(" |")
        l = re.sub(r"\s*\|\s*(\|\s*)+", " | ", l)
        if len(l) >= 25 and not re.match(r"(?i)(ajit|puneet|yogesh|brij|shweta|chief general manager|general manager|deputy general)", l):
            out.append(l)
        if len(out) >= n:
            break
    return out


def summarise(item: dict, sec_ua: str = "") -> dict | None:
    url, src, sec = item.get("url") or "", item.get("source") or "", item.get("section") or "updates"
    title, detail = clean(item.get("title")), clean(item.get("detail"))
    tries = int(item.get("sum_tries") or 0)
    lines, amts, headline, para, value = [], [], title, "", None
    company = item.get("company") or item.get("symbol") or ""
    if src == "NSE" or src.startswith("BSE filing"):
        desc = re.sub(r"\s*\|?\s*SUBJECT:.*$", "", detail)
        desc = re.sub(r"^.*?has informed the Exchange (about|regarding|that)\s*", "", desc, flags=re.I)
        if desc and len(desc) > 25:
            lines.append(desc[0].upper() + desc[1:])
        is_doc = re.search(r"\.(pdf|xml)($|\?)|AnnPdfOpen", url, re.I)
        if is_doc:
            try:
                data = fetch(url)
            except Unreadable:
                if tries < 2:
                    raise
                data = b""
            if url.lower().split("?")[0].endswith(".xml"):
                f = xml_fields(data)
                o = order_summary(company, f) if any(k.startswith(("NameOfTheEntityToWhich", "AmountOfTheOrders", "SignificantTerms")) for k in f) else None
                if o:
                    headline, para, value = o
                else:                                          # any other structured disclosure: its readable fields
                    lines += xml_lines(f)
                    if lines and re.search(r"(?i)xbrl|^(actions?|disclosure|intimation|updates?)\b", title):
                        headline = lines[0].rstrip(".")[:150]
            elif data:
                text = pdf_text(data)
                if len(text.strip()) < 200 and tries < 2:
                    raise Unreadable("scanned or empty PDF")
                o = order_summary(company, pdf_order_fields(text)) if sec == "orders" else None
                pr = None if o else press_release(text)
                if o:
                    headline, para, value = o
                elif pr:
                    headline = pr[0] or headline
                    lines = pr[1] + lines[:0]
                else:
                    if re.search(r"(?i)investor meet|con\.? ?call|analyst", title):
                        lines += meeting_lines(text)
                    lines += key_lines(text, 4, skip=lines)
                    if not lines:                              # nothing readable: at least the letter's subject
                        m = re.search(r"(?im)^\s*sub(ject)?\s*[:.\-]\s*(.{20,200})$", text)
                        if m:
                            lines.append(m.group(2).strip())
                amts = amounts(text)
        amts = amts or amounts(detail)
        if not para and not lines and desc:
            lines = [desc]
    elif src == "SEC EDGAR":
        items = re.findall(r"\d\.\d\d", title + " " + detail)
        labels = [SEC_ITEM_TEXT[i] for i in dict.fromkeys(items) if i in SEC_ITEM_TEXT and i != "9.01"]
        if labels:
            headline = f"{item.get('company') or item.get('symbol')}: " + "; ".join(labels)
        try:
            docs = sec_docs(url, sec_ua) if sec_ua and url.endswith("-index.htm") else []
        except Exception:
            docs = []
        for typ, text in docs:
            if typ.startswith("EX-99"):
                first = next((l for l in text.splitlines() if 20 <= len(l) <= 160 and not BOILER.search(l)
                              and not re.match(r"(?i)exhibit|ex-99|press release|news release|for immediate|contacts?\b|media|"
                                               r"investor relations|source:|\(?nasdaq|\(?nyse", l)), "")
                if first:
                    headline = f"{item.get('symbol')}: {first}"
            body = re.sub(r"(?is)^.*?(item \d\.\d\d)", r"\1", text) if typ.startswith("8-K") else text
            lines += key_lines(body, 3, skip=lines)
            amts = amts or amounts(body)
            if len(lines) >= 3:
                break
        if labels:
            lines.insert(0, "Filed under: " + "; ".join(labels) + ".")
    else:                                                       # news: the publisher's teaser, then the article itself
        headline = re.sub(r"\s+-\s+[^-]{2,60}$", "", title) if src.startswith("Google News") else title
        if detail and detail.lower()[:60] != title.lower()[:60] and not re.match(r"(?i)reported by ", detail):
            lines.append(detail[:400])
        link = url if not re.search(r"news\.google\.com", url) else ""
        if src.startswith("Google News") or len(" ".join(lines)) < 160:
            b = bing_lookup(headline)
            if b:
                if (b[0] and not any(b[0][:50] in l for l in lines) and not b[0].startswith("http")
                        and len(_words(b[0]) & _words(headline)) >= 3):
                    lines.append(b[0])
                link = link or b[1]
        if link and "rbi.org.in" in link:
            try:
                lines += rbi_lines(link)
            except Unreadable:
                pass
        elif link and sec in ("orders", "mna", "results", "updates", "actions", "global", "macro"):
            for l in article_lines(link):
                if not any(l[:50] in x or x[:50] in l for x in lines) and headline[:50].lower() not in l.lower():
                    lines.append(l)
        if src.startswith("Google News") and not lines:
            m = re.match(r"(?i)reported by (.+?)\.?$", detail)
            lines.append(f"Headline only - {m.group(1) if m else 'the publisher'} carries the full story (link below).")
        amts = amounts(" ".join(lines + [headline]))
    if src in ("NSE", "SEC EDGAR") and amts and not para and sec in ("orders", "mna"):
        hit = next((l for l in lines if any(a in l for a in amts)), "")
        if hit:
            m = re.search(r"[^.:;]*(" + "|".join(re.escape(a) for a in amts) + r")[^.;]*", hit)
            h = (m.group(0) if m else hit).strip(" .…")
            headline = h if len(h) <= 150 else h[:147].rsplit(" ", 1)[0] + "…"
    lines = [(lambda l: l if len(l) <= 260 else l[:257].rsplit(" ", 1)[0] + "…")(re.sub(r"\s+", " ", l).strip())
             for l in lines if l and len(l.strip()) >= 25]
    lines = list(dict.fromkeys(lines))[:5]
    if para:
        lines = [para[:1400]]
        amts = []
    if amts and sec in ("orders", "mna", "results", "updates"):
        lines.append("Amounts mentioned: " + ", ".join(amts) + ".")
    imp = BASE_IMP.get(sec, 2)
    if sec in ("orders", "mna") and crore_value(amts) >= 500:
        imp += 1
    if value:
        imp = 3 if value < 100e7 else 4 if value < 1000e7 else 5
    if re.search(r"newspaper|trading window|certificate|duplicate|loss of share|intimation of (closure|record)", title, re.I):
        imp = 1
    return {"headline": headline[:160], "summary": "\n".join(lines)[:1500], "section": sec,
            "importance": max(1, min(5, imp)), "company": item.get("company") or ""}


# ------------------------------------------------------------------ company events (sector pages): rules, no AI
# Precision over recall: an item is tagged only when its title / headline / opening says so plainly.
EVENT_RULES = [
    ("launch", "Product launch", re.compile(
        r"\b(launch(es|ed|ing)?|unveil(s|ed|ing)?|roll(s|ed)? out|introduc(es|ed|ing) (a |an |its |the )?new|new product|"
        r"commercial(ly)? launch|debut(s|ed)?)\b", re.I),
     re.compile(r"\b(buy-?back|IPO|QIP|OFS|offer for sale|rights issue|NCD|debenture|bond|ESOP|ESOS|warrant|share issue|"
                r"launch(ed)? (of )?(the )?(issue|offer)|investigation|probe|attack|missile|satellite)\b", re.I)),
    ("market", "New market / exports", re.compile(
        r"\b(export (order|contract)s?|enter(s|ed|ing)? (the |into )?[\w\-& ]{0,30}markets?|forays? into|foray(s|ed)? into|"
        r"new (geograph(y|ies)|markets?|territor(y|ies))|international (expansion|foray)|overseas (order|market|expansion)|"
        r"first (export|order|shipment)|(sets? up|incorporat(es|ed|ion of)) (a )?(wholly[- ]owned )?(step[- ]down )?subsidiary in)\b", re.I),
     re.compile(r"\b(stock market|share market|capital market|markets? (regulator|cap|value|share price)|market cap|bear market|"
                r"bull market|primary market|debt market|money market|market maker)\b", re.I)),
    ("capacity", "Capacity / new plant", re.compile(
        r"\b(capacity (expansion|addition|enhancement|increase)|expan(d|ds|ded|ding|sion of) (its |the )?(manufacturing )?"
        r"(capacity|plant|facility|unit)|commission(s|ed|ing)? (of )?(the |a |its )?(new |additional )?(plant|unit|line|facility|"
        r"capacity|kiln|furnace)|commencement of commercial (production|operations)|commercial (production|operations?) (at|of|from)|"
        r"new (plant|facility|factory|manufacturing (unit|facility))|greenfield|brownfield|capex (of|plan))\b", re.I),
     re.compile(r"\b(temporary (shutdown|suspension)|shut ?down|fire|accident)\b", re.I)),
    ("approval", "Regulatory approval", re.compile(
        r"\b(US ?FDA|USFDA|EIR|ANDA|NDA approval|EU[- ]?GMP|WHO[- ]?GMP|DCGI|CDSCO|EMA|MHRA|PMDA|ANVISA|Health Canada|"
        r"marketing authori[sz]ation|tentative approval|final approval|BIS (licen[cs]e|certification)|"
        r"(approval|licen[cs]e|nod) from (the )?(US ?FDA|FDA|EMA|MHRA|RBI|IRDAI|DGCA|PFRDA|NHB|TRAI|PNGRB|CERC|DCGI|CDSCO))\b", re.I),
     re.compile(r"\b(warning letter|import alert|form 483|observations?|OAI|rejected|refus(al|ed)|complete response letter)\b", re.I)),
]
EVENT_RULES.append(("mna", "Acquisition / M&A / JV", re.compile(
        r"\b(acqui(re|res|red|ring|sition)s?|merger|amalgamation|demerger|scheme of arrangement|joint venture|\bJV\b|"
        r"in partnership with|consortium|join(s|ed)? [\w ,&.\-]{0,60}\bin (a |an )?(landmark |strategic |historic )?(agreement|partnership|venture)|strategic (partnership|alliance)|stake (purchase|acquisition)|(buy|buys|bought|picks? up) (a )?[\d.]+% stake|"
        r"(signs?|signed|executes?|executed) (a |an )?(definitive |binding )?(agreement|contract) (with|to acquire))\b", re.I),
     re.compile(r"\b(takeover regulations|SAST|regulation (29|31)|pledge|encumbrance|creeping|disclosure of shareholding|"
                r"buy-?back|acquisition of shares by (promoter|director)|ESOP|loan agreement|credit agreement|lease agreement|land|plot|premises|office space|property)\b", re.I)))
# opening phrases of covering letters, dropped so the release's own title is what the rules read
EVENT_BOILER = re.compile(r"^(please find (enclosed|attached)|we (are )?(enclos(e|ing)|attach(ing)?|submit(ting)?)|encl(osure)?s?[:.]|"
                          r"website[:.]|(a |the )?(press|media) release|in continuation|pursuant to|this is to inform|further to|with reference to|ref[:.])[^.:]*?"
                          r"(titled|captioned|regarding|on|:)\s*", re.I)
EVENT_SECTION = {"orders": ("order", "Order win"), "mna": ("mna", "Acquisition / M&A")}
EVENT_NOT_ORDER = re.compile(r"action\(s\)|orders? passed|penalt|court|tribunal|demand|show cause|GST|tax|arbitra|insolvency", re.I)
EVENT_NOT_MNA = re.compile(r"takeover regulations|SAST|regulation (29|31)|pledge|encumbrance|creeping|disclosure of shareholding", re.I)
# US: an 8-K "material agreement" is mostly a loan, notes or a merger; an order win only when it names one
EVENT_US_ORDER = re.compile(r"\border|contract|award|letter of (intent|acceptance)|\bwins?\b|\bwon\b|work order|purchase order", re.I)
EVENT_US_NOT_ORDER = re.compile(r"credit agreement|credit facility|loan|debt|notes? due|indenture|revolving|refinanc|term facility|underwrit|"
                                r"tender offer|tendered|employment|severance|compensation|lease|merger|acquisition|acquire|registration rights|amendment", re.I)
EVENT_NAMES = dict([(k, n) for k, n, *_ in EVENT_RULES] + list(EVENT_SECTION.values()))


def event_tags(section: str, title: str, headline: str = "", summary: str = "", importance: int = 3, market: str = "IN") -> list[str]:
    """The company events an item reports: order, mna (from its section), launch, market, capacity, approval."""
    if importance is not None and int(importance or 0) <= 1:
        return []
    head = f"{title or ''} {headline or ''}"
    out = []
    sm = re.sub(r"\s+", " ", (summary or "")).strip()
    for _ in range(2):                                   # covering-letter openings: read what the release is titled
        sm = EVENT_BOILER.sub("", sm, count=1).lstrip("\"'“”‘’ ")
    first = re.split(r"(?<=[.!?])\s", sm, maxsplit=1)[0][:260]      # the summary's opening sentence only
    if section == "orders" and not EVENT_NOT_ORDER.search(head):
        us = f"{headline or ''} {first}"
        if market != "US" or (EVENT_US_ORDER.search(us) and not EVENT_US_NOT_ORDER.search(us)):
            out.append("order")
    if section == "mna" and not EVENT_NOT_MNA.search(head):
        out.append("mna")
    if section in ("macro",):
        return out
    text = f"{head} {first}"
    for key, _, yes, no in EVENT_RULES:
        m = yes.search(text)
        if m and not no.search(text) and key not in out and not (key == "mna" and (section in ("orders", "concalls")
                                                                               or EVENT_NOT_MNA.search(head) or re.search(r"clarification", head, re.I))):
            out.append(key)
    return out
