"""Turn the PDF's location text into map coordinates.

Locations are neighbourhoods and streets ("Raintree", "Sunset & James",
"Brook / Ridge / E. 7th"), not addresses, so a listing gets the centre of the
place(s) it names - good for "closest to me", not for a rooftop pin.

Coordinates live in places.json (human-editable, checked in):

    "raintree": {"name": "Raintree", "lat": 40.09, "lng": -74.19,
                 "source": "osm" | "manual" | "unresolved", ...}

* tools/geocode_places.py fills in OpenStreetMap results for new names
  (run locally; never overwrites source == "manual").
* To fix or add a place by hand, set lat/lng and "source": "manual".
* build.py attaches lat/lng to each listing via resolve() below. Names missing
  from the table are reported as warnings by checks.py.
"""
import json
import math
import pathlib
import re

import towns

PLACES_FILE = pathlib.Path(__file__).parent / "places.json"
# Every neighbourhood name the "Neighborhoods" index / browse list has ever shown, so one does not
# vanish from it just because this week's PDF happens to have no listing there (owner, 2026-11-26).
NEIGHBORHOODS_SEEN_FILE = pathlib.Path(__file__).parent / "data" / "neighborhoods_seen.json"

# Town-level names: a poor guide to where in town a listing is, so they are
# ignored when a more specific part of the same location resolves.
TOWNS = {"lakewood", "jackson", "toms river", "howell", "manchester", "brick", "freehold"}

# Rough centre of Lakewood, NJ - used to sanity-check geocoder results.
LAKEWOOD = (40.0979, -74.2179)
MAX_MILES_FROM_LAKEWOOD = 20


# Misspellings / short forms in the PDF that should resolve like the real name.
ALIASES = {"jacksn": "jackson", "jksn": "jackson", "jcksn": "jackson", "hwl": "howell", "prospct": "prospect",
           "somerst": "somerset", "hearthstn": "hearthstone", "brookwd": "brookwood",
           "sholom": "shalom", "lutsk": "lutzk", "howl": "howell"}


def normalize(part):
    """Lower-case key for a place name: punctuation, 'area', 'near', 'off', 'outside' removed."""
    s = part.lower()
    s = re.sub(r"\b(area|near|off|outside)\b", " ", s)
    s = re.sub(r"[^a-z0-9+ ]", " ", s)
    s = " ".join(ALIASES.get(t, t) for t in s.split())
    return s.strip()


def location_parts(location):
    """Split 'Sunset / James Area' or 'Holly Oaks, Manchester' into place names."""
    parts = re.split(r"\s*/\s*|,\s*|\s+&\s+|\s+near\s+", location or "", flags=re.I)
    out = []
    for p in parts:
        k = normalize(p)
        if k and k not in out:
            out.append(k)
    return out


def haversine_miles(lat1, lng1, lat2, lng2):
    r = 3958.8
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


_EXPAND = {"st": "street", "ave": "avenue", "rd": "road", "ct": "court", "ln": "lane", "dr": "drive",
           "pt": "point", "blvd": "boulevard", "mass": "massachusetts avenue", "hwl": "howell",
           "jksn": "jackson", "jacksn": "jackson", "prospct": "prospect", "somerst": "somerset",
           "hearthstn": "hearthstone", "brookwd": "brookwood", "centrl": "central", "lkwd": "lakewood",
           "w": "west", "n": "north", "e": "east", "s": "south"}


def expand_abbreviations(key):
    """'heritage pt' -> 'heritage point', 'mass' -> 'massachusetts avenue' (for geocoder queries)."""
    return " ".join(_EXPAND.get(t, t) for t in key.split())


def load_places(path=PLACES_FILE):
    try:
        return json.loads(pathlib.Path(path).read_text())
    except (OSError, ValueError):
        return {}


def listed_names(location):
    """Every place name a location gives, with a trailing 'Area' dropped ('Ridge Area' is 'Ridge'). A town written after a
    name only says where that place is. Mirrors namedPlaces in site/search-core.js, which the lists group by."""
    parts = [re.sub(r"\s+Area$", "", p, flags=re.I).strip() for p in re.split(r"\s*/\s*|,\s*", location or "")]
    return [p for i, p in enumerate(parts) if p and (i == 0 or p.lower() not in TOWNS)]


def load_neighborhoods_seen(path=None):
    """`path` defaults to NEIGHBORHOODS_SEEN_FILE looked up at call time (not as a default
    argument), so tests can swap the module attribute and have both the read and the write side
    of build.py follow it, instead of the read quietly falling back to the real file."""
    try:
        return json.loads(pathlib.Path(path or NEIGHBORHOODS_SEEN_FILE).read_text())
    except (OSError, ValueError):
        return []


NEIGHBORHOOD_ALSO_FILE = pathlib.Path(__file__).parent / "data" / "neighborhood_also.json"


def load_neighborhood_also(path=None):
    """{normalized name: (name, [names it is also listed under])}, from data/neighborhood_also.json (owner-defined)."""
    try:
        data = json.loads(pathlib.Path(path or NEIGHBORHOOD_ALSO_FILE).read_text())
    except (OSError, ValueError):
        return {}
    return {normalize(k): (k, v) for k, v in data.items() if not k.startswith("_")}


def listing_areas(location, also, places=None):
    """Every neighbourhood a listing belongs to besides the name it is written with: a shared area ("Albert Run" is also
    Sims and Albert) or the neighbourhood the owner put it in (an address, or a vague phrase like "Prime Jackson", whose
    places.json entry has "neighborhood"). [] for the ordinary listing, which belongs only to the place it names."""
    out, names = [], location_parts(location)
    home = ((places or {}).get(normalize(location)) or {}).get("neighborhood")
    if home and home in places:
        out.append(display_name(home, places[home]))
        names.append(home)
    for part in names:
        if part in also:
            name, more = also[part]
            out += [n for n in [name] + list(more) if n not in out]
    return out


# ---- a street named only in the description of an ad whose location is just a town (owner, 2026-12-02) ----

_STREET_WORD = (r"(?:Street|St|Avenue|Ave|Road|Rd|Drive|Dr|Lane|Ln|Court|Ct|Boulevard|Blvd|Place|Pl|Way|Terrace|Circle|Cir)")
_STREET_IN_TEXT = re.compile(
    r"\b((?:(?:North|South|East|West|[NSEW]\.)\s+)?(?:\d+(?:st|nd|rd|th)|[A-Z][A-Za-z'\u2019]+(?:\s+[A-Z][A-Za-z'\u2019]+){0,2})\s+"
    + _STREET_WORD + r")\b\.?")
# a street named after these only says what is near, off, behind or to avoid, not where the home is
_NOT_WHERE = re.compile(r"(avoid|far from|near|off|behind|by|from|across from|next to|close to|walk to|minutes? to)[\s,:;-]*$", re.I)


def description_streets(comments):
    """Street names in an ad's description that say where the home is ("Oakwood Hollow Lane.", "Beverly Court/Rodeo Dr. off
    Hyson Road" -> Beverly Court, Rodeo Dr). A street after avoid / near / off / behind ... is left out."""
    text = comments or ""
    out = []
    for m in _STREET_IN_TEXT.finditer(text):
        if _NOT_WHERE.search(text[max(0, m.start() - 16):m.start()]):
            continue
        if m.group(1) not in out:
            out.append(m.group(1))
    return out


def _saved_street(candidate, places, town):
    """(key, entry) of a saved place in `town` for a described street, trying the name without leading words
    ("Beautiful Maple Street" -> "Maple Street") and with its abbreviations spelled out; else None."""
    words = candidate.split()
    for i in range(len(words) - 1):
        name = " ".join(words[i:])
        for key in {normalize(name), normalize(expand_abbreviations(normalize(name)))}:
            e = _known(places, key)
            if e and towns.town_of(e["lat"], e["lng"]).lower() == town:
                return key, e
    return None


def locate_by_description(location, comments, places):
    """-> (new location or None, [described streets that are not saved places]).

    Only for a location that is just a town ("Toms River", "Jackson Area"): each described street that is a saved place in
    that town is written into the location, "Oakwood Hollow Lane, Toms River" / "Beverly Court / Rodeo Drive, Jackson".
    Streets that are not saved yet are returned so the build can warn: they are added after a Google Maps check."""
    town = normalize(location)
    if town not in TOWN_NAMES:
        return None, []
    names, missing = [], []
    for cand in description_streets(comments):
        hit = _saved_street(cand, places, town)
        if not hit:
            missing.append(cand)
            continue
        name = display_name(*hit)
        if name not in names:
            names.append(name)
    if not names:
        return None, missing
    return " / ".join(names) + ", " + re.sub(r"\s+Area$", "", location, flags=re.I).strip(), missing


# ---- standard titles: a listing that has a street gets "Street, Town" (owner, 2026-12-02) ----

_STREET_END = re.compile(r"\b(street|avenue|road|drive|lane|court|boulevard|place|way|terrace|circle|parkway|highway)$", re.I)
_AREA_END = re.compile(r"\s+Area$", re.I)
_SPELL_STREET = [(re.compile(r"\b" + a + r"\b\.?", re.I), b) for a, b in
                 (("Ave", "Avenue"), ("St", "Street"), ("Rd", "Road"), ("Dr", "Drive"), ("Ln", "Lane"), ("Ct", "Court"),
                  ("Blvd", "Boulevard"), ("Pl", "Place"), ("Rt", "Route"))]


def _spell_street(name):
    name = re.sub(r"^E\.? (?=\d)", "East ", re.sub(r"^W\.? (?=\d)", "West ", name))
    name = re.sub(r"\b(E|W)\.? (?=\d)", lambda m: "East " if m.group(1) == "E" else "West ", name)
    for rx, word in _SPELL_STREET:
        name = rx.sub(word, name)
    return re.sub(r"\s+", " ", name).strip()


def _is_street_name(name):
    return bool(_STREET_END.search(name) or re.match(r"(?:[NSEW]\.? )?\d+(?:st|nd|rd|th)\b", name, re.I) or re.match(r"(route|rt)\b", name, re.I))


def load_street_index(path=None):
    """{normalized full street name: [(name, town)]} from streets.json, for streets that are not saved places."""
    try:
        data = json.loads(pathlib.Path(path or pathlib.Path(__file__).parent / "streets.json").read_text())
    except (OSError, ValueError):
        return {}
    out = {}
    for s in data.get("streets", []):
        out.setdefault(normalize(s[0]), []).append((s[0], data["towns"][s[1]]))
    return out


def _street_part(part, places, town, index):
    """What a printed part is, if it is a street: {"name": full street name, "town": its town}; else None."""
    base = _AREA_END.sub("", part).strip()
    key = normalize(base)
    e = _known(places, key)
    if e:
        name = e.get("street") or display_name(key, e)
        if e.get("street") or _is_street_name(name):
            return {"name": _spell_street(name), "town": towns.town_of(e["lat"], e["lng"])}
        return None
    full = normalize(expand_abbreviations(key))
    if full != key or _is_street_name(base):                     # the ad wrote the street word: "Aumack Rd.", "3rd Avenue"
        hits = [h for h in (index or {}).get(full, []) if not town or h[1].lower() == town.lower()]
        hits = [h for h in hits if h[1] == "Lakewood"] or hits if not town else hits
        if len(hits) == 1:
            return {"name": hits[0][0], "town": hits[0][1]}
    return None


def standard_location(location, comments, places, index=None):
    """The title a listing shows when it has a street (in its location or in its description): "Medina Road, Lakewood",
    "Ridge Avenue Area, Lakewood", "Central Avenue & Monterey Avenue, Lakewood", "3rd Avenue, Pine Lake Park, Manchester".
    Streets first (two streets are an intersection, "A & B"), then neighbourhoods as printed, then the town. None if the
    listing has no street, or is an address (those stay as printed). -> (title, streets taken from the description) or (None, [])."""
    if not location or looks_like_address(location):
        return None, []
    parts = [p.strip() for p in re.split(r"\s*/\s*|,\s*", location) if p.strip()]
    town, rest = None, []
    for p in parts:
        base = _AREA_END.sub("", p).strip().lower()
        if base in TOWN_NAMES:
            town = town or base.title()
        else:
            rest.append(p)
    streets, others, area = [], [], False
    i = 0
    while i < len(rest):
        p = rest[i]
        # two parts that are a saved intersection together ("Ridge / Negba St.")
        pair = _known(places, normalize(p + " " + rest[i + 1])) if i + 1 < len(rest) else None
        pair = pair or (_known(places, normalize(rest[i + 1] + " " + p)) if i + 1 < len(rest) else None)
        whole = _known(places, normalize(p)) if "&" in p else None
        for e in (pair, whole):
            if e and re.search(r"&|/|^Between", e.get("label") or e.get("name") or ""):
                name = (e.get("name") if str(e.get("name")).startswith("Between") else e.get("label") or e.get("name"))
                streets.append({"name": _spell_street(display_name("", {"name": name}).replace(" / ", " & ")), "town": towns.town_of(e["lat"], e["lng"])})
                area = area or bool(_AREA_END.search(rest[i + (1 if e is pair else 0)]))
                i += 2 if e is pair else 1
                break
        else:
            s = _street_part(p, places, town, index)
            if s:
                streets.append(s)
                area = area or bool(_AREA_END.search(p))
            else:
                others.append(p)
            i += 1
    t = town or (streets[0]["town"] if streets else None)
    added = []
    for cand in description_streets(comments):
        hit = _street_part(cand, places, t or "Lakewood", index) or _saved_street_pair(cand, places, t or "Lakewood")
        # a street that is one side of a corner already in the title ("Laurel Avenue & Ocean Avenue") is not added again
        if hit and hit["name"] not in [n for s in streets for n in [s["name"]] + s["name"].split(" & ")]:
            streets.append(hit)
            added.append(hit["name"])
    if not streets:
        return None, []
    t = t or streets[0]["town"] or "Lakewood"
    group = " & ".join(s["name"] for s in streets) + (" Area" if area else "")
    return ", ".join([group] + others + [t]), added


def _saved_street_pair(candidate, places, town):
    hit = _saved_street(candidate, places, town.lower())
    return {"name": display_name(*hit), "town": town} if hit else None


def looks_like_description(name):
    """Words from a listing's description that slipped into the location ("KITCHENETTE. PRIVATE"): all capitals and long.
    Such a thing is never a neighbourhood, so it is not kept in the saved name list."""
    letters = [c for c in name or "" if c.isalpha()]
    return len(letters) >= 8 and all(c.isupper() for c in letters)


def neighborhood_counts(listings, seen=None):
    """{name: how many of this week's listings name it}, including a 0 for every name in `seen` (earlier builds) that
    has none this week - the permanent record of names, which only grows. The page's lists show current places only."""
    counts = {}
    for x in listings:
        for k in listed_names(x.get("location_printed") or x.get("location")):
            counts[k] = counts.get(k, 0) + 1
    for name in seen or ():
        counts.setdefault(name, 0)
    return {k: v for k, v in counts.items() if not looks_like_description(k)}


def _known(places, key):
    e = places.get(key)
    if e is None:               # another spelling saved on a place ("aka": "Heart of Ridge" is Ridge)
        e = next((p for p in places.values() if any(normalize(a) == key for a in p.get("aka") or [])), None)
    return e if e and e.get("lat") is not None and e.get("lng") is not None else None


def resolve(location, places):
    """-> dict(lat, lng, precision, unknown) for a location string.

    precision: "place" (a named street/neighbourhood), "town" (town-level only)
    or None (nothing resolved). `unknown` lists the parts missing from `places`.
    """
    parts = location_parts(location)
    # "Lutzk near Westgate" is at Lutzk; Westgate only says roughly where, so it is not averaged in.
    pre = re.split(r"\s+near\s+", location or "", maxsplit=1, flags=re.I)
    if len(pre) == 2 and pre[0].strip():
        left = location_parts(pre[0])
        if left and all(_known(places, k) for k in left):
            parts = left
            location = pre[0]
    # A whole-name entry wins, and an intersection matches in either order
    # ("Sunset & James" == "James & Sunset").
    cands = [normalize(location)]
    if len(parts) == 2:
        cands += [" ".join(parts), " ".join(reversed(parts))]
    whole = next((e for e in (_known(places, c) for c in cands) if e), None)
    if whole:
        town = normalize(location) in TOWNS or bool(whole.get("town_center"))   # "Prime Jackson" is placed like "Jackson"
        return {"lat": whole["lat"], "lng": whole["lng"], "precision": "town" if town else "place", "unknown": [], "spread": 0,
                "unverified": [] if town or whole.get("source") != "osm" else [normalize(location)]}

    keys = parts
    found = [(k, _known(places, k)) for k in keys]
    unknown = [k for k, e in found if e is None and k not in places]
    hits = [(k, e) for k, e in found if e]
    specific = [(k, e) for k, e in hits if k not in TOWNS]
    use = specific or hits
    if not use:
        return {"lat": None, "lng": None, "precision": None, "unknown": unknown, "unverified": [], "spread": 0}
    lat = sum(e["lat"] for _, e in use) / len(use)
    lng = sum(e["lng"] for _, e in use) / len(use)
    spread = max((haversine_miles(a["lat"], a["lng"], b["lat"], b["lng"])
                  for i, (_, a) in enumerate(use) for _, b in use[i + 1:]), default=0)
    return {"lat": round(lat, 5), "lng": round(lng, 5),
            "precision": "place" if specific else "town", "unknown": unknown,
            "spread": round(spread, 1),     # miles between the places this pin is the average of
            # still resting on a raw OpenStreetMap pin that nobody has checked on Google Maps
            "unverified": [k for k, e in use if e.get("source") == "osm" and k not in TOWNS]}


def plausible(lat, lng):
    return haversine_miles(lat, lng, *LAKEWOOD) <= MAX_MILES_FROM_LAKEWOOD


# ---- names shown in the "Near" drop-down ------------------------------------
_SUFFIX = {"st": "Street", "ave": "Avenue", "rd": "Road", "ln": "Lane", "dr": "Drive", "ct": "Court",
           "blvd": "Boulevard", "pl": "Place", "pt": "Point", "pkwy": "Parkway"}
_SMALL = {"at", "of", "the", "and", "in", "on"}
_ORDINAL_ONLY = re.compile(r"(?:[NSEW]\.? )?\d+(?:st|nd|rd|th)", re.I)
_STREET_WORDS = set(_SUFFIX.values())


def display_name(key, entry):
    """Tidy label for the drop-down: '13Th' -> '13th Street', 'Cherry St' -> 'Cherry Street',
    'Rt 70' -> 'Route 70', 'Club At Jackson 21' -> 'Club at Jackson 21'.
    An entry may set "label" to override the raw name."""
    name = (entry.get("label") or entry.get("name") or key.title()).strip()
    name = re.sub(r"\b(\d+)(st|nd|rd|th)\b", lambda m: m.group(1) + m.group(2).lower(), name, flags=re.I)
    if _ORDINAL_ONLY.fullmatch(name):
        name += " Street"
    out = []
    words = name.split(" ")
    for i, w in enumerate(words):
        bare = w.rstrip(".,").lower()
        tail = w[len(w.rstrip(".,")):]
        nxt = words[i + 1] if i + 1 < len(words) else None
        if i == 0 and bare in ("rt", "rte"):
            out.append("Route" + tail)
        elif i > 0 and bare in _SUFFIX and (nxt is None or nxt in ("&", "/")):
            out.append(_SUFFIX[bare] + tail)
        elif i > 0 and bare in _SMALL:
            out.append(bare + tail)
        else:
            out.append(w)
    return " ".join(out)


_DIRECTIONS = {"e": "east", "w": "west", "n": "north", "s": "south"}


def _base(name):
    """'Clover Street' -> 'clover', 'Ocean Avenue (Route 88)' -> 'ocean', 'E 7th Street' -> 'east 7th'
    (a street's own name, for telling when two lists mean the same place)."""
    n = re.sub(r"\(.*?\)", " ", name.lower())
    drop = {x.lower() for x in _STREET_WORDS}
    words = [_DIRECTIONS.get(w, w) for w in re.sub(r"[^a-z0-9+ ]", " ", n).split() if w not in drop]
    return " ".join(words)


_ADDRESS = re.compile(r"^\d{1,5}[A-Za-z]?\s+(?:[NSEW]\.?\s+)?[A-Za-z]")


def _street_word(name):
    """The street word a name ends in ("Court"), None for a name without one ("Clover")."""
    last = re.sub(r"\(.*?\)", " ", name).split()[-1:]
    word = _SUFFIX.get(last[0].lower().rstrip("."), last[0]) if last else ""
    return word if word in _STREET_WORDS else None


def looks_like_address(text):
    """True for '957 W. County Ln.' or '22 Enclave Blvd', not for '13th & Princeton', '55+Community' or 'Jackson 21'."""
    return bool(_ADDRESS.match(str(text or "").strip()))


def strip_town(name, town):
    """'Harmony Hills, Jackson' -> 'Harmony Hills' (the town is shown next to the name instead);
    'Mackenzie Toms River' -> 'Mackenzie'. Only when something is left, and only the place's own town."""
    out = re.sub(r",?\s+" + re.escape(town) + r"$", "", name, flags=re.I).strip(" ,")
    return out if out and out.lower() != name.lower() and len(out) >= 3 else name


TOWN_NAMES = {"lakewood", "jackson", "howell", "toms river", "manchester", "brick"}


def picker_entries(places, merge_miles=0.15, intersection_miles=0.25):
    """One entry per place name people would recognise, for the "Near" drop-down.

    Street addresses are never offered. Names are tidied (display_name), exact duplicates are merged (manual beats OSM),
    and a bare street name is merged into its suffixed twin ("James" + "James Street")
    when they sit within `merge_miles` of each other. Places whose twin is somewhere
    else are left alone, because they may be genuinely different.
    """
    best = {}
    for k, e in places.items():
        if e.get("lat") is None or e.get("hide"):
            continue
        name = display_name(k, e)
        if looks_like_address(name):      # an address is not a neighbourhood: never offer it
            continue
        town = towns.town_of(e["lat"], e["lng"])
        key = (name.lower(), town)                  # the same name in two towns is two places
        cur = best.get(key)
        if cur is None or (e.get("source") == "manual" and cur["source"] != "manual"):
            best[key] = {"name": name, "lat": e["lat"], "lng": e["lng"], "source": e.get("source"),
                         "aka": e.get("aka"), "town": town, "list_only": e.get("list_only")}
    for (low, town), item in list(best.items()):
        for suffix in _STREET_WORDS:
            twin = best.get((low + " " + suffix.lower(), town))
            if twin and haversine_miles(item["lat"], item["lng"], twin["lat"], twin["lng"]) <= merge_miles:
                best.pop((low, town), None)
                break
    # An intersection ("13th Street & Princeton Avenue", "Route 88 & Clover") that sits on top of a place named
    # after one of its parts ("13th Street", "Clover") is the same neighbourhood: keep the simple name only.
    by_base = {}
    for item in best.values():
        by_base.setdefault(_base(item["name"]), item)
    for key, item in list(best.items()):
        parts = [_base(x) for x in re.split(r"\s+[&/]\s+", item["name"])]
        if len(parts) < 2 or item.get("list_only"):
            continue
        for part in parts:
            twin = by_base.get(part)
            if twin and twin is not item and haversine_miles(item["lat"], item["lng"], twin["lat"], twin["lng"]) <= intersection_miles:
                best.pop(key, None)
                break
    out = []
    for v in best.values():
        town = v["town"]
        # a town is not "in" itself: "Jackson" gets no town; "Harmony Hills, Jackson" becomes "Harmony Hills" + Jackson
        name = v["name"] if v["name"].lower() in TOWN_NAMES else strip_town(v["name"], town)
        item = {"name": name, "lat": v["lat"], "lng": v["lng"]}
        if v["name"].lower() not in TOWN_NAMES:
            item["town"] = town
        if v.get("aka"):
            item["aka"] = v["aka"]          # other spellings people type ("Lutsk" for "Lutzk")
        if v.get("list_only"):
            item["list_only"] = True        # a row in the neighbourhood list, not a typed suggestion
        out.append(item)
    return sorted(out, key=lambda v: (v["name"].lower(), v.get("town", "")))


# ---- streets (streets.json, built by tools/build_streets.py) --------------------------------------

def _street_points(data, street):
    """Absolute (lat, lng) vertices of a [name, town_index, paths] street (paths are delta-encoded)."""
    b, u = data["base"], data["unit"]
    pts = []
    for flat in street[2]:
        la = ln = 0
        for i in range(0, len(flat) - 1, 2):
            la, ln = la + flat[i], ln + flat[i + 1]
            pts.append((b[0] + la * u, b[1] + ln * u))
    return pts


def streets_for_page(data, picker, near_miles=0.6):
    """-> (streets_data, picker) ready to embed in the page.

    * a street that has the same name as a neighbourhood the owner defined, and lies within `near_miles` of it,
      is flagged as a duplicate (4th item = 1): the owner's neighbourhood wins in the suggestions ("Clover" is a
      place, not just Clover Street), but the street's lines still serve intersections ("Clover & Ocean")
    * the old point-only "Route 88" style entries are dropped when the street data has that route as a line
    """
    if not data or not data.get("streets"):
        return None, picker
    names = {_base(p["name"]): p for p in picker if not p["name"].lower().startswith("route ")}
    keep = []
    for s in data["streets"]:
        place = names.get(_base(s[0]))
        if place and _street_word(place["name"]) not in (None, _street_word(s[0])):
            place = None                       # "Cedar Court" is a street itself, and not Cedar Street
        dup = bool(place and any(haversine_miles(place["lat"], place["lng"], la, ln) <= near_miles
                                 for la, ln in _street_points(data, s)))
        # a duplicate of an owner-defined neighbourhood is kept (flag 1) so intersections can still use its
        # lines, but it is not offered as a separate suggestion
        keep.append(list(s[:3]) + [1] if dup else list(s[:3]))
    routes = {s[0].lower() for s in keep if s[0].lower().startswith("route ")}
    picker = [p for p in picker if p["name"].lower() not in routes]
    out = dict(data)
    out["streets"] = keep
    return out, picker


def miles_to_street(data, street, lat, lng):
    """Shortest distance in miles from a point to the street's lines (flat-earth maths, fine over a few miles)."""
    b, u = data["base"], data["unit"]
    kx, ky = math.cos(math.radians(lat)) * 69.172, 69.0
    best = float("inf")
    for flat in street[2]:
        la = ln = 0
        prev = None
        for i in range(0, len(flat) - 1, 2):
            la, ln = la + flat[i], ln + flat[i + 1]
            cur = ((b[1] + ln * u - lng) * kx, (b[0] + la * u - lat) * ky)
            if prev is not None:
                dx, dy = cur[0] - prev[0], cur[1] - prev[1]
                L2 = dx * dx + dy * dy
                t = max(0, min(1, -(prev[0] * dx + prev[1] * dy) / L2)) if L2 else 0
                best = min(best, math.hypot(prev[0] + t * dx, prev[1] + t * dy))
            best = min(best, math.hypot(*cur))
            prev = cur
    return best


SHULS_FILE = pathlib.Path(__file__).parent / "shuls.json"


def spoken_shul_name(name):
    """Nobody in Lakewood says "Congregation": "Congregation Kol Aryeh" -> "Kol Aryeh", "Cong. Belz Meadows" -> "Belz Meadows"."""
    n = re.sub(r"\bcong(?:regation|regations)?\b\.?\s*", "", name, flags=re.I)
    n = re.sub(r"^(?:of|the)\s+(?=\S)", "", n.strip(), flags=re.I) if n != name else n
    n = re.sub(r"\s{2,}", " ", n).strip(" -,/")
    n = re.sub(r"^/\s*", "", n)
    return n or name


def load_shuls(path=SHULS_FILE):
    """Shuls for the page's "Near" search: dicts with name (as spoken), lat, lng, town, address, aka, area; Lakewood first.

    shuls.json is harvested from Google Maps (see CLAUDE.md); "hide": true drops an entry; "area" names the
    place (places.json display name) that is the same place, so the drop-down shows it once (merge_shuls).
    """
    try:
        data = json.loads(pathlib.Path(path).read_text())
    except (OSError, ValueError):
        return []
    out = []
    for s in data.get("shuls", []):
        if s.get("hide") or s.get("lat") is None or s.get("lng") is None:
            continue
        town = s.get("town") or towns.town_of(s["lat"], s["lng"])
        out.append({"name": spoken_shul_name(s["name"]), "lat": round(s["lat"], 5), "lng": round(s["lng"], 5), "town": town,
                    "address": s.get("address", ""), "aka": s.get("aka", []), "area": s.get("area")})
    out.sort(key=lambda s: (s["town"] != "Lakewood", s["name"].lower()))
    return out


_SHUL_GENERIC = {"congregation", "cong", "bais", "beis", "beit", "beth", "bet", "medrash", "midrash", "medresh", "shul",
                 "shuel", "of", "the", "khal", "khal", "hal", "kehilas", "kehillas", "and", "minyan", "k", "d"}


def _core_tokens(name):
    return frozenset(t for t in re.findall(r"[a-z0-9]+", name.lower().replace("'", "")) if t not in _SHUL_GENERIC)


def merge_shuls(shuls, picker, near_miles=0.3):
    """A shul that is the same place as a neighbourhood in the drop-down shows up once, not twice.

    Same place = the shul names that neighbourhood (explicit "area" in shuls.json) or, once words every shul has
    ("Bais Medrash", "Shul", "of") are removed, its name is the neighbourhood's name and it lies within `near_miles`
    ("Bais Medrash Lutzk" = "Lutzk", "Kol Shimshon" shul = "Kol Shimshon"). A street is never merged: "Spruce Street Shul"
    is a shul on a street, not the street. The neighbourhood entry stays (its pin is where its listings are) and
    gains the shul's name as another spelling and `shul: true`. Returns (shuls still to list, new picker).
    """
    picker = [dict(p) for p in picker]
    by_name = {p["name"].lower(): p for p in picker}
    cores = [(p, _core_tokens(p["name"])) for p in picker if p["name"].split()[-1] not in _STREET_WORDS
             and not _ORDINAL_ONLY.match(p["name"])]
    keep = []
    for s in shuls:
        target = by_name.get((s.get("area") or "").lower())
        if not target:
            core = _core_tokens(s["name"])
            if core:
                for p, pc in cores:
                    if pc == core and haversine_miles(s["lat"], s["lng"], p["lat"], p["lng"]) <= near_miles:
                        target = p
                        break
        if not target:
            keep.append(s)
            continue
        target["shul"] = True
        akas = list(target.get("aka") or [])
        for n in [s["name"]] + list(s.get("aka") or []):
            if n.lower() != target["name"].lower() and n not in akas:
                akas.append(n)
        target["aka"] = akas
    return keep, picker


PREFERRED_STREETS_FILE = pathlib.Path(__file__).parent / "data" / "preferred_streets.json"


def load_preferred_streets(path=PREFERRED_STREETS_FILE):
    """{"forest": "Forest Avenue", ...}: the street people mean by a word that fits several (owner-curated)."""
    try:
        data = json.loads(pathlib.Path(path).read_text())
    except (OSError, ValueError):
        return {}
    return {k.lower(): v for k, v in data.get("streets", {}).items()}


AREA_STREETS_FILE = pathlib.Path(__file__).parent / "data" / "area_streets.json"


def load_area_streets(path=AREA_STREETS_FILE):
    """{"Ridge Avenue": "Ridge", ...}: streets people also mean as an area, with the name the neighbourhood lists use
    (owner-curated)."""
    try:
        data = json.loads(pathlib.Path(path).read_text())
    except (OSError, ValueError):
        return {}
    return dict(data.get("areas", {}))


# Towns outside Lakewood where a listing may name only the town ("Jackson", "Toms River").
OUTSIDE_TOWNS = ("Jackson", "Toms River", "Howell", "Manchester", "Brick")


def town_centers(listings, places, min_listings=3):
    """Where "Jackson" (or "Toms River" ...) means on the map: the middle of the Jewish area, not the town centre.

    Owner, 2026-11-24: a listing that only says "Jackson" is in the Jewish part of Jackson, and the township's own centre is a
    long way west of it. So the middle of a town = the average of the listings that name a place inside that town; with too few
    of those, the average of the named places (places.json) inside it. -> {"Jackson": {"lat", "lng", "area_miles", "n"}}
    """
    pts = {t: [] for t in OUTSIDE_TOWNS}
    for x in listings:
        if x.get("geo") == "place" and x.get("lat") is not None and not x.get("geo_spread"):
            t = towns.town_of(x["lat"], x["lng"])
            if t in pts:
                pts[t].append((x["lat"], x["lng"]))
    out = {}
    for t, p in pts.items():
        if len(p) < min_listings:
            p = [(e["lat"], e["lng"]) for k, e in places.items()
                 if e.get("lat") is not None and not e.get("hide") and not e.get("skip_center") and k not in TOWNS
                 and towns.town_of(e["lat"], e["lng"]) == t]
        if len(p) < 2:
            continue
        lat = sum(a for a, _ in p) / len(p)
        lng = sum(b for _, b in p) / len(p)
        area = sum(haversine_miles(lat, lng, a, b) for a, b in p) / len(p)
        out[t] = {"lat": round(lat, 5), "lng": round(lng, 5), "area_miles": round(area, 1), "n": len(p)}
    return out


def apply_town_centers(listings, centers):
    """Move town-only listings ("Jackson") to that town's Jewish-area centre (see town_centers)."""
    for x in listings:
        if x.get("geo") != "town":
            continue
        t = towns.town_of(x["lat"], x["lng"]) if x.get("lat") is not None else None   # the town its (township-centre) pin is in
        if t in centers:
            x["lat"], x["lng"] = centers[t]["lat"], centers[t]["lng"]
            x["geo_area_miles"] = centers[t]["area_miles"]
