"""Company notes from the company's own filings, by fixed rules (no AI, no cost): what it does, its products and where
they are used, its plants / sites / footprint and capacities, upcoming projects and its outlook.

  India  the latest annual report (About / Company overview, MD&A outlook, the plant list the corporate-governance
         report must carry) and the latest investor presentation (capacities, utilisation, projects)
  US     the latest 10-K: Item 1 Business (what it does, products, customers), Item 2 Properties (sites),
         Item 7 MD&A (outlook, capital spending)

Every line is a sentence or list item taken from those documents, with the document it came from; nothing is
written by a model and nothing is copied from a data vendor's own notes.

  python tools/company_notes.py --market in --shard 1/4 --minutes 320     (weekly job: build / refresh notes into D1)
  python tools/company_notes.py --market us --only MU,AAPL --dry          (print, do not store)

A company's note is rebuilt only when it has filed a newer document (annual report, presentation, call transcript or
10-K) than the one its note was built from; the largest companies go first, and a run that reaches its time limit
stops cleanly - the next run carries on.
"""
from __future__ import annotations

import re

# ------------------------------------------------------------------ text clean-up
RUNNING_HEAD = re.compile(r"(?i)(annual report\s*\d{4}|integrated report|statutory reports?|corporate overview|financial statements|"
                          r"notice\s*$|^\s*\d{1,3}\s*$)")
CUT_AT = re.compile(r"(?im)^\s*(independent auditor'?s'? report|standalone financial statements|notes to the (standalone |consolidated )?"
                    r"financial statements|consolidated financial statements)\b")

def narrative(t: str) -> str:
    """The annual report's business part: everything before the auditor's report and the financial statements (the plant
    list is read from the whole text separately)."""
    m = [x.start() for x in CUT_AT.finditer(t) if x.start() > len(t) * 0.25]
    return t[:m[0]] if m else t


def clean_text(t: str) -> str:
    t = re.sub(r"(?<=[A-Za-z])\ufffd(?=[a-z])", "'", t).replace("\ufffd", "-")
    t = "\n".join(ln for ln in t.split("\n") if not (len(ln.strip()) < 90 and RUNNING_HEAD.search(ln)))
    t = t.replace("\u00ad", "").replace("\uf0b7", "•").replace("\uf0a7", "•").replace("\u2022", "•")
    t = re.sub(r"(\w) -\n(\w)", r"\1\2", t)            # "Jamshed -\npur" (a word broken across lines)
    t = re.sub(r"(\w)-\n(\w)", r"\1\2", t)
    t = re.sub(r"[ \t]+", " ", t)
    return t


def paragraphs(t: str) -> list[str]:
    """Lines joined into paragraphs: a line that does not end a sentence continues on the next one."""
    out, cur = [], ""
    for ln in t.split("\n"):
        s = ln.strip()
        if not s or s == "\f":
            if cur:
                out.append(cur); cur = ""
            continue
        if len(s) < 60 and not re.search(r"[.,;:]$", s) and (HEAD_ANY.search(s) or (s.isupper() and len(s) > 5)):
            if cur:
                out.append(cur)
            out.append(s); cur = ""                  # a heading stands alone
            continue
        if s.startswith("•") or re.match(r"^(\d{1,2}|[a-z]|[ivx]{1,4})[.)]\s", s):
            if cur:
                out.append(cur)
            cur = s
            continue
        cur = f"{cur} {s}" if cur else s
        if re.search(r"[.!?:]$", s) and len(cur) > 60:
            out.append(cur); cur = ""
    if cur:
        out.append(cur)
    return [re.sub(r"\s+", " ", p).strip() for p in out]


ABBR = r"(?<!\bNo\.)(?<!\bRs\.)(?<!\bInc\.)(?<!\bLtd\.)(?<!\bCo\.)(?<!\bvs\.)(?<!\bMr\.)(?<!\bMs\.)(?<!\bDr\.)(?<!\bSt\.)" \
       r"(?<!\bapprox\.)(?<!\bviz\.)(?<!\bi\.e\.)(?<!\be\.g\.)(?<!\bU\.S\.)(?<!\bNos\.)(?<!\bPvt\.)(?<!\bSr\.)"
def sentences(p: str) -> list[str]:
    return [s.strip() for s in re.split(ABBR + r"(?<=[.!?])\s+(?=[A-Z0-9“\"(•₹`])", p) if s.strip()]


def tidy(s: str, n: int = 320) -> str:
    s = re.sub(r"\s+", " ", s).strip(" •-–\u2013")
    s = re.sub(r"\s+([,.;:])", r"\1", s)
    if len(s) > n:
        s = s[:n].rsplit(" ", 1)[0] + "…"
    return s


def good_sentence(s: str) -> bool:
    if not re.match(r"^[\"“(•₹`]?\s*[A-Z0-9₹]", s):                # a fragment cut from the middle of a sentence
        return False
    if s.count("Limited") + s.count("Bank") >= 4:                     # a list of bankers / group companies
        return False
    words = re.findall(r"[A-Za-z]{2,}", s)
    if len(words) < 6 or len(s) > 600:
        return False
    if sum(c.isdigit() for c in s) > len(s) * 0.3 or s.count("%") > 3:      # a table row, not a sentence
        return False
    if re.search(r"(?i)forward[- ]looking statements?|safe harbo|disclaimer|this presentation|not an offer|"
                 r"page \d|www\.|https?:|\.aspx|@|cin:|regd\. office|registered office|isin", s):
        return False
    if GOVERNANCE.search(s):                                  # board, legal and accounting text, not the business
        return False
    return True


# ------------------------------------------------------------------ sections
HEAD_ABOUT = re.compile(r"(?i)^(about (the )?(company|us)|company (overview|profile)|corporate (overview|profile)|who we are|"
                        r"our company|business overview|overview of the company)\b")
HEAD_OUTLOOK = re.compile(r"(?i)^((future |business |company )?outlook\b|way forward|the road ahead|looking ahead|"
                          r"outlook for|strategy (and|&) outlook)")
GOVERNANCE = re.compile(r"(?i)\b(commission (to|of|paid)|remuneration|sitting fees?|section \d+|companies act|regulation \d+|"
                        r"shareholders?|board of directors|committee|annual general meeting|\bAGM\b|pursuant|insolvency|"
                        r"auditor|related part|corporate guarantee|guarantee (against|given)|loans? or advances|"
                        r"independent directors?|key managerial|ind as|in inr lakhs|unless otherwise stated|"
                        r"dividend|statutory|secretarial|whistle|vigil|csr (committee|policy)|nomination|tribunal|"
                        r"amalgamation|scheme of arrangement|wholly[- ]owned|step[- ]down|holding company|particulars|"
                        r"corporate governance|not to scale|insolvency|energy conservation|conservation of energy|"
                        r"technology absorption|foreign exchange earnings|sexual harassment|posh|she-box|complaints|"
                        r"preferential (allotment|issue)|allot(ment)?|warrants|registrar|code of conduct|ethical|"
                        r"stakeholders?|restate(d|ment)|erroneous|accounting entries|sebi|regulations,? 20\d\d|"
                        r"act,? 20\d\d|grievance|redressal|disclosure|compliance|listing|depositor(y|ies)|"
                        r"credit rating|rating agency|book closure|record date|e-voting|postal ballot|board|esop|"
                        r"stock options?|iepf|unclaimed|website|accessed at|following link|risk management (policy|"
                        r"committee|framework)|approval (of|for) (financial statements?|appointment)|in-principle|"
                        r"reserves?|appropriation|great place to work|esg|sustainability|scope [123]|emissions|"
                        r"csr|philosophy|succession|talent)\b")
HEAD_STOP = re.compile(r"(?i)^(risks?( and| &)? concerns|threats|internal control|human resource|financial performance|"
                       r"opportunities and threats|segment|cautionary|discussion on financial)")

HEAD_ANY = re.compile(HEAD_ABOUT.pattern + "|" + HEAD_OUTLOOK.pattern[4:] + "|" + HEAD_STOP.pattern[4:] +
                      r"|^(our products|products?( and| &) services|product portfolio|our presence|plant locations?)")

def after_heading(paras: list[str], rx, max_sent: int, skip_generic=False) -> list[list[str]]:
    """For each paragraph that is a matching heading, the sentences of the prose that follows it."""
    found = []
    for i, p in enumerate(paras):
        head = p if len(p) < 70 else p[:70]
        if not rx.search(head) or (len(p) > 70 and not rx.search(p.split(".")[0][:60])):
            continue
        body = p[len(rx.search(p).group(0)):].strip(" :-–") if len(p) > 70 else ""
        sents = [s for s in sentences(body) if good_sentence(s)] if body else []
        for q in paras[i + 1:i + 25]:
            if len(sents) >= max_sent or (len(q) < 70 and HEAD_STOP.search(q)):
                break
            sents += [s for s in sentences(q) if good_sentence(s)]
        if sents:
            found.append(sents[:max_sent])
    return found


def best_block(blocks: list[list[str]], name_words: list[str]) -> list[str]:
    """The block that talks most about this company (its name, 'we', 'the Company')."""
    def score(b):
        t = " ".join(b).lower()
        return (sum(t.count(w) for w in name_words) * 3 + t.count(" we ") + t.count(" our ") + t.count("the company")
                + min(len(t), 900) / 300)
    return max(blocks, key=score) if blocks else []


RX = {
    "products": re.compile(r"(?i)\b(products? (such as|include|including|like|range|portfolio|basket|offerings?)|"
                           r"product (portfolio|range|basket|mix)|(our|its|the company's) (products|offerings|brands|portfolio)|"
                           r"(we|company) (manufactures?|makes|produces|offers|provides|sells|supplies|markets)|"
                           r"range of|portfolio (of|includes)|(we|company) (is|are) (engaged|a manufacturer|a leading))\b"),
    "uses": re.compile(r"(?i)\b(used (in|for|by|across)|applications? (in|across|such|including|like)|end[- ]use|"
                       r"end[- ]user|caters? to|catering to|serv(es|ing) "
                       r"(customers|clients|the)|customers (include|such as|across)|industries such as|sectors such as|"
                       r"supplies? to|OEMs?|exports? to)\b"),
    "capacity": re.compile(r"(?i)\b(capacity|capacities|installed|nameplate|utili[sz]ation)\b"),
    "unit": re.compile(r"(?i)\d[\d,.]*\s*(lakh |million |mn |crore |k )?(mt|mtpa|tpa|tpd|tonnes?|tons?|mw|gw|mwp|kl|klpd|"
                       r"units?|sq\.? ?ft|square feet|beds|rooms|branches|stores|outlets|plants?|kms?|vehicles|pieces|"
                       r"pcs|million units|wafers|barrels)\b"),
    "project": re.compile(r"(?i)\b(greenfield|brownfield|new (plant|facility|unit|line)|under construction|commission(ing|ed)?|"
                          r"capex|capital expenditure|expansion|upcoming|proposed|expected to (be|start|commence)|"
                          r"setting up|set up a|ramp[- ]up|pipeline|planned|investment of)\b"),
    "footprint": re.compile(r"(?i)\b\d[\d,]*\s+(branches|districts|states|countries|stores|outlets|offices|hospitals|"
                            r"plants|manufacturing (facilities|units|sites)|warehouses|distribution centers|employees|"
                            r"dealers|distributors|customers)\b"),
}


def pick(paras: list[str], must, also=None, n=6, prefer_numbers=False, name_words=()) -> list[str]:
    seen, out = set(), []
    cand = []
    for i, p in enumerate(paras):
        for s in sentences(p):
            if not good_sentence(s) or not must.search(s) or (also is not None and not also.search(s)):
                continue
            key = re.sub(r"[^a-z]", "", s.lower())[:80]
            if key in seen:
                continue
            seen.add(key)
            t = s.lower()
            sc = (2 if prefer_numbers and re.search(r"\d", s) else 0) + (1 if re.search(r"\b(we|our|the company)\b", t) else 0) \
                + sum(2 for w in name_words if w in t) - (2 if re.search(r"(?i)industry|market size|globally|economy|gdp", s) else 0) \
                - i / max(len(paras), 1)                                    # earlier in the document is better
            cand.append((sc, i, tidy(s)))
    for sc, i, s in sorted(cand, key=lambda x: -x[0])[:n]:
        out.append((i, s))
    return [s for i, s in sorted(out)]


def plant_list(text: str) -> list[str]:
    """The 'Plant locations' list of the corporate-governance report (SEBI listing rules make companies give it)."""
    best = []
    for m in re.finditer(r"(?is)plant\s+locations?\s*:?(.{0,3000}?)(?=\n\s*\(?[a-z]\)\s|address for correspondence|"
                         r"credit rating|\n\s*\d{1,2}\.\s+[A-Z][a-z]+ [a-z]+ [a-z]+:)", text):
        body = re.sub(r"\s+", " ", m.group(1))
        items = re.split(r"\s(?=\d{1,2}\.\s|[ivx]{1,4}\)\s|•)", " " + body)
        out = [tidy(re.sub(r"^(\d{1,2}\.|[ivx]{1,4}\)|•)\s*", "", x), 200) for x in items]
        out = [x for x in out if len(x) > 12 and re.search(r"[A-Za-z]{4}", x) and re.search(r"(?i)\d{6}|\d{3} ?\d{3}|plot|road|"
               r"industrial|village|district|state|pradesh|gujarat|maharashtra|tamil|karnataka|bengal|jharkhand|haryana", x)]
        if len(out) > len(best):
            best = out
    return best[:20]


def capacity_lines(text: str, n=8) -> list[str]:
    """Lines that give a capacity with a number and unit (tables included: 'Total Capacity 3,95,800')."""
    out, seen = [], set()
    for ln in text.split("\n"):
        s = tidy(ln, 240)
        if len(s) < 12 or not RX["capacity"].search(s) or not re.search(r"\d", s):
            continue
        if not (RX["unit"].search(s) or re.search(r"(?i)total capacity|capacity of", s)):
            continue
        k = re.sub(r"[^a-z0-9]", "", s.lower())[:60]
        if k in seen:
            continue
        seen.add(k); out.append(s)
    return out[:n]


def notes_from_texts(docs: dict[str, str], name: str) -> dict:
    """docs: {'ar': annual report text, 'ppt': investor presentation text} -> the note's sections (India)."""
    name_words = [w.lower() for w in re.findall(r"[A-Za-z]{4,}", name) if w.lower() not in ("limited", "india", "industries", "company")][:2]
    raw_ar = docs.get("ar") or ""
    T = {k: clean_text(narrative(v) if k == "ar" else v) for k, v in docs.items() if v}
    P = {k: paragraphs(v) for k, v in T.items()}
    ar, ppt = P.get("ar", []), P.get("ppt", [])
    about = best_block(after_heading(ar, HEAD_ABOUT, 4) + after_heading(ppt, HEAD_ABOUT, 4), name_words)
    outlook = best_block(after_heading(ar, HEAD_OUTLOOK, 5), name_words)
    note = {
        "about": about,
        "products": pick(ppt + ar, RX["products"], n=6, name_words=name_words),
        "uses": pick(ppt + ar, RX["uses"], n=5, name_words=name_words),
        "footprint": pick(ppt + ar, RX["footprint"], n=4, prefer_numbers=True, name_words=name_words),
        "plants": plant_list(clean_text(raw_ar)),
        "capacity": capacity_lines(T.get("ppt", "")) or capacity_lines(T.get("ar", "")),
        "projects": pick(ppt + ar, RX["project"], also=re.compile(r"(?i)\b(plant|facility|line|capacity|unit|project|capex|"
                         r"greenfield|brownfield|expansion|branches|stores)\b"), n=6,
                         prefer_numbers=True, name_words=name_words),
        "outlook": outlook,
    }
    return note


# ------------------------------------------------------------------ US: the latest 10-K
def html_to_text(h: str) -> str:
    import html as H
    h = re.sub(r"(?is)<(script|style|ix:header)[^>]*>.*?</\1>", " ", h)
    h = re.sub(r"(?i)<(br|/p|/div|/tr|/li|/h\d|/table)[^>]*>", "\n", h)
    h = re.sub(r"(?i)</t[dh]>", " ", h)
    t = H.unescape(re.sub(r"<[^>]+>", " ", h)).replace("\xa0", " ")
    return "\n".join(re.sub(r"[ \t]+", " ", ln).strip() for ln in t.split("\n"))


def tenk_items(text: str) -> dict:
    """{'1': Business, '1A': Risk factors, '2': Properties, '7': MD&A} - the body, not the table of contents (the last
    heading of each item that is followed by real text)."""
    heads = [(m.start(), m.group(1).upper()) for m in re.finditer(r"(?im)^\s*item\s*(1A|1B|1C|1|2|3|7A|7|8)\s*[.:\-–—]?\s*\S", text)]
    out = {}
    for k in ("1", "1A", "2", "7"):
        best = ""
        for i, (pos, key) in enumerate(heads):
            if key != k:
                continue
            end = heads[i + 1][0] if i + 1 < len(heads) else len(text)
            if end - pos > len(best):
                best = text[pos:end]
        out[k] = best
    return out


def notes_from_10k(html: str, name: str) -> dict:
    name_words = [w.lower() for w in re.findall(r"[A-Za-z]{4,}", name) if w.lower() not in ("corporation", "company", "holdings", "group")][:2]
    I = tenk_items(html_to_text(html))
    P = {k: paragraphs(clean_text(v)) for k, v in I.items()}
    b, props, mda = P["1"], P["2"], P["7"]
    about = [s for p in b[1:8] for s in sentences(p) if good_sentence(s)][:4]
    outlook_rx = re.compile(r"(?i)\b(we (expect|anticipate|plan|intend|believe .* (will|to))|outlook|going forward|"
                            r"in (fiscal )?20\d\d,? we)\b")
    return {
        "about": about,
        "products": pick(b, RX["products"], n=6, name_words=name_words),
        "uses": pick(b, RX["uses"], n=5, name_words=name_words),
        "footprint": pick(b + props, RX["footprint"], n=4, prefer_numbers=True, name_words=name_words),
        "plants": [tidy(s, 260) for p in props for s in sentences(p) if good_sentence(s)][:8],
        "capacity": pick(b + mda + props, RX["capacity"], also=re.compile(r"\d"), n=5, name_words=name_words),
        "projects": pick(mda + b, RX["project"], also=re.compile(r"(?i)\b(fab|plant|facility|line|capacity|project|"
                         r"capital expenditures?|construction|expansion)\b"), n=6, prefer_numbers=True, name_words=name_words),
        "outlook": pick(mda, outlook_rx, n=5, name_words=name_words),
    }


# ================================================================== detailed notes (v2)
# Each section: (key, title, heading rule, sentence rule, how many lines). A section is filled first from the text under
# a matching heading of the document (in the document's order), then from matching sentences anywhere. A sentence is
# used once, in the first section that takes it. Every line keeps the document it came from.
_I = re.IGNORECASE
SECTIONS = [
    ("overview", "Business overview",
     r"^(about (the )?(company|us)|company (overview|profile)|corporate (overview|profile)|who we are|business overview|"
     r"overview|introduction|our company|at a glance)\b", None, 10),
    ("history", "History and milestones", r"^(history|milestones|our journey|journey|evolution|key milestones)\b",
     r"\b(incorporated|founded|established|commenced (operations|production)|began|started operations|listed on|"
     r"acquired|acquisition of|merged|amalgamat)\b[^.]{0,120}\b(19|20)\d\d\b|\b(in|since) (19|20)\d\d\b[^.]{0,80}\b("
     r"incorporated|founded|established|acquired|commenced|listed|set up)\b", 8),
    ("segments", "Business segments and revenue mix",
     r"^(business )?segments?|^(our )?(businesses|business (units|verticals|divisions|segments))|^revenue (mix|break)|^segment",
     r"\b(segments?|verticals?|divisions?|business units?)\b|revenue (mix|share|contribution|split)|\d+(\.\d+)?\s?% of "
     r"(total |our |consolidated )?(revenue|sales|turnover|income)|contribut(ed|es|ing) (about |around |nearly )?\d", 12),
    ("products", "Products and services",
     r"^(our )?(products?|product (portfolio|range|basket|offerings)|offerings|brands|services|solutions|loan products|"
     r"therapeutic|portfolio)\b",
     RX["products"].pattern[4:], 16),
    ("uses", "Applications, end markets and customers",
     r"^(our )?(customers?|clients|end[- ]markets?|end[- ]user|applications|industries (we )?serve|sectors (we )?serve|"
     r"markets (we )?serve|customer base)\b",
     RX["uses"].pattern[4:] + r"|top (\d+|ten|five) customers|largest customers?|customer concentration|"
                               r"\d+(\.\d+)?\s?% of (our )?(net )?(revenue|sales) (came |was )?from", 14),
    ("geography", "Geographic presence, distribution and exports",
     r"^(geograph|global (presence|footprint)|international|exports?|our presence|footprint|distribution|sales and marketing|"
     r"marketing|network)",
     r"\b(exports?|export markets|countries|overseas|international (business|markets|sales)|domestic market|"
     r"north america|europe|asia|branches|states and union|districts|dealers|distributors|retail (outlets|touch ?points)|"
     r"distribution network|channel partners)\b", 12),
    ("plants", "Plants, sites and facilities",
     r"^(properties|manufacturing (facilities|footprint|units|plants|capabilities)|our (plants|facilities|manufacturing)|"
     r"plants|facilities|infrastructure|item 2)",
     r"\b(plant|facility|facilities|factory|factories|fab|campus|warehouse|distribution center|square feet|sq\.? ?ft|acres)\b"
     r"[^.]{0,160}\b(located|at|in)\b", 14),
    ("capacity", "Capacities and utilisation", r"^(capacity|capacities|installed capacity|capacity utili[sz]ation)",
     r"\b(capacity|capacities|utili[sz]ation|installed|nameplate|debottleneck)\b", 14),
    ("rawmat", "Raw materials and supply chain",
     r"^(raw materials?|sourcing|supply chain|suppliers|procurement|materials and supplies|key inputs)",
     r"\b(raw materials?|steel|aluminium|aluminum|copper|crude|coal|iron ore|scrap|polymers?|resins?|API|key inputs?|"
     r"input costs?|procure(ment|d)?|suppliers?|sourcing|single[- ]source)\b", 10),
    ("tech", "Technology, R&D, approvals and certifications",
     r"^(research|r&d|research and development|technology|innovation|intellectual property|patents|quality|"
     r"certifications?|regulatory approvals|digital)",
     r"\b(R&D|research and development|patents?|USFDA|US FDA|approvals?|ANDAs?|DMFs?|certifi(ed|cation)s?|ISO ?\d+|IATF|"
     r"AS ?9100|NABL|accredit|in-house design|technology partner|digital)\b", 12),
    ("position", "Market position and competition",
     r"^(competition|competitive (landscape|position|strengths|advantages)|our (competitive )?strengths|market position|"
     r"industry structure|key strengths)",
     r"\b(market share|largest|market leader|leading (player|manufacturer|supplier|company|provider)|ranked|ranks|"
     r"competitors?|competition|compete|only (company|player|manufacturer)|second[- ]largest|top \d+|pioneer)\b", 12),
    ("orders", "Order book and pipeline", r"^(order ?book|orders|pipeline|backlog)",
     r"\b(order ?book|order inflows?|orders? (worth|of|from|received|valued)|new orders|order wins|won (an |a )?orders?|"
     r"pipeline|backlog|RFQs?|nominations?|business wins)\b", 10),
    ("projects", "Upcoming projects, expansion and capex",
     r"^(capex|capital expenditure|expansion|projects|growth projects|capacity expansion|upcoming)",
     RX["project"].pattern[4:], 14),
    ("strategy", "Strategy and priorities",
     r"^(strategy|our strategy|strategic (priorities|pillars|focus)|growth (drivers|strategy)|focus areas|vision|"
     r"way forward|key priorities)",
     r"\b(strateg(y|ic)|focus (on|areas?)|we (aim|intend|plan|will continue)|going forward|vision|roadmap|"
     r"diversif(y|ication)|priorit(y|ies|ise|ize))\b", 12),
    ("guidance", "Management commentary and guidance (latest earnings call)", None,
     r"\b(guidance|guided|we expect|expected to|we are targeting|target(ing)?|by FY ?\d\d|FY ?2\d|next (year|quarter|"
     r"financial year)|going forward|run[- ]rate|margins? (of|at|to|in the range)|growth of \d|grow (by|at) \d|"
     r"double[- ]digit|ramp[- ]up|visibility|order ?book|capacity utili[sz]ation)\b", 18),
    ("outlook", "Outlook", r"^((future |business |company )?outlook|way forward|the road ahead|looking ahead|outlook for)",
     r"\b(outlook|we (expect|anticipate|believe)|expected to|going forward|in the (coming|next) (years?|quarters?))\b", 10),
    ("risks", "Key risks", r"^(risks?( and| &)? concerns|risk factors|threats|key risks|risk management|item 1a)",
     r"\b(risks?|threats?|volatility|dependence on|concentration|slowdown|uncertaint(y|ies)|adverse(ly)?|could harm|"
     r"may (adversely|negatively))\b", 10),
    ("people", "People and organisation", r"^(human (capital|resources)|our people|employees|workforce)",
     r"\b\d[\d,]*\+? (employees|people|workforce|engineers|scientists|team members|full-time)\b|\bheadquarter", 5),
]
SEC_HEAD = [(k, re.compile(h, _I) if h else None) for k, t, h, s, n in SECTIONS]
SEC_SENT = {k: re.compile(s, _I) if s else None for k, t, h, s, n in SECTIONS}
HEAD_ANY = re.compile("|".join(f"(?:{h})" for k, t, h, s, n in SECTIONS if h) + "|" + HEAD_STOP.pattern[4:] +
                      r"|^(plant locations?)", _I)


def is_heading(p: str) -> bool:
    return len(p) < 70 and not re.search(r"[.,;:?]$", p) and len(re.findall(r"[A-Za-z]{2,}", p)) <= 9


def transcript_text(t: str) -> str:
    """An earnings-call transcript reduced to what the management says. Speakers are the 'Name:' labels; the management
    are the few speakers who do most of the talking (each analyst asks a question or two), never the moderator.
    Questions, greetings and the call's housekeeping are dropped; speaker names removed."""
    turns, who = [], None
    text = re.sub(r"(?m)^\s*([A-Z][A-Za-z.\- ]{2,40}):", lambda m: "\n@@" + m.group(1) + "::", clean_text(t))
    for chunk in text.split("\n@@"):
        m = re.match(r"^([A-Z][A-Za-z.\- ]{2,40})::(.*)$", chunk, re.S)
        if m:
            who, body = m.group(1).strip(), m.group(2)
        else:
            body = chunk
        turns.append((who, re.sub(r"\s+", " ", body)))
    words = {}
    for w, b in turns:
        if w and not re.search(r"(?i)moderator|operator", w):
            words[w] = words.get(w, 0) + len(b.split())
    total = sum(words.values()) or 1
    mgmt = {w for w, n in words.items() if n / total >= 0.08}
    out = []
    for w, b in turns:
        if w not in mgmt:
            continue
        for s in sentences(b):
            if s.endswith("?") or CALL_NOISE.search(s):
                continue
            s = re.sub(r"^((so|and|but|now|also|okay|yes|no|well|sir|actually|basically|i think)[, ]+)+", "", s, flags=re.I).strip()
            if len(s) > 20:
                out.append(s[0].upper() + s[1:])
    return "\n".join(out)


CALL_NOISE = re.compile(r"(?i)^(thank|good (morning|afternoon|evening)|hi\b|hello|yes\W*$|sure|okay\W*$|next question|"
                        r"ladies and gentlemen|may i)|welcome|conference call|participants|hand (it )?over|opening remarks|"
                        r"\bquestion\b|\byou (had|have|guided|mentioned|said|told)|\bsir\b|i (think|would) (like to )?(answer|add)|"
                        r"\btranscript\b|webcast|safe harbo|forward-looking")


def own(s, name_words):
    low = s.lower()
    return bool(OWN.search(s)) or any(w in low for w in name_words)


def build_note(docs: list[tuple[str, list[str]]], name: str, extra: dict | None = None) -> dict:
    """docs: [(source label, paragraphs)] in order of preference -> {section key: [(text, source)]}."""
    name_words = [w.lower() for w in re.findall(r"[A-Za-z]{4,}", name)
                  if w.lower() not in ("limited", "india", "industries", "company", "corporation", "holdings", "group")][:2]
    used, note = set(), {k: [] for k, *_ in SECTIONS}
    pos = {k: [] for k in note}
    def add(k, s, src, cap, at=(0, 0)):
        s = tidy(s, 420)
        if k != "risks" and (HEDGE.search(s) or ACCOUNTING.search(s)):
            return                                                  # legal hedging and accounting policy text
        if CROSSREF.search(s) or not (re.search(r"[.!?;:)]$", s) or re.search(r"\d", s) or len(s.split()) >= 10):
            return                                                  # cross-references and bare headings
        key = re.sub(r"[^a-z0-9]", "", re.sub(r"(?i)^(for example|additionally|in addition|further(more)?|also),?\s*", "", s).lower())
        if len(note[k]) >= cap or any(key[:70] in u or u[:70] in key for u in used):
            return
        used.add(key); note[k].append((s, src)); pos[k].append(at)
    for k, items in (extra or {}).items():                    # fixed lists first (plant addresses, capacity tables)
        for j, (s, src) in enumerate(items):
            add(k, s, src, 40, (-1, j))
    caps = {k: n for k, t, h, s, n in SECTIONS}
    # 1) the text under matching headings
    for di, (src, paras) in enumerate(docs):
        if src == "Call":
            continue
        cur = None
        for i, p in enumerate(paras):
            if is_heading(p):
                cur = None if MACRO_HEAD.search(p) else next((k for k, rx in SEC_HEAD if rx and rx.search(p.strip())), None)
                continue
            if cur and k_ok(cur, src):
                for s in sentences(p):
                    if good_sentence(s) and not s.endswith("?") and (cur in OPEN_SECTIONS or src != "AR" or own(s, name_words)):
                        add(cur, s, src, caps[cur], (di, i))
    # 2) matching sentences anywhere, the company's own statements first
    for k, t, h, srx, n in SECTIONS:
        rx = SEC_SENT[k]
        if not rx:
            continue
        cand = []
        for di, (src, paras) in enumerate(docs):
            if k == "guidance" and src != "Call":
                continue
            for i, p in enumerate(paras):
                for s in sentences(p):
                    if not good_sentence(s) or s.endswith("?") or not rx.search(s):
                        continue
                    if k not in OPEN_SECTIONS and src in ("AR", "10-K Item 7") and not own(s, name_words):
                        continue                         # economy / industry background, not the company
                    low = s.lower()
                    sc = (2 if re.search(r"\d", s) else 0) + (2 if re.search(r"\b(we|our|the company)\b", low) else 0) \
                        + sum(2 for w in name_words if w in low) - di * 0.5 - i / max(len(paras), 1) \
                        - (2 if re.search(r"(?i)\b(industry|market size|globally|economy|gdp|government)\b", s) and k not in ("position", "outlook", "risks") else 0)
                    cand.append((sc, di, i, s, src))
        for sc, di, i, s, src in sorted(cand, key=lambda x: -x[0]):
            add(k, s, src, n, (di, i))
    for k in note:                                             # read in the documents' order within a section
        note[k] = [x for _, x in sorted(zip(pos[k], note[k]), key=lambda z: z[0])]
    return {k: v for k, v in note.items() if v}


HEDGE = re.compile(r"(?i)\b(may|could|might) (adversely|negatively|harm|result in|not be|be (deemed|subject|required)|cause|"
                   r"materially|significantly|lose|reduce|limit|impair|disrupt)|no assurance|we cannot (assure|guarantee|predict)|"
                   r"there can be no|if (we|our) (are|fail|do not)")
ACCOUNTING = re.compile(r"(?i)carrying (value|amount)|impairment|fair value|amorti[sz]|depreciation|goodwill|deferred tax|"
                        r"\bASC \d|\bGAAP\b|indemnif|third parties have asserted|legal proceedings|we do not identify or allocate")
CROSSREF = re.compile(r"(?i)\bsee (part|item|note|\")|^(part|item) [iv\d]|\bnote \d+\b|incorporated (herein )?by reference|"
                      r"table of contents|segment and other information")


MACRO_HEAD = re.compile(r"(?i)econom|industry|global|macro|market (scenario|overview)|sector overview|world|gdp|"
                        r"monetary|fiscal|inflation|policy")
OWN = re.compile(r"(?i)\b(we|our|us|the company|company's|your company|the group)\b")
OPEN_SECTIONS = ("position", "outlook", "risks")       # sections where industry context is useful


def k_ok(k, src):
    return not (k == "guidance" and src != "Call")


def india_note(name: str, ar: str = "", ppt: str = "", call: str = "") -> dict:
    extra = {}
    if ar:
        pl = plant_list(clean_text(ar))
        if pl:
            extra["plants"] = [(x, "AR") for x in pl]
    caps = capacity_lines(clean_text(ppt), 14) if ppt else []
    if caps:
        extra["capacity"] = [(x, "PPT") for x in caps]
    docs = []
    if ar:
        docs.append(("AR", paragraphs(clean_text(narrative(ar)))))
    if ppt:
        docs.append(("PPT", paragraphs(clean_text(ppt))))
    if call:
        docs.append(("Call", [p for p in transcript_text(call).split("\n") if p]))
    return build_note(docs, name, extra)


def us_note(html: str, name: str) -> dict:
    I = tenk_items(html_to_text(html))
    docs = [("10-K Item 1", paragraphs(clean_text(I["1"]))), ("10-K Item 2", paragraphs(clean_text(I["2"]))),
            ("10-K Item 7", paragraphs(clean_text(I["7"]))), ("10-K Item 1A", paragraphs(clean_text(I["1A"])))]
    # MD&A plays the part of the earnings call for guidance
    docs.append(("Call", [s for p in paragraphs(clean_text(I["7"])) for s in sentences(p)]))
    n = build_note(docs, name)
    return {k: [(s, "10-K Item 7" if src == "Call" else src) for s, src in v] for k, v in n.items()}


# ================================================================== batch: every company, into D1
import datetime as dt
import html as htmllib
import io
import json
import os
import sys
import time
import urllib.parse

import requests

UA_DOCS = "Mozilla/5.0 (compatible; AASCANS company notes)"
MAX_PDF = 60_000_000
SCHEMA = ["""CREATE TABLE IF NOT EXISTS notes (market TEXT NOT NULL, symbol TEXT NOT NULL, name TEXT, docs TEXT, note TEXT,
             words INTEGER, built_at TEXT, checked_at TEXT, error TEXT, PRIMARY KEY (market, symbol))"""]


def log(*a):
    print(*a, flush=True)


def pdf_full_text(data: bytes, max_pages=400) -> str:
    from pypdf import PdfReader
    r = PdfReader(io.BytesIO(data))
    out = []
    for pg in r.pages[:max_pages]:
        try:
            out.append(pg.extract_text() or "")
        except Exception:
            out.append("")
    return "\n\f\n".join(out)


def fetch(url, tries=3, ua=UA_DOCS, limit=MAX_PDF):
    for a in range(tries):
        try:
            r = requests.get(url, headers={"User-Agent": ua}, timeout=90, stream=True)
            if r.status_code in (429, 503) or r.status_code >= 500:
                time.sleep(20 * (a + 1)); continue
            if r.status_code != 200:
                return None
            buf = io.BytesIO()
            for ch in r.iter_content(1 << 16):
                buf.write(ch)
                if buf.tell() > limit:
                    return None                      # too large to read in reasonable time
            return buf.getvalue()
        except Exception:
            time.sleep(10 * (a + 1))
    return None


# ------------------------------------------------------------------ India: the company's own documents
def india_docs(sym: str, S: requests.Session) -> dict | None:
    """Links to the latest annual report, investor presentation and earnings-call transcript (filed with BSE), from the
    company's public Screener.in page, which lists them; only the links are taken from it."""
    for a in range(4):
        try:
            r = S.get(f"https://www.screener.in/company/{urllib.parse.quote(sym)}/", timeout=30)
        except Exception:
            time.sleep(5); continue
        if r.status_code == 429 or r.status_code >= 500:
            time.sleep(int(r.headers.get("Retry-After", "0") or 0) or 30 * (a + 1)); continue
        break
    else:
        return None
    if r.status_code != 200 or 'id="documents"' not in r.text:
        return None
    doc = r.text[r.text.index('id="documents"'):]
    out = {}
    if "Annual reports" in doc:
        ar = doc.split("Annual reports", 1)[1].split("</ul>", 1)[0]
        m = re.search(r'(?is)<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>', ar)
        if m:
            out["ar"] = {"url": htmllib.unescape(m.group(1)), "label": re.sub(r"\s+", " ", re.sub("<[^>]+>", " ", m.group(2))).strip()}
    if ">Concalls<" in doc:
        cc = doc.split(">Concalls<", 1)[1].split("</ul>", 1)[0]
        for li in re.findall(r"(?is)<li[^>]*>(.*?)</li>", cc):
            mon = re.search(r"[A-Z][a-z]{2} \d{4}", re.sub("<[^>]+>", " ", li))
            for kind, lab in (("call", "Transcript"), ("ppt", "PPT")):
                a_ = re.search(r'(?is)<a[^>]+href="(https?://[^"]+)"[^>]*>\s*' + lab, li)
                if a_ and kind not in out:
                    out[kind] = {"url": htmllib.unescape(a_.group(1)), "label": mon.group(0) if mon else ""}
    return out


def india_build(sym, name, docs):
    texts = {}
    for k in ("ar", "ppt", "call"):
        if k in docs:
            data = fetch(docs[k]["url"])
            if data and data[:4] == b"%PDF":
                try:
                    texts[k] = pdf_full_text(data)
                except Exception as e:
                    log(f"  {sym} {k}: unreadable PDF ({e})")
            time.sleep(1.0)
    if not any(len(t) > 2000 for t in texts.values()):
        return None
    return india_note(name, texts.get("ar", ""), texts.get("ppt", ""), texts.get("call", ""))


# ------------------------------------------------------------------ US: the latest 10-K
def us_docs(sym, ua):
    sys.path.insert(0, __file__.rsplit("tools", 1)[0] + "screeners")
    import us_fundamentals as F
    import news_summarize as NS
    cik = F.cik_for(sym)
    if not cik:
        return None
    sub = NS.sec_get(f"https://data.sec.gov/submissions/CIK{int(cik):010d}.json", ua).json()
    r = sub["filings"]["recent"]
    for j, f in enumerate(r["form"]):
        if f in ("10-K", "10-KT"):
            acc = r["accessionNumber"][j]
            return {"10k": {"url": f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc.replace('-', '')}/{r['primaryDocument'][j]}",
                            "label": f"Form 10-K filed {r['filingDate'][j]} (period {r['reportDate'][j]})"}}
    return {}


def us_build(sym, name, docs, ua):
    import news_summarize as NS
    h = NS.sec_get(docs["10k"]["url"], ua)
    if h.status_code != 200:
        return None
    return us_note(h.text, name)


# ------------------------------------------------------------------ run
def universe(market):
    """[(symbol, name)] largest market cap first (the site's own screener files)."""
    sys.path.insert(0, __file__.rsplit("tools", 1)[0] + "tools")
    import news_poll as P
    ins, us, _ = P.companies()
    names = ins if market == "in" else us
    cap = {}
    try:
        T = requests.get(f"https://aascans.pages.dev/data/screener/{market}.json", timeout=60).json()
        ix = {c: i for i, c in enumerate(T["cols"])}
        mc = ix.get("Market Cap (Cr)", ix.get("Market Cap"))
        cap = {r[0]: r[mc] for r in T["rows"] if isinstance(r[mc], (int, float))}
    except Exception as e:
        log(f"screener file unavailable ({e}): alphabetical order")
    return sorted(names.items(), key=lambda kv: -(cap.get(kv[0]) or 0))


def main():
    import argparse
    sys.path.insert(0, __file__.rsplit("tools", 1)[0] + "tools")
    import news_poll as P
    a = argparse.ArgumentParser()
    a.add_argument("--market", choices=["in", "us"], required=True)
    a.add_argument("--shard", default="1/1")
    a.add_argument("--minutes", type=float, default=330)
    a.add_argument("--only", default="")
    a.add_argument("--limit", type=int, default=0)
    a.add_argument("--dry", action="store_true", help="print notes, store nothing")
    a.add_argument("--recheck-days", type=float, default=6, help="look for newer documents at most this often")
    o = a.parse_args()
    end = time.time() + o.minutes * 60
    k, n = (int(x) for x in o.shard.split("/"))
    ua = os.environ.get("SEC_USER_AGENT") or "AASCANS research site https://aascans.pages.dev"
    mk = "IN" if o.market == "in" else "US"
    todo = universe(o.market)
    if o.only:
        want = set(o.only.upper().split(","))
        todo = [(s, nm) for s, nm in todo if s in want] or [(s, s) for s in want]
    todo = [x for i, x in enumerate(todo) if i % n == k - 1]
    db = None if o.dry else P.DB()
    have = {}
    if db:
        for q in SCHEMA:
            db.q(q)
        for r in db.q("SELECT symbol, docs, checked_at, built_at FROM notes WHERE market = ?", [mk]):
            have[r["symbol"]] = r
    now = lambda: dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    cutoff = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=o.recheck_days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    # never built first, then the longest unchecked
    todo.sort(key=lambda x: (x[0] in have and bool(have[x[0]].get("built_at")), (have.get(x[0]) or {}).get("checked_at") or ""))
    S = requests.Session(); S.headers["User-Agent"] = UA_DOCS
    built = skipped = failed = 0
    for i, (sym, name) in enumerate(todo):
        if o.limit and built >= o.limit:
            break
        if time.time() > end:
            log(f"time limit: stopping at {i}/{len(todo)}; the next run carries on"); break
        h = have.get(sym) or {}
        if not o.only and (h.get("checked_at") or "") > cutoff:
            skipped += 1; continue
        try:
            docs = india_docs(sym, S) if o.market == "in" else us_docs(sym, ua)
            time.sleep(1.0 if o.market == "in" else 0)
        except Exception as e:
            docs = None; log(f"  {sym}: document list failed ({e})")
        if docs is None:
            failed += 1
            if db:
                db.q("INSERT INTO notes (market, symbol, name, checked_at, error) VALUES (?,?,?,?,?) ON CONFLICT(market, symbol) "
                     "DO UPDATE SET checked_at = excluded.checked_at, error = excluded.error", [mk, sym, name, now(), "no documents found"])
            continue
        key = json.dumps({x: docs[x]["url"] for x in sorted(docs)})
        if h.get("built_at") and h.get("docs") and json.loads(h["docs"]).get("key") == key and not o.only:
            skipped += 1
            if db:
                db.q("UPDATE notes SET checked_at = ? WHERE market = ? AND symbol = ?", [now(), mk, sym])
            continue
        t0 = time.time()
        try:
            note = india_build(sym, name, docs) if o.market == "in" else us_build(sym, name, docs, ua)
        except Exception as e:
            note = None; log(f"  {sym}: build failed ({type(e).__name__}: {str(e)[:120]})")
        if not note:
            failed += 1
            if db:
                db.q("INSERT INTO notes (market, symbol, name, docs, checked_at, error) VALUES (?,?,?,?,?,?) ON CONFLICT(market, symbol) "
                     "DO UPDATE SET docs = excluded.docs, checked_at = excluded.checked_at, error = excluded.error",
                     [mk, sym, name, json.dumps({"key": key, "docs": docs}), now(), "documents unreadable"])
            continue
        words = sum(len(s.split()) for v in note.values() for s, _ in v)
        built += 1
        log(f"  {sym}: {words} words from {', '.join(docs)} in {time.time() - t0:.0f}s")
        if o.dry:
            print(json.dumps(note, ensure_ascii=False)[:3000]); continue
        db.q("INSERT INTO notes (market, symbol, name, docs, note, words, built_at, checked_at, error) VALUES (?,?,?,?,?,?,?,?,NULL) "
             "ON CONFLICT(market, symbol) DO UPDATE SET name = excluded.name, docs = excluded.docs, note = excluded.note, "
             "words = excluded.words, built_at = excluded.built_at, checked_at = excluded.checked_at, error = NULL",
             [mk, sym, name, json.dumps({"key": key, "docs": docs}), json.dumps(note, ensure_ascii=False), words, now(), now()])
        if built % 25 == 0:
            log(f"{built} built, {skipped} unchanged, {failed} without documents - {i + 1}/{len(todo)}")
    log(f"done: {built} built, {skipped} unchanged, {failed} without documents or unreadable, of {len(todo)}")


if __name__ == "__main__":
    main()
