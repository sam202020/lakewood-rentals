"""Data-quality gate for the weekly rebuild.

check(listings, previous_count, marks=False) -> (errors, warnings)

* errors   -> the parse almost certainly broke on a new PDF layout. build.py
              aborts without touching listings.json or docs/index.html, so the
              site keeps showing last week's (good) data.
* warnings -> something looks off but the page is still useful. build.py
              publishes anyway and prints them so the weekly report can say
              which location rules to add.

Thresholds were set from real lists: the Aug. 26 and Nov. 18, 2026 lists both
pass; the Nov. list parsed with the old code (25 listings dropped, 40% without
a location) fails.
"""
import re

import segment

MIN_LISTINGS = 60          # absolute floor
MAX_DROP = 0.30            # vs. last week's count
MIN_LOCATION_RATE = 0.95
MIN_PHONE_RATE = 0.98   # the PDF prints a phone for every listing, so this is a safety net, not a target
REQUIRED_TYPES = ("Apartment", "House", "Townhouse / Attached")

# Short forms we have rules for (parse.py PLACE_NAMES / ABBREVIATIONS). If one
# survives into a location, a rule is broken or a variant spelling is new.
LEFTOVER = re.compile(
    r"\bWestgt\b|\bEngl\b|\bCentrl\b|\bCnty\b|\bLkwd\b|\bJksn\b|\bPLP\b|\bManch\b|\bClubat\b"
    r"|\bT\.?R\.?\b|\bToms R\.?$"
)
GLUED_WORD = re.compile(r"[a-z]{17,}")   # run-together words, e.g. "Beautifulmodernfurnished"


def _rate(listings, pred):
    return sum(1 for x in listings if pred(x)) / len(listings)


ALIKE_LEAST = 20      # fewer rows than this prove nothing about a mark being the same on all of them
# The notes the paper has printed with a phone number, as parse.tidy_contact_note spells them (Dec. 16 and Dec. 23, 2026
# lists), each looked at on the page: which links the ad gets. "Extension <number>" is known whatever the number.
KNOWN_NOTES = {"Prefer text", "Text or WhatsApp", "WhatsApp or text", "Text only", "No text", "No calls", "Call only",
               "Call or text", "Text or voicemail", "Call, leave message", "Text, leave message"}


def known_note(note):
    return note in KNOWN_NOTES or bool(re.fullmatch(r"Extension \d{1,5}", note or ""))


def alike_marks(listings):
    """What was read from the PDF's type, but is the same on every row: [(field, what it would say)]. A bold face whose
    name does not say bold makes every apartment a basement, a dark box printed a little lighter makes every home
    furnished, and each row still has its mark. The real lists are mixed (about 1 apartment in 14 is not a basement, a
    third of the boxes are light, 6 numbers in 7 are in italics). The build leaves such a mark out (drop_alike_marks)."""
    out = []
    basements = [x["basement"] for x in listings if x.get("type") == "Apartment" and "basement" in x]
    if len(basements) >= ALIKE_LEAST and len(set(basements)) == 1:
        out.append(("basement", "every apartment is " + ("a basement apartment" if basements[0] else "not a basement apartment")
                    + " (the type letter's font)"))
    boxes = [x["furnishing"] for x in listings if x.get("furnishing")]
    if len(boxes) >= ALIKE_LEAST and ("unfurnished" not in boxes or set(boxes) == {"unfurnished"}):
        out.append(("furnishing", ("no listing is" if "unfurnished" in boxes else "every listing is") + " furnished (the grey box)"))
    numbers = [x for x in listings if x.get("phones")]
    if len(numbers) >= ALIKE_LEAST and _rate(numbers, lambda x: x.get("texts")) > 0.97:
        out.append(("texts", "every number takes texts (italics)"))
    return out


def check(listings, previous_count=None, marks=False):
    """`marks`: the listings come straight from a PDF (build.py), so they should carry what the paper says with its
    type and drawings; warn when they do not."""
    errors, warnings = [], []
    n = len(listings)

    if n < MIN_LISTINGS:
        errors.append(f"only {n} listings parsed (minimum {MIN_LISTINGS})")
        return errors, warnings  # the rate checks below would divide by ~0

    if previous_count:
        drop = (previous_count - n) / previous_count
        if drop > MAX_DROP:
            errors.append(
                f"listing count fell {drop:.0%} ({previous_count} -> {n}); "
                f"limit is {MAX_DROP:.0%} - the PDF layout probably changed")

    loc = _rate(listings, lambda x: x.get("location"))
    if loc < MIN_LOCATION_RATE:
        errors.append(f"only {loc:.0%} of listings have a location (minimum {MIN_LOCATION_RATE:.0%})")

    ph = _rate(listings, lambda x: x.get("phones"))
    if ph < MIN_PHONE_RATE:
        errors.append(f"only {ph:.0%} of listings have a phone number (minimum {MIN_PHONE_RATE:.0%})")

    present = {x.get("type") for x in listings}
    for t in REQUIRED_TYPES:
        if t not in present:
            errors.append(f"no '{t}' listings at all")

    # ---- soft checks ----
    # Every listing in the PDF carries a phone number, so a missing one is a parsing bug: name each one.
    nophone = [f"{x.get('id', '?')} ({x.get('location') or 'no location'})" for x in listings if not x.get("phones")]
    if nophone:
        warnings.append(f"{len(nophone)} listing(s) have no phone number, but every listing in the PDF has one - "
                        f"fix parse.py: {', '.join(nophone[:8])}")
    notype = [f"{x.get('id', '?')} ({x.get('location') or '?'})" for x in listings if x.get("type") == "Other"]
    if notype:
        warnings.append(f"{len(notype)} listing(s) have no recognised type letter: {', '.join(notype[:6])}")
    for x in listings:
        where = f"{x.get('id', '?')}"
        loc_text = x.get("location_printed") or x.get("location") or ""      # the PDF's own text, not the standard title
        if LEFTOVER.search(loc_text):
            warnings.append(f"unexpanded abbreviation in location {loc_text!r} ({where}) - add a rule in parse.py")
        elif len(loc_text) > 36 or GLUED_WORD.search(loc_text):
            warnings.append(f"location looks malformed: {loc_text!r} ({where})")

    # What the paper says with its type, not its words (parse.row_marks): a skinny A is a basement apartment, a light
    # grey box a furnished unit, an italic number one that takes texts, and a small line under a number how to reach it.
    # If the PDF's fonts or colours change these go missing with no other sign, and the page quietly shows less.
    apartments = [x for x in listings if x.get("type") == "Apartment"]
    unread = []
    if marks:
        if apartments and _rate(apartments, lambda x: "basement" in x) < 0.9:
            unread.append("which apartments are basements (skinny or bold A)")
        if _rate(listings, lambda x: x.get("furnishing")) < 0.9:
            unread.append("the furnished mark (the grey box)")
        if _rate(listings, lambda x: x.get("texts")) < 0.3:
            unread.append("which numbers take texts (italics)")
        if not any(x.get("contact_note") for x in listings):
            unread.append("the notes under the phone numbers")
    if unread:
        warnings.append(f"not read from the PDF: {'; '.join(unread)} - the page shows the listings without them; "
                        f"look at parse.row_marks (the PDF's fonts or colours may have changed)")
    # Read, but all alike: see alike_marks. The build leaves such a mark out of the page.
    alike = [words for _, words in alike_marks(listings)] if marks else []
    if marks:
        # a note worded in a way the page has not met: it is shown, but nobody has looked at how the page reaches the ad
        new_notes = sorted({f"{x['contact_note']!r} ({x.get('id', '?')})" for x in listings
                            if x.get("contact_note") and not known_note(x["contact_note"])})
        if new_notes:
            warnings.append(f"{len(new_notes)} note(s) printed with a phone number are worded in a way the page has not met: "
                            f"{', '.join(new_notes[:6])} - check that the page reaches the ad the way it asks "
                            f"(LakewoodSearch.contactOf: call link, Text link), then add the wording to checks.KNOWN_NOTES")
    if alike:
        warnings.append(f"read from the PDF, but all alike: {'; '.join(alike)} - the build leaves such a mark out of the "
                        f"page; look at a few rows in the PDF itself (a font's name or a grey may have changed; "
                        f"parse.row_marks)")

    # words in the descriptions that are neither known words nor split by segment.py: probably two words glued
    vocab = segment.vocabulary()
    odd = sorted({t for x in listings for t in re.findall(r"[A-Za-z]{10,}", x.get("comments") or "")
                  if t.lower() not in vocab})
    if odd:
        warnings.append(f"{len(odd)} long word(s) in descriptions may be run together or missing from "
                        f"data/words_core.txt: {', '.join(odd[:10])}")
    if _rate(listings, lambda x: not x.get("comments")) > 0.15:
        warnings.append("over 15% of listings have no description")
    if _rate(listings, lambda x: GLUED_WORD.search(x.get("comments") or "")) > 0.25:
        warnings.append("over 25% of descriptions contain run-together words")
    if _rate(listings, lambda x: x.get("rent")) < 0.25:
        warnings.append("under 25% of listings have a numeric rent")

    # Map coordinates (only if build.py attached them): never a hard failure -
    # a listing with no coordinates is still shown, it just sorts last by distance.
    if any("geo_unknown" in x for x in listings):
        placed = _rate(listings, lambda x: isinstance(x.get("lat"), (int, float)))
        unknown = sorted({k for x in listings for k in x.get("geo_unknown", [])})
        if unknown:
            shown = ", ".join(unknown[:12]) + (f" (+{len(unknown) - 12} more)" if len(unknown) > 12 else "")
            warnings.append(
                f"{len(unknown)} place name(s) not in places.json, so those listings are not on the map: "
                f"{shown} - add them to places.json after checking each on Google Maps (see CLAUDE.md)")
        unverified = sorted({k for x in listings for k in x.get("geo_unverified", [])})
        if unverified:
            warnings.append(
                f"{len(unverified)} place pin(s) come straight from OpenStreetMap and were never checked on "
                f"Google Maps: {', '.join(unverified[:12])} - verify them (see CLAUDE.md)")
        wide = sorted({f"{x.get('location')} ({x['geo_spread']} mi)" for x in listings if x.get("geo_spread", 0) > 2})
        if wide:
            warnings.append(
                f"{len(wide)} listing pin(s) are an average of places more than 2 miles apart, so they point at nowhere: "
                f"{', '.join(wide[:6])} - ask the owner which place is meant")
        if placed < 0.70:
            warnings.append(f"only {placed:.0%} of listings can be placed on the map")

    # an address is fine once the owner has confirmed which neighbourhood it belongs to (build.py sets geo_neighborhood)
    addresses = sorted({x.get("location") for x in listings
                        if re.match(r"^\d{1,5}[A-Za-z]?\s+(?:[NSEW]\.?\s+)?[A-Za-z]", str(x.get("location") or ""))
                        and not x.get("geo_neighborhood")})
    if addresses:
        warnings.append(
            f"{len(addresses)} listing location(s) are street addresses, not neighbourhoods: {', '.join(addresses[:8])} - "
            f"map each to the neighbourhood it is in (confirm with the owner); never offer an address as a neighbourhood (see CLAUDE.md)")

    return errors, warnings
