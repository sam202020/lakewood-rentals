#!/usr/bin/env python3
"""Parse the Masa U'Matan Lakewood rental list PDF into structured JSON.

Source: https://masaumatan.com/MasaRentals.pdf  (refreshes late Tuesday night)
Output: listings.json  { generated_at, list_date, source_url, count, listings: [...] }
"""
import sys, json, re, io, datetime, pathlib, urllib.request

import pdfplumber

import abbrev
import segment

SOURCE_URL = "https://masaumatan.com/MasaRentals.pdf"

# Column x-boundaries (points), derived from header + data inspection.
COL = {
    "code":   (78, 99),
    "br":     (99, 112),
    "baths":  (112, 135),
    "loc":    (135, 220),
    "rent":   (219, 252),
    "wepay":  (252, 289),
    "hud":    (289, 321),
    "phone":  (321, 383),
    "comments": (383, 552),
}

CODE_RE = re.compile(r"^[Uu]?\d{0,2}([ATHRathr]{1,3})\d{0,5}_+\d+:?\d*$")
PHONE_RE = re.compile(r"\d{3}[-.\s]?\d{3}[-.\s]?\d{4}")

TYPE_MAP = {"A": "Apartment", "T": "Townhouse / Attached", "H": "House", "R": "Room"}


def fetch_pdf(path_or_url):
    if path_or_url.startswith("http"):
        req = urllib.request.Request(path_or_url, headers={"User-Agent": "Mozilla/5.0"})
        return io.BytesIO(urllib.request.urlopen(req, timeout=60).read())
    return path_or_url


def col_of(x):
    for name, (a, b) in COL.items():
        if a <= x < b:
            return name
    return "comments" if x >= COL["comments"][0] else None


def words_by_row(page, ytol=3.5):
    # Two extraction modes, split at the comments column:
    #  - left of it (code, BR, baths, location, rent, phone) x-sorted words keep
    #    the type letter attached to its code (it is drawn as a separate glyph);
    #  - the comments column uses text-flow order, which keeps words intact on
    #    rows where the PDF interleaves overlapping text layers (otherwise they
    #    shatter into 1-2 letter chunks).
    cx = COL["comments"][0]
    left = [w for w in page.extract_words(keep_blank_chars=False, use_text_flow=False)
            if w["x0"] < cx]
    right = [w for w in page.extract_words(keep_blank_chars=False, use_text_flow=True)
             if w["x0"] >= cx]
    words = left + right
    rows = []
    for w in sorted(words, key=lambda w: (round(w["top"], 1), w["x0"])):
        placed = False
        for r in rows:
            if abs(r["top"] - w["top"]) <= ytol:
                r["words"].append(w)
                r["top"] = (r["top"] * r["n"] + w["top"]) / (r["n"] + 1)
                r["n"] += 1
                placed = True
                break
        if not placed:
            rows.append({"top": w["top"], "n": 1, "words": [w]})
    for r in rows:
        r["words"].sort(key=lambda w: w["x0"])
    rows.sort(key=lambda r: r["top"])
    return rows


# --- Location naming rules -------------------------------------------------
# The PDF drops spaces ("ClubatJackson21") and abbreviates ("TR", "Westgt.",
# "Lkwd.Comm.Area"). These tables turn those into the names people use.
# Add a line here when a new abbreviation shows up; tests/test_locations.py
# pins the current behaviour.

# Whole place names. Applied first, to the raw text, and tolerant of missing
# or extra spaces. (pattern, canonical name)
PLACE_NAMES = [
    (r"club\s*at\s*jackson\s*21",                         "Club at Jackson 21"),
    (r"mackenzie\s*area\s*(?:toms\s*r(?:iver|\.)?|t\.?\s?r\.?)", "Mackenzie Area Toms River"),
    (r"lkwd\.?\s*comm(?:ons|\.)?\s*area",                   "Lakewood Commons Area"),
    (r"lkwd\.?\s*comm(?:ons|\.)?",                          "Lakewood Commons"),
    (r"west\s*gt\.?|west\s*gate",                           "Westgate"),
    (r"heart\s*of\s*ridge",                                 "Heart of Ridge"),
    (r"bent\s*hook\.?(?:\s*[,/]?\s*(?:t\.?\s?r\.?|toms\s*river))?",   "Bent Hook, Toms River"),
    (r"belz\s*shlav\s*(?:alef|aleph)",                       "Belz Shlav Aleph"),
    (r"belz\s*shl\.?\s*2",                                  "Belz Shlav Beis"),     # "Belz Shl. 2/Vine Pk.", Dec. 30, 2026 list
    # PLP = Pine Lake Park, a community in Manchester Township.
    # Always shown with its township, whether or not the PDF says "Manchester".
    (r"(?:plp|pine\s*lake\s*park)(?:\s*[/,]?\s*manch(?:ester|\.))?", "Pine Lake Park, Manchester"),
]

# Abbreviations inside longer locations. Applied after spacing is repaired.
# (pattern, replacement, flags); each must end at a word edge. "TR" is
# case-sensitive so ordinary lowercase text is never touched.
ABBREVIATIONS = [
    (r"\bT\.?\s?R\.?(?=\s|/|,|$)",   "Toms River", 0),
    (r"\bToms\s+R\.?(?=\s|/|,|$)",    "Toms River", re.I),
    (r"\bJksn\.?(?=\s|/|,|$)",        "Jackson",    re.I),
    (r"\bLkwd\.?(?=\s|/|,|$)",        "Lakewood",   re.I),
    (r"\bEngl\.?(?=\s|/|,|$)",        "England",    re.I),
    (r"\bCentrl\.?(?=\s|/|,|$)",      "Central",    re.I),
    (r"\bCnty\.?(?=\s|/|,|$)",        "County",     re.I),
    (r"\bManch\.?(?=\s|/|,|$)",       "Manchester", re.I),
    (r"\bBrookwd\.?(?=\s|/|,|\d|$)",   "Brookwood",  re.I),
    # owner: a listing "outside Brookwood" belongs to Brookwood
    (r"\bOutside\s+(?=Brookwood\b)",   "",           re.I),
    (r"\bSqnkm\.?(?=\s|/|,|$)",         "Squankum",   re.I),
    (r"\bSquankm\.?(?=\s|/|,|$)",       "Squankum",   re.I),     # misprint, Dec. 9, 2026 list
    (r"\bMonm\.(?=\s|/|,|$)",           "Monmouth",   re.I),     # "Squankum / Monm."
    (r"\bKenn\.(?=\s|/|,|$)",           "Kennedy",    re.I),     # "Squankum / Kenn." (owner, 2026-12-16)
    (r"\bHarmony\s+Fm\.?(?=\s|/|,|$)",  "Harmony Farms", re.I),   # "Harmony Fm. / Jackson", Dec. 16, 2026 list
    (r"(?<=\bHarmony Farms )Jk\.?$",     "Jackson",    re.I),     # "Harmony Farms Jk"
    (r"\b(Ln|Rd|St|Ct|Dr|Ave)\.off(?=\s+[A-Z])", r"\1. off", 0),   # "Shady Ln.off Miller" is "Shady Ln. off Miller"
    (r"\bNew\s+Cent\.(?=\s|/|,|$)",       "New Central", re.I),    # "Central / New Cent.", Dec. 23, 2026 list
    (r"\bAv\.(?=\s|/|,|$)",              "Ave.",       0),        # "Carlton / Central Av."
    (r"\bJcksn\.?(?=\s|/|,|$)",          "Jackson",    re.I),     # "Robin Estate Jcksn."
    (r"\bVine\s+Pk\.?(?=\s|/|,|$)",      "Vine Park",  re.I),     # Dec. 30, 2026 list
    # the town is read apart from the name, so the ad is in Jackson's list too (Dec. 30, 2026 list)
    (r"\bOakley\s+Hills\s+Jacksn\.?$",   "Oakley Hills, Jackson", re.I),
    # a misprint in the PDF (owner, 2026-12-09): the street is Clearstream Road in Jackson
    (r"\bClearsteam\b",                 "Clearstream", re.I),
    # the PDF glues "off" to the name before it ("Danieloff Marc Dr." is "Daniel off Marc Dr."); 5+ letters first, so
    # names like Cutoff, Kickoff or Playoff are left alone
    (r"\b([A-Z][a-z]{4,})offthe(?=\s+\d)", r"\1 off the", 0),      # "Saratogaoffthe 70" is "Saratoga off the 70"
    (r"\b([A-Z][a-z]{4,})off(?=\s+[A-Z])", r"\1 off",   0),
]


def tidy_location(s):
    """Spell out the abbreviations in a location name ("Outside Brookwd 1" -> "Brookwood 1")."""
    for pat, repl, flags in ABBREVIATIONS:
        s = re.sub(pat, repl, s, flags=flags)
    return s


def clean_loc(s):
    s = s.strip()
    trailing_phones = PHONE_RE.findall(s.replace(" ", ""))
    s = re.sub(r"[\d\-.\s]*\d{3}[-.\s]?\d{3}[-.\s]?\d{4}[\d\-.\s]*$", "", s)
    s = re.sub(r"\bCall(\s*or)?\b", "", s, flags=re.I)
    for pat, name in PLACE_NAMES:
        s = re.sub(r"(?<![A-Za-z])(?:" + pat + r")(?![a-z])", name, s, flags=re.I)
    # PDF drops spaces; re-insert before capitals and around slashes.
    s = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", s)
    s = re.sub(r"\s*/\s*", " / ", s)
    s = re.sub(r"(?<=[A-Za-z])(?=\d)", " ", s)
    s = re.sub(r"(?<=\d)(?=[A-Za-z])", " ", s)
    s = re.sub(r"\s*&\s*", " & ", s)
    s = re.sub(r"\b(\d+)\s*(st|nd|rd|th)\b", r"\1\2", s)
    s = re.sub(r",(?=\S)", ", ", s)
    s = re.sub(r"\b([NSEW])(?=[A-Z][a-z]{2,})", r"\1. ", s)   # NApple -> N. Apple (directional initial)
    s = re.sub(r"(?<=[A-Za-z]\.)(?=[A-Z][a-z])", " ", s)   # Rd.Lkwd -> Rd. Lkwd, W.Kennedy -> W. Kennedy
    s = re.sub(r"(?<=[a-z])(near|Near)\b", r" \1", s)
    s = re.sub(r"(?<=[a-z.])(area)\b", r" \1", s, flags=re.I)   # Ridgearea -> Ridge area, St.area -> St. area
    s = re.sub(r"\barea\b", "Area", s, flags=re.I)
    # Second pass: names that were glued to the previous word ("nearWestgt.")
    # only become matchable once spacing has been repaired.
    for pat, name in PLACE_NAMES:
        s = re.sub(r"(?<![A-Za-z])(?:" + pat + r")(?![a-z])", name, s, flags=re.I)
    s = tidy_location(s)
    return re.sub(r"\s+", " ", s).strip(" ,/-"), trailing_phones


_GLUE = ("immediately", "available", "furnished", "unfurnished", "kitchen", "house",
         "home", "apartment", "renovated", "bedroom", "bedrooms", "basement", "bathroom",
         "washer", "dryer", "working", "location", "included", "utilities", "backyard",
         "parking", "porch", "storage", "shuls", "yeshiva", "near", "large", "spacious",
         "beautiful", "private", "separate", "entrance", "central", "heating", "cooling")

def _fix_spaced_runs(s):
    """Rejoin runs of 4+ single letters ("E x c e l l e n t" -> "Excellent")
    that the PDF's kerning splits, without touching normal words."""
    toks = s.split(" ")
    out, i = [], 0
    while i < len(toks):
        j = i
        while j < len(toks) and len(toks[j].strip(".,;:")) == 1 and toks[j].strip(".,;:").isalpha():
            j += 1
        if j - i >= 4:
            out.append("".join(toks[i:j]))
            i = j
        else:
            out.append(toks[i])
            i += 1
    return " ".join(out)


# Typos in the list itself that the owner asked to correct. Keep each one narrow, tied to its own wording.
MONTH_NAMES = "January|February|March|April|May|June|July|August|September|October|November|December"
DESCRIPTION_TYPOS = [
    (r"(?<=Internet included\. )No contact\b", "No contract"),            # owner 2026-11-26: rooms with no lease
]


def _unglue(m):
    """"newkitchen" -> "new kitchen", but a real word that ends in one of the glued words ("townhouse") stays whole."""
    word = m.group(1) + m.group(2)
    return word if word.lower() in segment.vocabulary() else m.group(1) + " " + m.group(2)


def clean_comment(s, cut=True):
    """An ad's text as the page prints it. `cut=False` leaves out the two cuts at the end (where a display ad bled in, and
    the length), for reading what the words say of the ad's own number."""
    s = re.sub(r"\(cid:\d+\)", "", s)
    s = _fix_spaced_runs(s)
    toks = s.split()
    if toks and sum(1 for t in toks if len(t) == 1) / len(toks) > 0.28:
        return ""  # too fragmented to be trustworthy
    s = re.sub(r"(?<=[a-z.,!?])(?=[A-Z])", " ", s)             # "serious!Need" -> "serious! Need"
    s = re.sub(r"\b([Ww])hats App\b", r"\1hatsApp", s)         # ... but "WhatsApp" is one word with a capital inside
    s = re.sub(r"\bR([’'])(?=[A-Z][a-z])", r"R\1 ", s)        # "R’Lubin’s shul" -> "R’ Lubin’s shul"
    s = re.sub(r"(?<=\+\.)(?=\d)", " ", s)                    # "55+.2 floors" -> "55+. 2 floors"
    s = segment.rejoin_split_words(s)                         # "P artly" -> "Partly" (a stray space after the first letter)
    s = segment.join_hyphenated(s)                            # "learn- ing" -> "learning" (a line break in the PDF)
    s = segment.fix_glued(s)                                  # "locationneareverything" -> "location near everything"
    s = segment.split_around_digits(s)                        # "minimum2months" -> "minimum 2 months"
    s = re.sub(r"\b(" + MONTH_NAMES + r")(\d{1,2})(?!\d)", r"\1 \2", s)   # "Available January1." -> "January 1."
    s = re.sub(r"(?<=[A-Za-z]{2}[.,;:])(?=[A-Za-z0-9])", " ", s)   # "Av.imm." -> "Av. imm."
    s = abbrev.expand(s)                                      # "Av. imm." -> "Available immediately" (Masa U'Matan charges by the word)
    for w in _GLUE:
        s = re.sub(r"\b([A-Za-z]*[a-z])(" + w + r")\b", _unglue, s, flags=re.I)
    s = re.sub(r"\bun furnished\b", "unfurnished", s, flags=re.I)
    for wrong, right in DESCRIPTION_TYPOS:
        s = re.sub(wrong, right, s)
    s = re.sub(r"\s*&\s*", " & ", s)
    s = re.sub(r"\s+", " ", s).strip()
    s = re.sub(r"\s+([.,;:])", r"\1", s)
    s = re.sub(r"(?<=[A-Za-z]),(?=[A-Za-z])", ", ", s)        # "condition ,built in" -> "condition, built in"
    if not cut:
        return s
    # Cut where a neighbouring display ad has bled into the text. (By now a space follows every full stop: "www. name. com".)
    s = re.split(r"\s*(?:\S*@\S+|https?://|www\.\s?\S+|washingtonsquare|"
                 r"(?-i:CALL OR TEXT)|Visit us|Luxury Living)", s, maxsplit=1, flags=re.I)[0].strip()
    # Drop a trailing run of very short fragments (kerning garble tail).
    s = re.sub(r"(?:\b\w{1,2}\b[ ,]*){5,}$", "", s).strip(" ,;:-")
    if len(s) > 420:                                          # spelled-out text is longer than the PDF's shorthand
        s = s[:417].rsplit(" ", 1)[0] + "…"
    return s


def derive_type(code):
    m = CODE_RE.match(code)
    letters = (m.group(1).upper() if m else "")
    for ch in "RHTA":  # priority
        if ch in letters:
            return TYPE_MAP[ch]
    return "Other"



# --- Reading the page by its table cells ------------------------------------------------
# Every listing is one row of ruled cells (Type | BR | Baths | Location | $ | We pay | HUD |
# Telephone | Comments). The cell rectangles are drawn in the PDF, so they say exactly which
# words belong to which listing. That is far more reliable than guessing from text: codes
# come with letters missing, the type letters sometimes sit on another line, bedroom digits
# get glued onto the code, phone numbers shatter into single characters, and ad banners carry
# phantom codes. The old text-anchor method (_parse_page_by_text) remains as a fallback if the
# PDF layout ever stops having cell rectangles.

CELL_LOC = (133, 220)          # the Location cell's x extent; one per listing row
CELL_X = {"br": (97, 112), "baths": (112, 133), "loc": (133, 220), "rent": (220, 248),
          "wepay": (248, 291), "hud": (291, 321), "phone": (321, 385)}
COMMENTS_X = 385

# A listing code: optional junk/"U" prefix, type letters (sometimes missing), number, _day:index.
# The bedroom digit is sometimes glued on after the index ("..._1049:103" is index 10, 3 bedrooms).
CODE_LOOSE = re.compile(r"^(?P<pre>[A-Za-z]{0,2}?[Uu]?\d{0,2})(?P<type>[ATHRathr]{0,3})(?P<num>\d{0,5})"
                        r"_+(?P<a>\d+):?(?P<b>\d*)(?P<tail>.*)$")
TYPE_ONLY = re.compile(r"^[Uu]?([ATHR]{1,3})$")
# A code printed without its underscore ("RCF916:9" in the Nov. 25 list): type letters, a few stray letters, the issue
# number, a colon and the line number.
CODE_BARE = re.compile(r"^[Uu]?\d{0,2}(?P<type>[ATHR]{1,3})[A-Za-z]{0,3}(?P<a>\d{3,4}):(?P<b>\d{1,2})$")
# 10-digit numbers, or the 7-digit local numbers some listings print without an area code.
# The area code may stand in brackets: "(347)578-4191" (read without them, the number got 732 for its area code).
PHONE_ANY = re.compile(r"(?<!\d)(?:\(?(\d{3})\)?[-.]?)?(\d{3})[-.]?(\d{4})(?!\d)")
LOCAL_AREA_CODE = "732"        # 7-digit numbers in this list are Ocean/Monmouth County local numbers


# A line of an ad's running text with a phone number inside it, which the PDF gives as one word:
# "Privateentry.Daily/weekly/monthly.Call/text347-578-4191." Three letters or more come before the number.
RUNNING_NUMBER = re.compile(r"(?P<before>(?:[^A-Za-z]*[A-Za-z]){3}.*?)(?P<num>(?:\(?\d{3}\)?[-.]?)?\d{3}[-.]\d{4})(?!\d)(?P<after>.*)$", re.S)
# A phone number in running text: ten figures, whatever follows them ("347-578-4191 24/7." arrives as "...419124/7."), or
# seven. Seven are no phone number after a "$" or before a "/week" or the like: "$900-1100/week" is a price.
TEXT_NUMBER = re.compile(r"(?<!\d)(?:\(\d{3}\)[-.\s]?|\d{3}[-.\s])\d{3}[-.\s]\d{4}"
                         r"|(?<!\d)\d{10}(?!\d)|(?<![\d$-])\d{3}[-.]\d{4}(?!\d|/|\s*(?:sq|per\b|an?\s?(?:day|week|month|night)))")
# A number broken at a line's end, after its area code or its hyphen: "Call (347)" over "578-4191."
BROKEN_NUMBER = re.compile(r"(?<!\d)((?:\(\d{3}\)|\d{3}-)(?:\d{3}-)?)\s+(?=(?:\d{3}[-.])?\d{4}(?!\d))")


def _set_off(text):
    """Running text with every phone number set off from the words it is glued to."""
    return TEXT_NUMBER.sub(lambda n: " " + n.group(0) + (" " if text[n.end():n.end() + 1].isalnum() else ""), text)


# The We-pay cell holds the legend's letters (G, E, W, H: gas, electric, water, heat). A few ads print a word there
# instead: "HOA", the association's fees. Taken letter by letter, "HOA" was H, and the page said the landlord pays the heat.
WEPAY_ALSO = {"HOA": "HOA"}    # the word in the cell (capitals) -> what the page says the landlord pays


def read_wepay(raw):
    """The We-pay cell as (the legend's letters, other things the landlord pays, a word nobody has named yet or "").
    Letters count only when the cell holds nothing else; anything with a digit is another cell's text running across."""
    s = re.sub(r"[\s,/&+.\-]", "", raw or "")
    if s and re.fullmatch(r"[GEWH]+", s):
        return "".join(dict.fromkeys(s)), [], ""
    if s.upper() in WEPAY_ALSO:
        return "", [WEPAY_ALSO[s.upper()]], ""
    return "", [], (s if re.fullmatch(r"[A-Z]{2,10}", s) else "")


def find_phones(text):
    """Phone numbers in `text` (spaces already removed), as 'aaa-bbb-cccc'. A 7-digit number gets 732."""
    out = []
    for m in PHONE_ANY.finditer(text):
        num = f"{m.group(1) or LOCAL_AREA_CODE}-{m.group(2)}-{m.group(3)}"
        if num not in out:
            out.append(num)
    return out


# What refuses a text, straight before the word: "No text 905-0200", "Do not text ...", "Don't text ..." (with any
# apostrophe or none), "Unable to text ...", "No calls or text ...", "Nocalls/text347-...", "No calls, emails or text
# ...". "No calls, text 905-0200" and "Cannot call. Text ..." refuse the call alone (a comma parts what is refused from
# the text asked for), and a sentence or a clause that ends in the word is over: "Pets: no. Text 347-..." and "If not,
# text 347-..." say to text. A dash, a semicolon, a colon or a bracket after a refused thing parts it from what is asked
# for: "No WhatsApp - call or text 347-..." says to text ("No WhatsApp, call or text ..." may be a list, and is not read
# as saying so).
_ALSO_REFUSED = r"(?:(?:phone|voice)\W*)?calls?|whats\s?app|sms|e-?mails?"          # what an ad refuses in one breath with a text
NOT_TO_TEXT = re.compile(
    r"\b(?:no|not|never|cannot|donot|unable\s+to|(?:ca|do|wo|does)n['\u2018\u2019\u02bc\u00b4\u2032`]?t)[^\w.?!,;]*"
    r"(?:(?:(?:" + _ALSO_REFUSED + r")[^\w.?!;:()\u2013\u2014-]*(?:(?:or|and|nor)\b[^\w.?!]*)?)*"
    r"(?:" + _ALSO_REFUSED + r")[^\w.?!]*(?:or|and|nor|/|&)[^\w.?!]*)?$", re.I)
# How an ad's words name a number to text: "Text 905-0200", "Call/txt ...", "Text or call ...", "SMS ...". A number
# given for WhatsApp ("WhatsApp: 732-573-8124") is not read as one: that would be a new rule, and the owner's to make.
SAID_TO_TEXT = re.compile(r"\b(?:te?xt|sms)(?:\W*(?:or|and|/|&)\W*call)?\W*((?:\(?\d{3}\)?[-.\s]?)?\d{3}[-.]\d{4})(?!\d)", re.I)


def said_to_text(comments, phones):
    """The numbers an ad's own words say to text ("Call/text 347-578-4191."), of the numbers it has. parse_row asks this
    of an ad set across the cells, with its words whole (clean_comment(..., cut=False): the description itself may be cut
    before the number); the build (drop_alike_marks) asks it of a listing's description when the italics that say which
    numbers take texts cannot be believed. A number the words say not to text ("Do not text 732-...", "No text 905-0200,
    call only", "No calls or text 905-0200") is not one."""
    found, words = [], comments or ""
    for m in SAID_TO_TEXT.finditer(words):
        if NOT_TO_TEXT.search(words[:m.start()]):
            continue
        found += find_phones(re.sub(r"\s", "", m.group(1)))
    return [p for p in phones if p in found]


def row_cells(page, tol=2):
    """[(top, bottom)] of every listing row on the page, in order, or [] if the page has no cells.

    Built from the left-hand cells (Type, BR, Baths, Location): an ad banner can replace the
    Location cell of a row, but its Type/BR/Baths cells are still drawn."""
    left_edges = (83, 97, 112, 133)
    spans = sorted({(round(r["top"], 1), round(r["bottom"], 1)) for r in page.rects
                    if r["height"] > 8 and r["height"] < 60 and r["x1"] < 225
                    and any(abs(r["x0"] - e) <= tol for e in left_edges)})
    merged = []
    for t, b in spans:
        if merged and abs(merged[-1][0] - t) < 1.0:          # the same row seen through another cell
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((t, b))
    return merged


def _flow_lines(words, ytol=3.5):
    """Group words into visual lines (top within ytol), left to right inside each line."""
    lines = []
    for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
        for ln in lines:
            if abs(ln["top"] - w["top"]) <= ytol:
                ln["words"].append(w)
                break
        else:
            lines.append({"top": w["top"], "words": [w]})
    for ln in lines:
        ln["words"].sort(key=lambda w: w["x0"])
    lines.sort(key=lambda ln: ln["top"])
    return lines


def _digits(s):
    return sum(c.isdigit() for c in s)


def _undouble(t):
    """A code the PDF drew twice on top of itself: "H999966__771144::66" is "H996_714:6" (every character after the first
    letters is doubled)."""
    for k in range(4):
        tail = t[k:]
        if len(tail) >= 8 and len(tail) % 2 == 0 and all(tail[i] == tail[i + 1] for i in range(0, len(tail), 2)):
            return t[:k] + tail[::2]
    return t


# --- What the fonts and the drawings say ------------------------------------------------
# The paper prints several facts as type, not as words (its legend is at the top of page 1):
#   - a skinny A is a basement apartment, a bold A is an apartment that is not a basement;
#   - a light grey box behind the type letter is a furnished unit (a box split corner to corner, half light and half
#     dark, is printed on the ads that say "furnished/unfurnished");
#   - a phone number in italics can receive texts;
#   - under a number there may be a short note ("Prefer text", "Text ONLY", "No calls", "Extension 1").
# The plain words parse_row works from show none of this. They also run the small stacked figures of a bedrooms cell
# such as "2 or 3" into the ad's code, which is printed in type of about 1.4 points under the type letter
# ("U1179_1059:5" + "2" + "o" was read as code ...:52, 3 bedrooms). row_marks reads all of it from the characters' fonts
# and the page's drawings, one dict per row; parse_row uses it when it is given one and works as before without.
#
# The "Can accept HUD?" column is deliberately NOT read (owner's decision pending, see CLAUDE.md "HUD"): no listing
# carries a HUD field of any kind.

TYPE_CELL_X = (82, 98)         # the Type cell, a little wider than its ruled box
PHONE_CELL_X = (321.5, 385.2)  # the Telephone cell's ruled box, left and right edge
MICRO_SIZE = 3                 # the ad's code is printed in type smaller than this (about 1.4 points)
BIG_LETTER = 11                # the type letter is about 15.5 points
NOTE_MAX = 40                  # a contact note is a few words; anything longer in the Telephone cell is an ad's text
ODD = []                       # (page, text): cells the parser could not read, for build.py to print as WARN lines


def _grey(colour):
    """How dark a fill is, from 0 (white) to 1 (black), or None when it is not a grey."""
    try:
        if isinstance(colour, (int, float)):
            return 1.0 - float(colour)
        c = [float(v) for v in colour]
    except (TypeError, ValueError):
        return None
    if len(c) == 1:
        return 1.0 - c[0]
    if len(c) == 3:
        return 1.0 - c[0] if max(c) - min(c) < 0.02 else None
    if len(c) == 4:                                           # CMYK: a grey has only black in it
        return c[3] if max(c[:3]) < 0.02 else None
    return None


def _font_family(name):
    """A font's name without its subset prefix and without Italic: "BHJCGF+ArialNarrow-BoldItalic" -> "arialnarrowbold"."""
    return re.sub(r"italic|oblique|[^a-z0-9]", "", str(name or "").split("+")[-1].lower())


def _is_italic(name):
    return bool(re.search(r"italic|oblique", str(name or ""), re.I))


def _char_lines(chars, ytol=2.5):
    """Characters as lines, each a list of tokens split where the paper leaves a space: [[{text, x0, x1, top, italic,
    family, size}, ...], ...]. A space is about a quarter of the type size wide and letters touch, so the split is safe."""
    lines = []
    for c in sorted(chars, key=lambda c: (c["top"], c["x0"])):
        for ln in lines:
            if abs(ln[0]["top"] - c["top"]) <= ytol:
                ln.append(c)
                break
        else:
            lines.append([c])
    out = []
    for ln in sorted(lines, key=lambda ln: ln[0]["top"]):
        ln.sort(key=lambda c: c["x0"])
        tokens, cur = [], None
        for c in ln:
            if cur is None or c["x0"] - cur["x1"] > 0.12 * c["size"] or _font_family(c["fontname"]) != cur["family"]:
                cur = {"text": "", "x0": c["x0"], "x1": c["x1"], "top": c["top"], "italic": True,
                       "family": _font_family(c["fontname"]), "size": c["size"]}
                tokens.append(cur)
            cur["text"] += c["text"]
            cur["x1"] = c["x1"]
            cur["italic"] = cur["italic"] and _is_italic(c["fontname"])
        out.append(tokens)
    return out


# Shorthand in the notes the paper prints with a phone number (it charges by the word): spelled out, as abbrev.py does
# for the descriptions. Applied to the lower-cased note; add a line when a new one shows up.
CONTACT_WORDS = [
    (r"\bw\s*/\s*a\b",                      "WhatsApp"),           # "W/A": before the slash rule makes it "w or a"
    (r"\bx\s*(\d{1,5})\b",                  r"extension \1"),      # "364-1850 x102"
    (r"\bext(?:ension)?\.?\s*(\d{1,5})\b",  r"extension \1"),      # "Extension1", "EXTENSION0"
    (r"\btxt(s|ing)?\b\.?",                 r"text\1"),            # "TXT. ONLY": the stop is the shorthand's; "TXTS ONLY"
    (r"\b(?:whatsp|whtsap|whatsap|whatsapp|whats app|wa)\b", "WhatsApp"),
    (r"\b(?:leave|lv\.?)\s*ms\b\.?",        "leave message"),      # "Call~Leave ms"; "Ms." alone is not "message"
    (r"\blv\b\.?",                          "leave "),
    (r"\b(?:msgs|mssgs)\b\.?",              "messages"),           # "TXT MSGS ONLY"
    (r"\b(?:msg|mssg|mesg)\b\.?",           "message"),
    (r"\bvm\b",                             "voicemail"),
    (r"\bpref\b\.?",                        "prefer "),
    (r"\bpl[sz]\b\.?",                      "please "),            # "PLS TXT"
    (r"\b(?:thx|thnx|thanx|tnx|tks|thks|thnks)\b\.?", "thanks"),   # "NO CALLS THX"
    (r"\bty\b\.?",                          "thank you"),
    (r"\bsms\b",                            "SMS"),
]


def tidy_contact_note(s):
    """The note printed with a phone number, in plain words and sentence case: "TXT/WHATSP" is "Text or WhatsApp",
    "TEXT ONLY" is "Text only", "Call~Leave ms" is "Call, leave message", "x102" is "Extension 102"."""
    s = re.sub(r"\s+", " ", str(s or "")).strip().lower()
    # a shorthand's full stop with a word straight after it stood for the space too: "TXT.CALL" is "Text call"
    # (the rules for "lv.", "pref." and "pls." put a space there themselves)
    s = re.sub(r"\b(txt(?:s|ing)?|msgs?|mssgs?|mesg|ms|thx|thnx|thanx|tnx|tks|thks|thnks|ty)\.(?=\w)", r"\1. ", s)
    for pat, repl in CONTACT_WORDS:
        s = re.sub(pat, repl, s)
    s = re.sub(r"(?<=[A-Za-z]{2})\s*/\s*(?=[A-Za-z]{2})", " or ", s)      # "txt/whatsp"; not "24/7" or "b/w"
    s = re.sub(r"\s*[~;]\s*", ", ", s)
    s = re.sub(r"\s*,\s*", ", ", s)
    s = re.sub(r"\s+", " ", s).strip(" .,;:-")
    return s[:1].upper() + s[1:]


# Hours written with dots ("9.30-11.30", or two such ranges one after the other) are not a phone number spelled another way.
# Either end may be a whole hour ("9-11.30 2-4.30"), and a figure of the next words may follow ("9.30-11.30 7 days").
HOURS = r"\(?\d{1,2}(?:\.\d{2})?\s*-\s*\d{1,2}(?:\.\d{2})?\)?"
HOURS_RUN = re.compile(HOURS + r"(?:\s+" + HOURS + r")*(?:\s+\d{1,2})?")


def _unless_hours(m):
    """What a note keeps of a run of seven figures or more: nothing, unless they are hours ("NO CALLS 9.30-11.30")."""
    return m.group(0) if HOURS_RUN.fullmatch(m.group(0).strip(" .-")) else " "


def read_bedrooms(tokens):
    """The bedrooms cell as (shown, least, most, den), or None when it cannot be read. `tokens` are the cell's pieces in
    reading order: ["3"] is 3; ["3", "+"] is "3+"; ["2", "or", "3"] and the stacked pair ["2", "3"] are "2–3" (the paper
    means either); ["2+", "DEN"] is "2+" with a den."""
    s = " ".join(t.strip() for t in tokens if t.strip())
    m = re.fullmatch(r"(\d{1,2})", s)
    if m:
        return m.group(1), int(m.group(1)), None, False
    m = re.fullmatch(r"(\d{1,2})\s*\+\s*(den)?", s, re.I)
    if m:
        return m.group(1) + "+", int(m.group(1)), None, bool(m.group(2))
    m = re.fullmatch(r"(\d{1,2})\s*(?:or|to|/|-|–)?\s*(\d{1,2})", s, re.I)
    if m and int(m.group(2)) > int(m.group(1)):
        return f"{m.group(1)}–{m.group(2)}", int(m.group(1)), int(m.group(2)), False
    return None


DRAWN_FILE = pathlib.Path(__file__).parent / "data" / "drawn_digits.json"
_DRAWN = {}


def drawn_digits():
    """The outlines of the figures the paper draws instead of typing them (data/drawn_digits.json)."""
    if not _DRAWN:
        try:
            _DRAWN.update(json.loads(DRAWN_FILE.read_text()))
        except (OSError, ValueError):
            _DRAWN.update({"big": {}, "small": {}, "slash": []})
    return _DRAWN


def _same_outline(shape, template, tol=0.03):
    """Is a filled shape (a pdfplumber curve) this outline? Its points, scaled to its own box, must sit where the
    template's do: the paper pastes the same drawing every time, so nothing looser is needed or wanted."""
    pts, w, h = shape.get("pts") or [], shape["x1"] - shape["x0"], shape["bottom"] - shape["top"]
    if not template or len(pts) != len(template) or w <= 0 or h <= 0:
        return False
    return all(abs((x - shape["x0"]) / w - tx) <= tol and abs((y - shape["top"]) / h - ty) <= tol
               for (x, y), (tx, ty) in zip(pts, template))


def read_drawn_baths(shapes, typed=""):
    """A baths cell that is partly or wholly drawn, not typed. The paper writes "3 full baths and 2 half baths" as a 3
    followed by a small 2 over a small 2 ("3 2/2"), and draws the fraction, sometimes the 3 as well, as filled shapes
    that no text reader sees (the site showed such a listing with 3 baths, or with none). `shapes` are the filled
    shapes in the cell, `typed` its typed text. Returns (full baths, half baths) as ("3", 2), or None when a shape is
    not one of the known outlines: never a guess."""
    known = drawn_digits()
    slashes, small, big = [], [], []
    for o in shapes:
        if _same_outline(o, known.get("slash")):
            slashes.append(o)
            continue
        for size, found in (("small", small), ("big", big)):
            digit = next((d for d, t in (known.get(size) or {}).items() if _same_outline(o, t)), None)
            if digit:
                found.append((digit, o))
                break
        else:
            return None                                       # a shape nobody has named yet
    halves = 0
    if slashes or small:
        if len(slashes) != 1:
            return None
        mid = (slashes[0]["top"] + slashes[0]["bottom"]) / 2
        over = {d for d, o in small if (o["top"] + o["bottom"]) / 2 < mid}
        under = {d for d, o in small if (o["top"] + o["bottom"]) / 2 >= mid}
        if under != {"2"} or len(over) != 1:                  # so many halves: only "n over 2" is a count of half baths
            return None
        halves = int(over.pop())
    typed = str(typed or "").strip()
    if re.fullmatch(r"\d{1,2}", typed) and not big:
        return typed, halves
    if not typed and len({d for d, _ in big}) == 1:
        return big[0][0], halves
    return None


NOT_FURNISHED = re.compile(r"\b(?:not|non|un)[\s-]+furnish\w*", re.I)


def says_furnished(text):
    """Do an ad's own words say it is furnished: wholly, partly ("Partly furnished") or as an option ("Option to be
    furnished", "furnished/unfurnished")? "(not furnished)" and a bare "unfurnished" do not. The page's own
    LakewoodSearch.saysFurnished is the same rule."""
    return bool(re.search(r"\bfurnish(?:ed|ings?)?\b", NOT_FURNISHED.sub(" ", text or ""), re.I))


def true_code(code, printed):
    """`code` as the words gave it, with its last number put right from the code `printed` in tiny type. The words glue a
    small bedroom figure onto a one-digit index ("..._1059:5" + "2" was read as ":52"); nothing else is changed, so every
    other ad keeps the id it has always had."""
    mine = re.search(r"_+(\d+):(\d+)$", code or "")
    real = re.search(r"_+(\d+):(\d+)$", printed or "")
    if mine and real and mine.group(1) == real.group(1) and mine.group(2) != real.group(2) \
            and mine.group(2).startswith(real.group(2)):
        return code[:mine.start(2)] + real.group(2)
    return code


def row_marks(page, cells):
    """What the fonts and drawings say about each row of `cells` (see above): a list of dicts, one per row, in order.
    Only `page.chars`, `page.rects` and `page.curves` are used (lists of dicts, as pdfplumber gives them).

    code      the ad's code as printed in tiny type ("U1179_1059:5"), "" if it could not be read
    letter    the type letter (A, T, H or R), "" if none
    weight    "light" (skinny) or "bold" for that letter, None if unknown
    box       "light", "dark" or "split" for the box behind the letter, None if unknown
    bedrooms  the pieces of the bedrooms cell in reading order (["2", "or", "3"]), [] if nothing was found there
    baths     the baths cell's text ("1½"), "" if empty
    half_baths, baths_drawn   only where the cell is drawn, not typed ("3 2/2", see read_drawn_baths): the number of half
              baths, and "read" or "unread"
    italic    {phone number: True/False} for every number found in the row (True: printed in italics)
    note      the short note printed with the number, tidied ("Prefer text"), "" if none
    phone_cell  whether the row's Telephone cell is drawn (an ad set across the cells has none, and so no note). None
              where most rows of a page show none (on a page of 2 to 7 rows: where no row shows one): the column is drawn
              somewhere else, and no row is taken for an ad set across the cells
    """
    import bisect
    tops = [c[0] for c in cells]

    def row_of(o):
        cy = (o["top"] + o["bottom"]) / 2
        i = bisect.bisect_right(tops, cy + 0.01) - 1
        return i if i >= 0 and cy <= cells[i][1] + 2 else None

    chars = [[] for _ in cells]
    for c in page.chars:
        i = row_of(c)
        if i is not None and str(c.get("text", "")).strip():
            chars[i].append(c)
    fills = [[] for _ in cells]                               # how dark each filled shape in the Type cell is
    for o in list(page.rects) + list(page.curves):
        if not o.get("fill") or o["x0"] < TYPE_CELL_X[0] - 1 or o["x1"] > TYPE_CELL_X[1] + 1 or o["x1"] - o["x0"] < 6:
            continue
        for i, (t, b) in enumerate(cells):
            if o["top"] >= t - 1.5 and o["bottom"] <= b + 1.5:
                g = _grey(o.get("non_stroking_color"))
                if g is not None:
                    fills[i].append(g)
                break

    centre = lambda t: (t["x0"] + t["x1"]) / 2
    # Is the row's Telephone cell drawn? An ad set across the cells (Type, BR and Baths cells, then running text) has none.
    phone_cell = [False] * len(cells)
    for o in page.rects:
        if abs(o["x0"] - PHONE_CELL_X[0]) <= 2.5 and abs(o["x1"] - PHONE_CELL_X[1]) <= 2.5:
            i = row_of(o)
            if i is not None:
                phone_cell[i] = True
    if sum(phone_cell) * 2 < len(cells) if len(cells) >= 8 else len(cells) > 1 and not any(phone_cell):
        phone_cell = [None] * len(cells)                      # the column is drawn elsewhere: nothing is concluded
    drawn = [[] for _ in cells]                               # the filled shapes inside each baths cell
    for o in page.curves:
        i = row_of(o)
        if i is not None and o.get("fill") and CELL_X["baths"][0] - 0.5 <= o["x0"] and o["x1"] <= CELL_X["baths"][1] + 0.5:
            drawn[i].append(o)
    out = []
    for i in range(len(cells)):
        m = {"code": "", "letter": "", "weight": None, "box": None, "bedrooms": [], "baths": "", "italic": {}, "note": "",
             "note_for": "", "phone_cell": phone_cell[i]}
        # the ad's code, in tiny type
        micro = "".join(c["text"] for c in sorted((c for c in chars[i] if c["size"] < MICRO_SIZE and c["x0"] < 100),
                                                  key=lambda c: c["x0"]))
        if re.fullmatch(r"[Uu]?\d{1,6}_+\d{1,5}:\d{1,3}", micro):
            m["code"] = micro
        # the type letter and how heavy it is
        letters = [c for c in chars[i] if c["x0"] < TYPE_CELL_X[1] - 1 and c["size"] >= BIG_LETTER and c["text"].upper() in "ATHR"]
        if letters and len({c["text"].upper() for c in letters}) == 1:
            m["letter"] = letters[0]["text"].upper()
            weights = {"bold" if re.search(r"bold|black|heavy", str(c.get("fontname")), re.I) else "light" for c in letters}
            m["weight"] = weights.pop() if len(weights) == 1 else None
        # the box behind it
        light = any(0.03 <= g <= 0.3 for g in fills[i])
        dark = any(0.3 < g <= 0.8 for g in fills[i])
        m["box"] = "split" if light and dark else "light" if light else "dark" if dark else None
        # bedrooms and baths, by where the pieces sit (the tiny code is not one of them)
        left = [t for ln in _char_lines([c for c in chars[i] if c["size"] >= 5 and CELL_X["br"][0] - 2 <= c["x0"] < CELL_X["baths"][1] + 2])
                for t in ln]
        m["bedrooms"] = [t["text"] for t in left if CELL_X["br"][0] <= centre(t) < CELL_X["br"][1]]
        # the cell's own figures: a location that starts inside the cell (an ad set across the cells: "The Reserve") runs
        # out of it on the right and has letters
        m["baths"] = "".join(t["text"] for t in left if CELL_X["baths"][0] <= centre(t) < CELL_X["baths"][1]
                             and t["x1"] <= CELL_X["baths"][1] + 2 and not re.search(r"[A-Za-z]", t["text"]))
        if drawn[i]:                                          # figures drawn as shapes: "3 2/2"
            try:
                got = read_drawn_baths(drawn[i], m["baths"])
            except Exception:                                 # an outlines file of the wrong shape costs these counts only
                got = None
            m["baths_drawn"] = "read" if got else "unread"
            if got:
                m["baths"], m["half_baths"] = got
        # phone numbers and the note with them: everything from the rent column to the end of the Telephone cell
        zone = [c for c in chars[i] if c["size"] >= 5 and 215 <= centre(c) < CELL_X["phone"][1] + 2]
        in_phone_cell = lambda t: centre(t) >= CELL_X["phone"][0]
        families, notes = set(), []          # the fonts the cell's numbers are set in: a note is set in the same one
        lines, on_line, beside = _char_lines(zone), [], []
        for tokens in lines:
            here = []                                         # the numbers on this line of the Telephone cell
            for t in tokens:
                for num in find_phones(t["text"]):
                    m["italic"][num] = t["italic"]
                    if in_phone_cell(t):
                        families.add(t["family"])
                        here.append(num)
            in_cell = [t for t in tokens if in_phone_cell(t) and _digits(t["text"])]
            for num in find_phones("".join(t["text"] for t in in_cell)):          # a number printed in pieces
                if num not in m["italic"]:
                    m["italic"][num] = all(t["italic"] for t in in_cell)
                    families.update(t["family"] for t in in_cell)
                if num not in here:
                    here.append(num)
            on_line.append(here)
        for tokens, here in zip(lines, on_line):
            text = " ".join(t["text"] for t in tokens if in_phone_cell(t) and t["family"] in families)
            text = re.sub(r"\(cid:\d+\)", "", PHONE_ANY.sub(" ", text))       # on a number's own line: what follows it ("x102")
            text = re.sub(r"(?:\d[\s().\-]*){7,}", _unless_hours, text)         # a number spelled another way is no note
            if sum(ch.isalpha() for ch in text) >= 2 or re.search(r"\bx\s*\d", text, re.I):
                notes.append(text.strip(" .-"))
                beside.append(here[0] if len(here) == 1 else None)
        if phone_cell[i] is False:                            # no Telephone cell: what lies there is the ad's own running text
            notes = []
        raw = " ".join(notes)
        if len(raw) > NOTE_MAX:                               # the limit is on what is printed, not on its spelled-out form
            m["note_long"] = raw
        else:
            m["note"] = tidy_contact_note(raw)
        # "364-1850 x102" over "732-272-5214": a note on a number's own line belongs to that number. A note on a line of
        # its own ("Prefer text" under the numbers) is about them all.
        if m["note"] and beside[0] and all(b == beside[0] for b in beside):
            m["note_for"] = beside[0]
        out.append(m)
    return out


RENT_FIGURE = re.compile(r"(\d[\d,]{2,5})(?:\W*(?:per|a)?\W*(week|wk|mo))?", re.I)
RENT_WORDS = ("neg", "week", "wk", "weekly", "mo", "month", "monthly", "per", "free",
              "flexible",                     # looked at: the page does not show it
              "unfurnished")                  # see rent_is_unfurnished


def read_rent(text):
    """The rent cell -> (rent a month, rent a week, words nobody has looked at yet). "500/wk" is a rent a week; "700/wk
    1750/Mo" (Dec. 30, 2026 list) gives both. A figure with no unit is a month's rent, unless the cell says week."""
    month = week = None
    weekly = bool(re.search(r"week|wk", text, re.I))
    figures = [(int(n.replace(",", "")), unit.lower()) for n, unit in RENT_FIGURE.findall(text)]
    if len(figures) > 1 and weekly and any(u == "mo" for _, u in figures):
        month = next(n for n, u in figures if u == "mo")
        week = next((n for n, u in figures if u in ("week", "wk")), None)
    elif figures and weekly:
        week = figures[0][0]
    elif figures:
        month = figures[0][0]
    odd = [w for w in re.findall(r"[A-Za-z]{2,}", re.sub(r"\(cid:\d+\)", " ", text))
           if not re.fullmatch("(?:" + "|".join(RENT_WORDS) + ")+", w, re.I)]        # "NEG" and the unit may be glued together
    return month, week, odd


def rent_is_unfurnished(text):
    """Does the rent cell say its one rent is the unfurnished price ("3900" over "Unfurnished", Dec. 30, 2026 list, on an ad
    offered both ways)? With two figures it is not known which one the word is about, so nothing is said."""
    return len(RENT_FIGURE.findall(text)) == 1 and bool(re.search(r"unfurnished", text, re.I))


def _printed_once(words):
    """The description's words, each once: the paper sometimes sets a whole ad twice in the same spot ("Newly Newly
    renovated, renovated,", Dec. 30, 2026 list), which the eye reads as one."""
    seen, out = set(), []
    for w in words:
        spot = (w["text"], round(w["x0"], 1), round(w["top"], 1))
        if w["x0"] >= COMMENTS_X - 2 and spot in seen:
            continue
        seen.add(spot)
        out.append(w)
    return out


def parse_row(words, page_no=0, row_no=0, marks=None):
    """One listing from the words lying inside its row. `words` are pdfplumber word dicts
    (text, x0, x1, top, bottom); `marks` is the row's dict from row_marks, when the page's fonts were read.
    Returns a listing dict, or None if it is not a listing."""
    if any(w["text"] in ("Telephone", "Location") for w in words):
        return None                                           # header row
    words = _printed_once(words)
    marks = marks or {}
    code, type_letters, br_extra, bed_tail = "", "", "", ""
    cols = {k: [] for k in ("br", "baths", "loc", "rent", "wepay", "hud", "phone", "comments")}
    phone_chunks, extra_comments = [], []
    prefix = None            # a code printed in pieces: "1", then "096_902:17", with "HH" on the line below
    for w in words:
        t = w["text"]
        if w["x0"] < 125 and not CODE_RE.match(t) and CODE_RE.match(_undouble(t)):
            t = _undouble(t)                                  # the code printed twice over itself
        cx = (w["x0"] + w["x1"]) / 2
        if (w["x0"] < 92 and re.fullmatch(r"[Uu]?\d{1,2}", t) and not code and prefix is None
                and any(abs(o["top"] - w["top"]) < 2 and 0 < o["x0"] - w["x0"] < 4 and CODE_LOOSE.match(o["text"]) for o in words)):
            prefix = w                                        # the code column, not the bedrooms (which start at x 97)
            continue
        m = CODE_LOOSE.match(t) if w["x0"] < 200 else None
        if m and not code:
            b = m.group("b")
            code = t[:m.start("b")] + b[:2]
            br_extra = b[2:]
            bed_tail = m.group("tail")
            type_letters = m.group("type").upper() or type_letters      # the type letters may have been read first
            continue
        bare = CODE_BARE.match(t) if w["x0"] < 97 and not code else None     # only in the code column
        if bare:
            code, type_letters = t, bare.group("type")
            continue
        mt = TYPE_ONLY.match(t) if w["x0"] < 125 else None
        if mt:
            type_letters = type_letters or mt.group(1)
            continue
        if w["x0"] >= COMMENTS_X - 2:
            cols["comments"].append(w)
            continue
        # a whole phone number (or a long digit run) in the rent / location area, e.g. "FREE732-814-4648"
        if w["x0"] >= 215 and _digits(t) >= 7:
            phone_chunks.append(w)
            continue
        placed = False
        for name, (a, b2) in CELL_X.items():
            if a <= cx < b2:
                cols[name].append(w)
                placed = True
                break
        if not placed and cx >= COMMENTS_X:
            cols["comments"].append(w)
    # phones: the telephone cell, line by line so shattered digits rejoin, plus whole numbers found elsewhere
    phones, running = [], []
    # An ad set across the cells (no rent, HUD or Telephone cell; the fonts were read, and say so): everything right of the
    # rent is the ad's own running text, whole lines of it often one word. Its numbers are read from that text further down.
    across = marks.get("phone_cell") is False
    if across:
        # a wide line may begin left of the We-pay cell; a number that does ("FREE732-814-4648") ends well before the last cell
        right = lambda w: w["x0"] >= CELL_X["wepay"][0] or w["x1"] >= CELL_X["phone"][0]
        text_words = [w for w in phone_chunks if right(w)] + cols["hud"] + cols["phone"]
        phone_chunks = [w for w in phone_chunks if not right(w)]
        extra_comments += [dict(w, text=_set_off(w["text"])) for w in text_words if "(cid" not in w["text"]]
        cols["hud"], cols["phone"] = [], []
    for w in phone_chunks:                      # one word holding a whole number, maybe glued to the next word
        found = find_phones(w["text"])
        if not found:
            m = re.match(r"(\d{3})[-.]?(\d{3})[-.]?(\d{4})", w["text"])    # "646-379-04871-family"
            found = [f"{m.group(1)}-{m.group(2)}-{m.group(3)}"] if m else []
        phones += [p for p in found if p not in phones]
        # Such a line can also stand in a row whose cells could not be looked at (the fonts did not read). The words before
        # the number are the ad's own and stay in its text; a word that opens with the number is the Telephone cell's, with
        # the description's first word glued on, which is already in the comments. Left of the We-pay cell such a word is
        # the rent ("FREE732-814-4648").
        if w["x0"] >= CELL_X["wepay"][0] and RUNNING_NUMBER.match(w["text"]):
            extra_comments.append(dict(w, text=_set_off(w["text"])))
            running += [p for p in find_phones(w["text"]) if p not in running]
    for ln in _flow_lines(cols["phone"]):
        phones += [p for p in find_phones("".join(w["text"] for w in ln["words"])) if p not in phones]
    # Ad banners replace the HUD/phone cells with text; keep that text as the comment. A word with a figure in it is a
    # cell's own there (a rent, a piece of a number).
    loose = bool(running) and marks.get("phone_cell") is None
    for w in cols["hud"] + cols["phone"]:
        if sum(c.isalpha() for c in w["text"]) >= 3 and (loose or _digits(w["text"]) == 0) and "(cid" not in w["text"]:
            extra_comments.append(w)
    # location: lines of the Location cell
    loc_words = [w for w in cols["loc"] if "(cid" not in w["text"] and not re.fullmatch(r"[\d,]{3,5}|\d[½¼¾]?", w["text"])]
    loc_lines = []
    trailing = []
    for ln in _flow_lines(loc_words):
        part, ph = clean_loc(" ".join(w["text"] for w in ln["words"]))
        trailing += ph
        if part:
            loc_lines.append(part)
    loc = " / ".join(loc_lines)
    for p in trailing:
        d = re.sub(r"\D", "", p)
        norm = f"{d[:3]}-{d[3:6]}-{d[6:10]}" if len(d) >= 10 else None
        if norm and norm not in phones:
            phones.append(norm)
    # rent
    rent_txt = "".join(w["text"] for w in sorted(cols["rent"], key=lambda w: (round(w["top"]), w["x0"])))
    call_to_discuss = any("(cid" in w["text"] for w in cols["rent"])
    rent_num, rent_week, rent_odd = read_rent(rent_txt)
    free = any(re.match(r"FREE", w["text"]) for w in phone_chunks) or bool(re.search(r"FREE", rent_txt))
    negotiable = bool(re.search(r"NEG", rent_txt, re.I))
    wepay, pays_also, wepay_word = read_wepay("".join(w["text"] for w in cols["wepay"]))
    words_whole = " ".join(w["text"] for ln in _flow_lines(extra_comments + cols["comments"]) for w in ln["words"])
    if across:
        words_whole = BROKEN_NUMBER.sub(r"\1", words_whole)
        words_whole = re.sub(r"(?<!\d)(\d{3})(\d{3})(\d{4})(?!\d)", r"\1-\2-\3", words_whole)      # "347 578 4191" lost its spaces
        for n in TEXT_NUMBER.findall(words_whole):
            n = re.sub(r"\D", "", n)
            n = f"{n[:-7] or LOCAL_AREA_CODE}-{n[-7:-4]}-{n[-4:]}"
            running += [n] if n not in running else []
        phones += [p for p in running if p not in phones]
    comments = clean_comment(words_whole)
    # A number that an ad set across the cells says to text ("Call/text 347-578-4191."; not "No calls/text 347-..."),
    # read from its words as they are printed, spaces and all: on the PDF's run-together line "Callortext347-..." has
    # nothing to tell "text" by, and "Do not" may stand on the line before. The words are read whole: the description
    # may be cut before the number (at an e-mail address, or for its length).
    said_text = said_to_text(clean_comment(words_whole, cut=False), running) if running else []
    # bedrooms / baths: the small number tokens at the left, in reading order (banner rows shift them
    # sideways, so fixed x positions are not reliable). "5" then "2½" = 5 bd, 2½ ba; a lone number is
    # the bedrooms unless it sits in the baths column, or the bedroom digit was glued onto the code.
    nums = sorted((w for w in words if w is not prefix and w["x0"] < 135 and re.fullmatch(r"\d{1,2}\+?[½¼¾]?|\d?[½¼¾]", w["text"])),
                  key=lambda w: w["x0"])
    br, baths = "", ""
    if br_extra:
        br = re.match(r"\d*", br_extra).group()
        if nums:
            baths = nums[0]["text"]
    elif len(nums) >= 2:
        br, baths = nums[0]["text"], nums[1]["text"]
    elif nums:
        if (nums[0]["x0"] + nums[0]["x1"]) / 2 < CELL_X["baths"][0]:
            br = nums[0]["text"]
        else:
            baths = nums[0]["text"]
    br = (re.match(r"\d+", br).group() if re.match(r"\d+", br) else "")
    br_num, bedrooms_max, den = (int(br) if br.isdigit() else None), None, False
    # The fonts say exactly what the bedrooms cell holds. Where that is more than one plain figure ("2 or 3", "3+",
    # "2+ DEN") the words above are wrong for both numbers: the small figures run into the code and into each other.
    cell, odd, half_baths = (read_bedrooms(marks["bedrooms"]) if marks.get("bedrooms") else None), [], 0
    if marks.get("bedrooms") and cell is None:
        odd.append(f"the bedrooms cell reads {' '.join(marks['bedrooms'])!r}")
    if rent_odd and (rent_num or rent_week):
        odd.append(f"the rent cell reads {rent_txt!r}: check that the page's rent is right (then add the word to "
                   "parse.RENT_WORDS, or teach read_rent what it means)")
    if wepay_word:
        odd.append(f"the We-pay cell says {wepay_word!r}, which is none of the legend's letters, so it is not shown (if the "
                   "landlord pays it, add the word to parse.WEPAY_ALSO)")
    if marks.get("note_long"):
        odd.append(f"the note with the phone number is too long to be one and is left out: {marks['note_long']!r}")
    if cell:
        if len(marks["bedrooms"]) > 1 or cell[0] != br:
            baths = marks.get("baths") or ""
        br, br_num, bedrooms_max, den = cell
    if marks.get("baths_drawn") == "read":                    # "3 2/2": three full baths and two half baths
        baths, half_baths = marks.get("baths") or "", marks.get("half_baths") or 0
    elif marks.get("baths_drawn"):
        odd.append("the baths cell is drawn in shapes that data/drawn_digits.json does not have, so its bath count is "
                   "missing or short")
    mb = re.match(r"(\d+)\s*([½¼¾])?", baths) or re.match(r"()([½¼¾])", baths)
    baths = (mb.group(1) + (mb.group(2) or "")) if mb else ""
    # phone found nowhere in its cell: a number written in the comments is still its number
    if not phones:
        phones = find_phones(re.sub(r"\s+", "", " ".join(w["text"] for w in cols["comments"])))
    if not (type_letters or br or baths):
        return None                                           # an ad banner, not a listing
    if free and not rent_num and not rent_week:
        return None                                           # "FREE": a charity ad (owner: not a rental)
    if not loc and not comments and not phones:
        return None
    umap = {"G": "Gas", "E": "Electric", "W": "Water", "H": "Heat"}
    rent_display = (f"${rent_num:,}/mo" if rent_num else
                    f"${rent_week:,}/week" if rent_week else
                    "Call to discuss" if call_to_discuss else "Contact for rent")
    if prefix is not None and code and type_letters and not CODE_RE.match(code):
        code = prefix["text"] + type_letters + code                 # "1" + "HH" + "096_902:17"
    code_was, fixed = None, true_code(code, marks.get("code"))
    if fixed != code:
        code_was, code = code, fixed
    ODD.extend((page_no, f"{text} ({code or loc or 'no code'})") for text in odd)
    x = {
        "id": code or f"p{page_no}r{row_no}",
        "type": derive_type_letters(type_letters) if derive_type_letters(type_letters) != "Other" else type_from_description(comments),
        "utilities_included": [umap[c] for c in "GEWH" if c in wepay],
        "bedrooms": br,
        "bedrooms_num": br_num,
        "baths": baths,
        "location": loc,
        "rent": rent_num,
        "rent_period": "week" if rent_week and not rent_num else "month",
        "negotiable": negotiable,
        "rent_display": rent_display,
        "landlord_pays": wepay,
        "phones": phones[:3],
        "furnished": says_furnished(comments),
        "comments": comments,
    }
    if rent_num and rent_week:
        x["rent_week"] = rent_week                   # "700/wk 1750/Mo": the page shows the month's rent, and this beside it
    if rent_is_unfurnished(rent_txt):
        x["rent_for"] = "unfurnished"                # "3900 Unfurnished": furnished, the home may cost more
    if pays_also:
        x["landlord_pays_also"] = pays_also          # "HOA" in the We-pay cell: not one of the four utilities
    # ---- what the page's fonts and drawings add (row_marks) ----
    if code_was:
        x["id_was"] = [code_was]                    # the id this ad had before its code was read right: visitors' notes follow it
    if bedrooms_max:
        x["bedrooms_max"] = bedrooms_max            # "2–3": the paper prints "2 or 3"
    if den:
        x["den"] = True                             # "2+ DEN"
    if half_baths:
        x["half_baths"] = half_baths                # "3 2/2": besides the full baths in `baths`
    if x["type"] == "Other" and marks.get("letter"):
        x["type"] = derive_type_letters(marks["letter"])
    if x["type"] == "Apartment" and marks.get("letter") == "A" and marks.get("weight"):
        x["basement"] = marks["weight"] == "light"  # a skinny A is a basement apartment, a bold A is not
    texts = [p for p in x["phones"] if (marks.get("italic") or {}).get(p) or p in said_text]
    if texts:
        x["texts"] = texts                          # the numbers printed in italics: they can receive texts
    if marks.get("note"):
        x["contact_note"] = marks["note"]           # "Prefer text", "Text only", "No calls", "Extension 1"
        if len(x["phones"]) > 1 and marks.get("note_for") in x["phones"]:
            x["contact_note_for"] = marks["note_for"]   # printed on that number's own line ("364-1850 x102"), not under them all
    if marks.get("box"):                            # the paper's own furnished mark, beside what the ad's words say
        x["furnishing"] = {"light": "furnished", "split": "optional", "dark": "unfurnished"}[marks["box"]]
        x["furnished"] = marks["box"] != "dark" or x["furnished"]     # a dark box that says "Partly furnished" still counts
    return x


def page_words(page):
    """All words on the page: x-sorted left of the comments column, text-flow order inside it."""
    cx = COL["comments"][0]
    left = [w for w in page.extract_words(keep_blank_chars=False, use_text_flow=False) if w["x0"] < cx]
    right = [w for w in page.extract_words(keep_blank_chars=False, use_text_flow=True) if w["x0"] >= cx]
    return left + right


SKIPPED = []     # (page, text) of rows left out because they are ad banners, not listings


def _parse_page_by_cells(page, cells, page_no):
    tops = [c[0] for c in cells]
    import bisect
    rows = [[] for _ in cells]
    for w in page_words(page):
        cy = (w["top"] + w["bottom"]) / 2
        i = bisect.bisect_right(tops, cy + 0.01) - 1
        if i >= 0 and cy <= cells[i][1] + 2:
            rows[i].append(w)
    try:
        marks = row_marks(page, cells)
    except Exception as e:                    # an odd PDF object must not stop the list: the basics still parse
        marks = [{} for _ in cells]
        ODD.append((page_no, f"the page's fonts could not be read ({type(e).__name__}: {e}), so basement apartments, "
                             "numbers that take texts, contact notes and the furnished mark are missing"))
    else:
        if marks and all(m.get("phone_cell") is None for m in marks):
            ODD.append((page_no, "most rows show no Telephone cell where the paper draws it (has the column moved?), so on "
                                 "this page an ad set across the cells is not told from the other rows"))
    out = []
    for i, words in enumerate(rows):
        x = parse_row(words, page_no, i, marks[i])
        if x:
            out.append(x)
        elif words and not any(w["text"] in ("Telephone", "Location") for w in words):
            SKIPPED.append((page_no, " ".join(w["text"] for w in sorted(words, key=lambda w: (w["top"], w["x0"])))[:90]))
    return out


def derive_type_letters(letters):
    for ch in "RHTA":  # priority
        if ch in (letters or "").upper():
            return TYPE_MAP[ch]
    return "Other"


def type_from_description(comments):
    """When the code's type letters could not be read, a description that opens by naming a room says what it is
    ("Private room. Fully furnished house..."); otherwise the type stays unknown ("Other")."""
    return "Room" if re.match(r"\s*(?:private |furnished |single )?(?:private )?rooms?\b", comments or "", re.I) else "Other"


def _parse_page_by_text(page):
    listings = []
    rows = words_by_row(page)
    # locate listing anchors
    anchors = []
    for i, r in enumerate(rows):
        first = r["words"][0]
        if first["x0"] < COL["code"][1] and CODE_RE.match(first["text"]):
            has_phone = any(PHONE_RE.search(w["text"]) for w in r["words"])
            if has_phone or any(COL["phone"][0] <= w["x0"] < COL["phone"][1] for w in r["words"]):
                anchors.append(i)
    # Location text is vertically centred on the listing's first line and
    # may wrap onto a line ABOVE or BELOW it, so row-block membership is
    # unreliable. Assign every location-column word to the vertically
    # nearest listing instead.
    a_tops = [rows[ri]["top"] for ri in anchors]
    loc_words = {k: [] for k in range(len(anchors))}
    lx0, lx1 = COL["loc"]
    for r in rows:
        if any(w["text"] == "Telephone" for w in r["words"]) or not a_tops:
            continue
        dists = [abs(r["top"] - t) for t in a_tops]
        k = min(range(len(dists)), key=dists.__getitem__)
        if dists[k] > 14:
            continue
        for w in r["words"]:
            if lx0 - 6 <= w["x0"] < lx1 and "(cid" not in w["text"] \
                    and not re.fullmatch(r"[\d,]{3,5}|\d[½¼¾]?", w["text"]):
                loc_words[k].append((round(r["top"]), w["x0"], w["text"]))
    for a_idx, ri in enumerate(anchors):
        end = anchors[a_idx + 1] if a_idx + 1 < len(anchors) else len(rows)
        block = rows[ri:end]
        # A listing is at most ~5 wrapped comment lines tall. Anything
        # further down belongs to a listing whose anchor row was mangled
        # (common around the mid-page ad boxes on page 1).
        atop = block[0]["top"]
        block = [r for r in block if r["top"] - atop < 46]
        buckets = {k: [] for k in COL}
        for br_i, r in enumerate(block):
            for w in r["words"]:
                c = col_of(w["x0"])
                if c is None:
                    continue
                if br_i > 0 and c != "comments":
                    # continuation lines: comments are trusted. Location,
                    # rent and utilities are vertically centred in the cell,
                    # so on 2-line listings they land on the 2nd row: accept
                    # them there (row 1 only). A stacked 2nd phone is also
                    # allowed on the row right below.
                    if br_i == 1 and c in ("loc", "rent", "wepay"):
                        buckets[c].append(w["text"])
                    elif c == "phone" and br_i == 1 and PHONE_RE.search(w["text"]):
                        buckets["phone"].append(w["text"])
                    continue
                buckets[c].append(w["text"])
        code = buckets["code"][0] if buckets["code"] else ""
        lw = sorted(loc_words[a_idx])
        lines = []
        for top, _x, text in lw:
            if lines and lines[-1][0] == top:
                lines[-1][1].append(text)
            else:
                lines.append((top, [text]))
        # Full-width free-text ads spill description words into this
        # column; real locations are short phrases of short tokens.
        lines = [(tp, t) for tp, t in lines
                 if len(" ".join(t)) <= 36 and max(len(x) for x in t) <= 20
                 and not (len(t) >= 4 and max(len(x) for x in t) <= 2)]
        loc_parts = [clean_loc(" ".join(t))[0] for _, t in lines]
        loc_ph = [p for _, t in lines for p in clean_loc(" ".join(t))[1]]
        loc = " / ".join(p for p in loc_parts if p)
        loc_phones = loc_ph
        phone_join = " ".join(buckets["phone"])
        phones = PHONE_RE.findall(phone_join.replace(" ", "")) or PHONE_RE.findall(phone_join)
        for lp in loc_phones:
            if lp not in phones:
                phones.append(lp)
        phones = list(dict.fromkeys(phones))[:3]
        rent_raw = " ".join(buckets["rent"]).strip()
        rent_num = None
        mnum = re.search(r"\d{3,5}", rent_raw.replace(",", ""))
        if mnum:
            rent_num = int(mnum.group())
        call_to_discuss = "(cid:2)" in rent_raw            # the sign in the rent column only: the HUD column is not read
        wepay, pays_also, _ = read_wepay("".join(buckets["wepay"]))
        comments = clean_comment(" ".join(buckets["comments"]))
        br = next((t for t in buckets["br"] if re.search(r"\d", t)), "")
        br = (re.match(r"\d+", br).group() if re.match(r"\d+", br) else "")
        baths = ""
        for t in buckets["baths"]:
            mb = re.match(r"(\d+)\s*([½¼¾])?", t)
            if mb:
                baths = mb.group(1) + (mb.group(2) or "")
                break
        if not loc and not comments and not phones:
            continue
        umap = {"G": "Gas", "E": "Electric", "W": "Water", "H": "Heat"}
        utilities = [umap[c] for c in "GEWH" if c in wepay]
        listings.append({
            "id": code,
            "type": derive_type(code),
            "utilities_included": utilities,
            "bedrooms": br,
            "bedrooms_num": int(re.search(r"\d+", br).group()) if re.search(r"\d+", br) else None,
            "baths": baths,
            "location": loc,
            "rent": rent_num,
            "rent_display": (f"${rent_num:,}/mo" if rent_num else ("Call to discuss" if call_to_discuss else (rent_raw or "Contact for rent"))),
            "landlord_pays": wepay,
            "phones": phones,
            "furnished": says_furnished(comments),
            "comments": comments,
        })
        if pays_also:
            listings[-1]["landlord_pays_also"] = pays_also
    return listings


def parse(fileobj):
    listings = []
    list_date = None
    del SKIPPED[:]
    del ODD[:]
    with pdfplumber.open(fileobj) as pdf:
        for page_no, page in enumerate(pdf.pages, 1):
            txt = page.extract_text() or ""
            if list_date is None:
                m = re.search(r"Rental List of\s+(.+?20\d\d)", txt)
                if m:
                    list_date = re.sub(r"\s+", " ", m.group(1)).strip()
            cells = row_cells(page)
            if cells:
                listings.extend(_parse_page_by_cells(page, cells, page_no))
            else:                                    # no ruled cells: fall back to guessing from the text
                listings.extend(_parse_page_by_text(page))
    return list_date, listings


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else SOURCE_URL
    out = sys.argv[2] if len(sys.argv) > 2 else "listings.json"
    list_date, listings = parse(fetch_pdf(src))
    data = {
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "list_date": list_date,
        "source_url": SOURCE_URL,
        "source_site": "https://masaumatan.com",
        "count": len(listings),
        "listings": listings,
    }
    with open(out, "w") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    print(f"parsed {len(listings)} listings, list_date={list_date!r} -> {out}")


if __name__ == "__main__":
    main()
